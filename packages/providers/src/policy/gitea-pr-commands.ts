// Fork (Gitea and Forgejo forge): `gt` and `tea` for `pull-request-commands.ts`.

/** `gt` flags with a value that may stand before the command (`gt -R o/r pr create`). */
const GT_VALUED = new Set(["-R", "--repo", "--remote", "--host", "--user", "--sudo", "--cwd"]);

/** The arguments of a Gitea CLI's command as `gh` would take them; those of `gh` as they are. */
export function asGhArgs(bin: string, args: string[]): string[] {
  if (bin !== "gt" && bin !== "tea") return args;
  let start = 0;
  while (args[start]?.startsWith("-")) start += GT_VALUED.has(args[start] as string) ? 2 : 1;
  const [group = "", ...rest] = [...args.slice(start), ...args.slice(0, start)];
  if (group.toLowerCase() === "api") {
    const words = rest.map((a) => a.replace(/^(https?:\/\/[^/]+)?\/?api\/v1\//, ""));
    // `tea api -d <json>` sends a body, as `--input` does.
    return [
      "api",
      ...words.map((a) => (bin === "tea" ? a.replace(/^(-d|--data)\b/, "--input") : a)),
    ];
  }
  if (bin === "gt") return [group, ...rest];
  // In `tea`, `-r` is the repository and `-R` a git remote; `tea pulls c` is `pr create`.
  const [verb = "", ...flags] = rest;
  return [
    /^(pulls?|pr)$/i.test(group) ? "pr" : group,
    verb.toLowerCase() === "c" ? "create" : verb,
    ...flags.map((a) => (a === "-R" ? "--remote" : a.replace(/^-r(?=$|=)/, "-R"))),
  ];
}
