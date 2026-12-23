import type { RiskAssessment } from "./assessment";
import { binName, unwrap } from "./command-words";
import { copyWrites } from "./copies";
import { downloadWrites } from "./downloads";
import { itemWrites } from "./item-writes";
import { CONTAINERS, linkTarget } from "./local-words";
import { moveTo } from "./locations";
import { homeOf, pathApi, resolveAgainst } from "./paths";
import { NO_READ } from "./provider-logins";
import { parseSearch, SEARCHES, searchOperands } from "./search-words";
import { braceAlternatives, secretArgument, toolOutputs } from "./secrets";
import { type SimpleCommand, wordPaths } from "./shell";
import type { RiskContext } from "./targets";
import { WILDCARD, wildcardPattern } from "./wildcard";
import { toolWrites } from "./write-tools";

/**
 * The user's own SSH keys and AWS credentials (§11.2): every file in `~/.ssh` but its settings and
 * public halves (`isOpenSsh`), and everything in `~/.aws`. Reading, copying, archiving or
 * searching one, or the folder itself, asks at every level like an agent CLI's login
 * (`./provider-logins`). Commands that use a key without showing it (`ssh -i`, `ssh-add`, `git`)
 * run freely, and writes and deletes are judged by the other rules only.
 */

/** A verdict on a read of the user's SSH keys or AWS credentials, which every level asks about. */
export function personalKeyRisk(reason: string): RiskAssessment {
  return { risky: true, action: "secrets", reason, always: true };
}

const FOLDERS = [".ssh", ".aws"];
/** The files looked for when a `**` stands before the folder, which could be anywhere then. */
const KNOWN_FILES = [
  ...["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"].map((name) => `.ssh/${name}`),
  ".aws/credentials",
];

/** True for what `~/.ssh` holds besides keys, by its path below the folder. */
function isOpenSsh(below: string[]): boolean {
  const [first = "", last = ""] = [below[0], below.at(-1)].map((name) => name?.toLowerCase());
  return /^(config|config\.d|known_hosts.*|authorized_keys.*)$/.test(first) || /\.pub$/.test(last);
}

/** True when the path segment `written` is, or as a wildcard matches, `name`. */
function matches(written: string, name: string): boolean {
  if (written.toLowerCase() === name.toLowerCase()) return true;
  // A shell's wildcard never matches a leading dot it doesn't write.
  if (name.startsWith(".") && !written.startsWith(".")) return false;
  return WILDCARD.test(written) && wildcardPattern(written, true)?.test(name) === true;
}

/**
 * True when `target` reaches a private SSH key or an AWS credentials file: a file in `~/.ssh` or
 * `~/.aws`, the folder itself, or a wildcard that may match one. A folder above them (`~`) doesn't
 * count, as for the agent CLIs' logins.
 */
export function touchesPersonalKey(target: string, ctx: RiskContext): boolean {
  const home = homeOf(ctx);
  if (!home || !target.trim()) return false;
  const p = pathApi(ctx);
  const split = (value: string) => value.replace(/\\/g, "/").split("/");
  const root = split(p.resolve(home).replace(/[\\/]$/, ""));
  return braceAlternatives(target).some((alt) => {
    // `~me/.ssh` is the user's own home; `/home/$USER/.ssh` may be.
    const own = alt.replace(/^~([\w.-]+)(?=\/)/, (all, name) => (name === root.at(-1) ? "~" : all));
    const parts = split(resolveAgainst(own, ctx)).map((part, i) =>
      i < root.length ? part.replace(/\$\{?\w+\}?/g, "*") : part,
    );
    if (parts.slice(0, root.length + 1).some((part) => part.includes("**"))) {
      const pattern = wildcardPattern(parts.join("/"), true);
      return KNOWN_FILES.some((file) => pattern?.test([...root, file].join("/")));
    }
    return FOLDERS.some((folder) => {
      const guarded = [...root, folder];
      if (!guarded.every((name, i) => matches(parts[i] ?? "", name))) return false;
      return folder !== ".ssh" || !isOpenSsh(parts.slice(guarded.length));
    });
  });
}

