import { dirname } from "node:path/posix";
import { isWin, type PathContext, resolveAgainst } from "./paths";

/**
 * Arguments that name a local path in a form of their own (§11.2): a container's mounts and a
 * relative symlink's target. Judged besides the word as a whole, never instead of it.
 */

export const CONTAINERS = new Set(["docker", "podman", "nerdctl"]);

/** The folders `docker run -v host:inside` and `--mount source=host` hand a container. */
export function mounts(bin: string, args: readonly string[]): string[] {
  if (!CONTAINERS.has(bin)) return [];
  return args.flatMap((arg, i) => {
    const flag = /^(?:--(volume|mount|secret)(?:=(.*))?|-[a-zA-Z]*?v=?(.*))$/s.exec(arg);
    if (!flag) return [];
    const value = flag[2] ?? (flag[3] || args[i + 1]) ?? "";
    // The host's side ends at the first colon, a Windows drive's own aside. Of several sources in
    // one `--mount` the last one counts, so each is judged.
    const sources =
      flag[1] === "mount" || flag[1] === "secret"
        ? [...value.replaceAll('"', "").matchAll(/(?:^|,)(?:source|src)=([^,]*)/gi)].map(
            (m) => m[1] as string,
          )
        : (/^(?:[a-z]:(?=[\\/]))?[^:]*/i.exec(value) ?? []);
    return sources.filter(Boolean);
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
