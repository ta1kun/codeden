/**
 * Read-only rules for `gt` (gitea-cli, the Gitea CLI that replaced `tea`), §11.2 and §9 Forges:
 * the treatment `gh` gets. Its commands follow `gh`'s (`gt <group> <verb>`), so the same groups
 * read with the same verbs; `gt api` only GETs. Auth (`gt auth token` prints the token), admin,
 * extensions, aliases, keys and every writing verb are refused, as for `gh`.
 */

/** `gt` command groups whose reading verbs may run (as `gh`'s list: no auth, admin, extension). */
const GT_GROUPS = new Set([
  "pr",
  "issue",
  "repo",
  "run",
  "workflow",
  "release",
  "label",
  "milestone",
  "project",
  "org",
  "team",
  "secret",
  "variable",
  "branch",
  "tag",
  "commit",
  "notification",
  "package",
  "runner",
]);
/** `gt <group> <verb>` verbs that only read (`get` and `versions` print, `watch` follows). */
const READ_ONLY_GT = new Set([
  "view",
  "list",
  "status",
  "diff",
  "checks",
  "timeline",
  "logs",
  "jobs",
  "watch",
  "get",
  "compare",
  "versions",
  "protection",
]);
/** Groups that only read, whatever follows. */
const GT_READ_GROUPS = new Set(["search", "status", "activity", "schema"]);
/** Global `gt` flags that take the next word as their value (`gt -R o/r pr list`). */
const GT_VALUED = new Set([
  "-r",
  "--repo",
  "--remote",
  "--host",
  "--user",
  "--sudo",
  "--cwd",
  "--json",
  "-q",
  "--jq",
  "--template",
  "--csv",
]);

const GT_REFUSED =
  "Only read-only gt commands are allowed (view, list, status, diff, checks, logs, search, GET api)";

/** Why `gt <args>` (with their case: `-F` and `-f` differ) is refused in a read-only session. */
export function gtDenial(args: string[]): string | undefined {
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    if (GT_VALUED.has(arg.toLowerCase())) i += 1;
    else if (!arg.startsWith("-")) positional.push(arg.toLowerCase());
  }
  const [group, verb] = positional;
  if (group === "api") {
    const at = args.findIndex((a) => a === "-X" || a === "--method");
    const method = (
      at >= 0
        ? args[at + 1]
        : (args.find((a) => a.startsWith("--method="))?.slice(9) ??
          args.find((a) => /^-X./.test(a))?.slice(2))
    )?.toLowerCase();
    // Fields (`-f`, `-F`, `--raw-field`, `--field`) and `--input` make gt send a POST.
    const body = args.some((a) => /^(-f|-F|--field|--raw-field|--input)(=.*)?$/.test(a));
    if ((method && method !== "get" && method !== "head") || body) {
      return "Only GET requests with gt api are allowed in a read-only session";
    }
    return undefined;
  }
  if (group && GT_READ_GROUPS.has(group)) return undefined;
  if (!group || !GT_GROUPS.has(group) || !verb || !READ_ONLY_GT.has(verb)) return GT_REFUSED;
  return undefined;
}