/**
 * Commands that change, describe, load or name a file and never show what is in it. What `find
 * -exec` and `fd -x` run on a file is judged as a command of its own (`./tool-scripts`).
 */
const QUIET = new Set([
  ...NO_READ,
  ...["chmod", "chown", "chgrp", "touch", "icacls", "attrib", "find", "fd"],
  ...["file", "readlink", "realpath", "basename", "dirname"],
  ...["ssh-add", "ssh-keygen", "ssh-copy-id", "ssh-agent"],
]);
const SSH = new Set(["ssh", "autossh", "sshpass", "scp", "sftp"]);
/** Programs whose plain words are subcommands and hosts, not files in the current folder. */
const NOT_FILES = new Set(["git", "aws", "ssh", "autossh", "sshpass"]);
/** Git's ways of printing any file it is given; its other commands only use a key. */
const GIT_READS = /^(diff|--no-index|hash-object|-[fF]|--(add-)?file(=.*)?)$/;

/** `ssh -oIdentityFile=key` in one word, as `-o IdentityFile=key` in two. */
const JOINED_IDENTITY = /^-oIdentityFile=/i;

/**
 * `args` without the key an ansible command connects with (`--private-key key`, `--key-file=key`).
 * A value that may be several words stays: only the first of them is the option's.
 */
function withoutAnsibleKey(bin: string, args: string[]): string[] {
  if (!/^ansible(-[a-z]+)?$/.test(bin)) return args;
  const one = (word: string) => !WILDCARD.test(word) && braceAlternatives(word).length === 1;
  return args.filter((arg, i) => {
    const named =
      /^--(private-key|key-file)=/.test(arg) ||
      /^--(private-key|key-file)$/.test(args[i - 1] ?? "");
    return !named || !one(arg);
  });
}

/** The words of `docker run` that name a volume, `host:inside`: the value of `-v`, or both in one. */
function volumeWords(bin: string, args: string[]): string[] {
  if (!CONTAINERS.has(bin)) return [];
  return args.filter(
    (arg, i) =>
      /^(--volume=|-[a-zA-Z]*v.)/.test(arg) || /^(--volume|-[a-zA-Z]*v)$/.test(args[i - 1] ?? ""),
  );
}

/**
 * The host's side of a volume word, each of its brace alternatives (`{a:/x,b:/y}`) on its own. The
 * colon of a drive (`C:\x`) or of PowerShell's `$env:HOME` doesn't end it.
 */
