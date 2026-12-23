import { dirname } from "node:path/posix";
import { isInWorkspace, isWin, type PathContext, resolveAgainst } from "./paths";

/**
 * Arguments that name a local path in a form of their own (§11.2), so reading the whole word as a
 * path judges the wrong place: a container's mounts, pip's extras and a relative symlink's target.
 */

const CONTAINERS = new Set(["docker", "podman", "nerdctl"]);

/** The folders `docker run -v host:inside` and `--mount source=host` hand a container. */
export interface Mounts {
  sources: string[];
  /** The words naming them, which are no path as a whole. */
  words: string[];
}

export function mounts(bin: string, args: readonly string[]): Mounts {
  const out: Mounts = { sources: [], words: [] };
  if (!CONTAINERS.has(bin)) return out;
  for (const [i, arg] of args.entries()) {
    const flag = /^(?:--(volume|mount|secret)(?:=(.*))?|-[a-zA-Z]*?v(.*))$/s.exec(arg);
    if (!flag) continue;
    const value = flag[2] ?? (flag[3] || args[i + 1]) ?? "";
    // The host's side ends at the first colon, a Windows drive's own aside. Of several sources in
    // one `--mount` the last one counts, so each is judged.
    const sources =
      flag[1] === "mount" || flag[1] === "secret"
        ? [...value.replaceAll('"', "").matchAll(/(?:^|,)(?:source|src)=([^,]*)/gi)].map(
            (m) => m[1] as string,
          )
        : (/^(?:[a-z]:(?=[\\/]))?[^:]*/i.exec(value) ?? []);
    if (!sources.some(Boolean)) continue;
    out.sources.push(...sources.filter(Boolean));
    out.words.push(arg, value);
  }
  return out;
}

const PIP = new Set(["pip", "pip3", "uv"]);

/** `args` with pip's extras taken off the session's own folder (`pip install -e "$PWD[dev]"`). */
export function withoutExtras(bin: string, args: string[], ctx: PathContext): string[] {
  if (!PIP.has(bin)) return args;
  return args.map((arg) => {
    const bare = arg.replace(/\[[\w\s,.-]+\]$/, "");
    return bare !== arg && isInWorkspace(bare, ctx) ? bare : arg;
  });
}

/**
 * The relative target of `ln -s target link`, which the system reads from the folder holding the
 * link, not from the shell's: `dirs` are that folder and the link itself, which may be a folder
 * the link goes into. Undefined for any other form (a hard link, `-r`, several targets, a place
 * only known when it runs), judged like any argument.
 */
export function linkTarget(
  bin: string,
  args: readonly string[],
  ctx: PathContext,
): { target: string; dirs: string[] } | undefined {
  if (bin !== "ln" || isWin(ctx)) return undefined;
  const options = args.filter((a) => a.startsWith("-"));
  const [target = "", link = "", ...more] = args.filter((a) => !a.startsWith("-"));
  if (!options.every((o) => /^-[sfnvT]+$/.test(o)) || !options.some((o) => o.includes("s"))) {
    return undefined;
  }
  if (!link || more.length > 0 || target === link || /^[/~]|[$`*?[{]/.test(target))
    return undefined;
  const at = resolveAgainst(link, ctx);
  if (/[$`*?[{\0]/.test(link) || at.includes("\0")) return undefined;
  return { target, dirs: [dirname(at), at] };
}

const GH_TEXT = new Set(["--body", "--title", "--subject", "-b", "-t"]);

/**
 * True for a word that is an option's prose, never a path: `git commit -m …`, `gh pr … --body …`.
 * Not `gh release`, which uploads the files it is given (`--title -n file` uploads `file`).
 */
export function isProse(bin: string, args: readonly string[], at: number): boolean {
  const commits = bin === "git" && (args[0] === "commit" || args[0] === "tag");
  const posts =
    bin === "gh" &&
    /^(?:pr|issue)$/.test(args[0] ?? "") &&
    /^(?:create|comment|edit|close|merge|review)$/.test(args[1] ?? "");
  const option = args[at - 1] ?? "";
  return commits ? /^(?:-a?m|--message)$/.test(option) : posts && GH_TEXT.has(option);
}
