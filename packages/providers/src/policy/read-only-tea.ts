// Fork (Gitea and Forgejo forge): read-only rules for `tea`, the older Gitea CLI (§11.2 and
// §9 Forges), beside `read-only-gt.ts`. Moved verbatim from read-only-tools.ts.

/**
 * `tea` (the Gitea CLI) command groups by alias, and the reading forms of each: the group alone
 * or with an index lists or shows (`tea issues`, `tea pr 5`), `list`/`ls` lists, and a few
 * groups have nested reading verbs (`tea actions runs logs 7`, `tea releases assets list`).
 */
const TEA_GROUPS: Record<string, string> = {
  issues: "issues",
  issue: "issues",
  i: "issues",
  pulls: "pulls",
  pull: "pulls",
  pr: "pulls",
  labels: "labels",
  label: "labels",
  milestones: "milestones",
  milestone: "milestones",
  ms: "milestones",
  releases: "releases",
  release: "releases",
  r: "releases",
  times: "times",
  time: "times",
  t: "times",
  organizations: "organizations",
  organization: "organizations",
  org: "organizations",
  repos: "repos",
  repo: "repos",
  branches: "branches",
  branch: "branches",
  b: "branches",
  actions: "actions",
  action: "actions",
  notifications: "notifications",
  notification: "notifications",
  n: "notifications",
  comments: "comments",
  comment: "comments",
  c: "comments",
  wiki: "wiki",
};
/** Groups whose second word is a sub-group with verbs of its own. */
const TEA_NESTED = new Set(["actions", "releases", "milestones"]);
/** Reading verbs (a group's own, or a nested group's). */
const READ_ONLY_TEA = new Set([
  "list",
  "ls",
  "view",
  "show",
  "get",
  "search",
  "logs",
  "log",
  "review-comments",
  "rc",
  "revisions",
  "history",
]);
/** `tea` flags that take the next word as their value (`tea pr -r o/r ls`). */
const TEA_VALUED = new Set([
  "-l",
  "--login",
  "-r",
  "--repo",
  "-R",
  "--remote",
  "-o",
  "--output",
  "-f",
  "--fields",
  "--lm",
  "--limit",
  "-p",
  "--page",
  "--state",
  "--kind",
  "--keyword",
  "-k",
  "--labels",
  "--milestones",
  "--author",
  "-a",
  "--assignee",
  "--owner",
  "--type",
]);

const TEA_REFUSED =
  "Only read-only tea commands are allowed (list, view, an index, search, logs, GET api)";

/**
 * Why `tea <args>` (with their case: `-F` and `-f` differ) is refused in a read-only session.
 * The same rules as `gh`: listing and showing read; anything that creates, edits, closes,
 * merges, deletes, releases, checks out or logs in is refused, and `tea api` only GETs.
 */
export function teaDenial(args: string[]): string | undefined {
  if (args[0]?.toLowerCase() === "api") {
    const at = args.findIndex((a) => a === "-X" || a === "--method");
    const method = (
      at >= 0
        ? args[at + 1]
        : (args.find((a) => a.startsWith("--method="))?.slice(9) ??
          args.find((a) => /^-X./.test(a))?.slice(2))
    )?.toLowerCase();
    // A body (`-d`, `-f`, `-F`, `--data`, `--field`) makes tea send a POST.
    const body = args.some((a) => /^(-d|-f|-F|--data|--field|--Field)(=.*)?$/.test(a));
    if ((method && method !== "get") || body) {
      return "Only GET requests with tea api are allowed in a read-only session";
    }
    return undefined;
  }
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    if (TEA_VALUED.has(arg)) i += 1;
    else if (!arg.startsWith("-")) positional.push(arg.toLowerCase());
  }
  const [word, second, third] = positional;
  if (word === "whoami") return undefined;
  const group = word ? TEA_GROUPS[word] : undefined;
  if (!group) return TEA_REFUSED;
  if (READ_ONLY_TEA.has(second ?? "")) return undefined;
  // `tea comment 5 "text"` posts a comment: for comments only `list` reads.
  if (group === "comments") return TEA_REFUSED;
  // The group alone lists; an index shows one (`tea issues 12`, `tea pr 5`).
  if (second === undefined || /^\d+$/.test(second)) return undefined;
  // `tea actions runs logs 7`, `tea releases assets list`.
  if (TEA_NESTED.has(group) && READ_ONLY_TEA.has(third ?? "")) return undefined;
  return TEA_REFUSED;
}