const hostSides = (word: string): string[] =>
  braceAlternatives(word).map((alt) => {
    const value = alt.replace(/^(--volume=|-[a-z]*?v=?)/i, "");
    return /^([a-z]:(?=[\\/]))?(\$\{?env:|[^:])*/i.exec(value)?.[0] ?? value;
  });

/** `cp ~/.ssh/config{,.bak}` as the two words the shell makes of it: a file and its copy. */
const suffixed = (word: string): string[] => {
  const words = /^[^{}]*\{,[^{},]+\}$/.test(word) ? braceAlternatives(word) : [];
  return words.length === 2 ? words : [word];
};

/** The folders `tar -C` works in: `into` when it extracts there, `from` when it reads them. */
function tarFolders(bin: string, args: string[]): { into: string[]; from: string[] } {
  if (bin !== "tar") return { into: [], from: [] };
  const folders = args.filter((_, i) => /^(-C|--directory)$/.test(args[i - 1] ?? ""));
  const extracts =
    /^-?[a-zA-Z]*x[a-zA-Z]*$/.test(args[0] ?? "") ||
    args.some((arg) => /^(-x[a-zA-Z]*|--extract|--get)$/.test(arg));
  return extracts ? { into: folders, from: [] } : { into: [], from: folders };
}

/**
 * The words `bin` writes, which are not read (`cp new ~/.ssh/id_x`). Not one that makes several
 * (`cp ~/{.ssh/id_x,copy}`), nor the database `sqlite3` opens, which it reads too.
 */
function writtenWords(cmd: SimpleCommand, bin: string, args: string[], ctx: RiskContext): string[] {
  const copies = copyWrites(bin, args, ctx);
  const downloads = downloadWrites(cmd, ctx);
  return [
    ...[...copies.words, ...(copies.also ?? []), ...toolOutputs(bin, args)],
    ...[...(bin === "sqlite3" ? [] : toolWrites(bin, args)), ...itemWrites(cmd, ctx).words],
    ...[...downloads.words, ...downloads.targets],
  ].filter((word) => braceAlternatives(word).length === 1);
}

/**
 * One simple command's read of a private SSH key or an AWS credentials file: any argument that
 * reaches one, read as `providerLoginCommand` reads them, but what the command writes or only uses.
 */
export function personalKeyCommand(
  cmd: SimpleCommand,
  given: RiskContext,
): RiskAssessment | undefined {
  const item = cmd.reads?.find((read) => touchesPersonalKey(read, given));
  if (item) return personalKeyRisk(`Reads an SSH key or AWS credentials: ${item}`);
  const { tokens, chdir } = unwrap(cmd.words);
  const bin = binName(tokens[0]);
  if (QUIET.has(bin)) return undefined;
  // `tee x < ~/.ssh/id_x`, `$(< ~/.ssh/id_x)`: read, whatever the command does with its words.
  const from = cmd.from?.find((file) => touchesPersonalKey(file, given));
  if (from) return personalKeyRisk(`Reads an SSH key or AWS credentials: ${from}`);
  let args = tokens.slice(1);
  if (bin === "git" && !args.some((arg) => GIT_READS.test(arg))) return undefined;
  // Not behind `xargs`, which adds words of its own after these.
  if (binName(cmd.words[0]) === "cp") args = args.flatMap(suffixed);
  const tar = tarFolders(bin, args);
  const written = [...writtenWords(cmd, bin, args, given), ...tar.into];
  // `ssh -i key`, `ssh -S socket`: named, never shown.
  if (SSH.has(bin)) {
    args = args.filter(
      (arg, i) => !/^-[a-zA-Z0-9]*[iSE]$/.test(args[i - 1] ?? "") && !JOINED_IDENTITY.test(arg),
    );
  }
  args = withoutAnsibleKey(bin, args);
  const volumes = volumeWords(bin, args);
  if (bin === "dd") args = args.map((arg) => arg.replace(/^if=/, ""));
  // `env -C ~/.ssh cat id_x`, `tar -C ~ -cz .ssh`
  const moved = [...chdir, ...tar.from].reduce((at, dir) => moveTo(dir, at), given);
  for (const ctx of moved === given ? [given] : [given, moved]) {
    const link = linkTarget(bin, args, ctx);
    if (link?.dirs.some((dir) => touchesPersonalKey(link.target, { ...ctx, dir }))) {
      return personalKeyRisk(`Links an SSH key or AWS credentials: ${link.target}`);
    }
    const reads = (path: string) => {
      const bare = !/[\\/~$]/.test(path);
      // Options, counts and `host:` are no files in the shell's folder (`cd ~/.ssh && head -n 5 x`).
      const names = NOT_FILES.has(bin) && !args.includes("--no-index");
      if (bare && (names || /^(-.*|\d+|[\w.@-]{2,}:)$/.test(path))) return false;
      return touchesPersonalKey(path, ctx);
    };
    const found = secretArgument(bin, args, written, reads, (word, from) =>
      wordPaths(cmd, word, from).flatMap((path) =>
        volumes.includes(word) ? hostSides(path) : path,
      ),
    );
    if (found) return personalKeyRisk(`Reads an SSH key or AWS credentials: ${found}`);
    // A search with no folder reads the one the shell is in (`cd ~/.aws && grep -r key`).
    const here = SEARCHES.has(bin) && !cmd.piped && !searchOperands(parseSearch(bin, args)).length;
    if (here && touchesPersonalKey(".", ctx)) {
      return personalKeyRisk("Searches the folder of the user's SSH keys or AWS credentials");
    }
  }
  return undefined;
}
