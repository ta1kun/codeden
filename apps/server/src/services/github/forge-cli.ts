import type { Forge, GitHubRepo, Project } from "@codeden/contracts";

/**
 * The command-line hints CodeDen's briefs give agents, per forge (§9 Forges): the GitHub CLI
 * (`gh`) for GitHub projects; for Gitea ones the Gitea CLI that is installed (`gt`, gitea-cli,
 * else `tea`) and plain git. Everything else an agent needs (opening a PR, its status, comments)
 * goes through CodeDen's own tools, which work on both.
 */
export interface ForgeCli {
  /** The host's name in prose ("GitHub", "Gitea"). */
  host: string;
  /** The CLI agents use on it (`gh`, `gt`, `tea`). */
  name: string;
  /** Read an issue with its comments. */
  issueView(number: number): string;
  /** Read a pull request with its comments. */
  prView(number: number): string;
  /** How a reviewer reads a pull request and its CI (one sentence fragment). */
  prRead(number: number | ""): string;
  /** How to read the CI logs of a commit on the default branch. */
  runLogs(sha: string): string;
  /** How to read the logs of failed CI on a PR. */
  failedLogs: string;
}

const GITHUB: ForgeCli = {
  host: "GitHub",
  name: "gh",
  issueView: (n) => `gh issue view ${n} --comments`,
  prView: (n) => `gh pr view ${n} --comments`,
  prRead: (n) =>
    `\`gh pr diff ${n}\` and \`gh pr view ${n}\`; \`gh pr checks ${n}\` shows CI on its head`,
  runLogs: (sha) => `\`gh run list --commit ${sha}\` and \`gh run view <run id> --log-failed\``,
  failedLogs: "for GitHub Actions: `gh run view <run-id> --log-failed`",
};

/** gitea-cli: its commands follow `gh`'s. */
const GT: ForgeCli = {
  host: "Gitea",
  name: "gt",
  issueView: (n) => `gt issue view ${n} --comments`,
  prView: (n) => `gt pr view ${n} --comments`,
  prRead: (n) =>
    `\`gt pr diff ${n}\` and \`gt pr view ${n}\`; \`gt pr checks ${n}\` shows CI on its head`,
  runLogs: (sha) => `\`gt run list --commit ${sha}\` and \`gt run logs <run id> --failed\``,
  failedLogs: "for Gitea Actions: `gt run logs <run-id> --failed`",
};

const TEA: ForgeCli = {
  host: "Gitea",
  name: "tea",
  issueView: (n) => `tea issues ${n} --comments`,
  prView: (n) => `tea pr ${n} --comments`,
  prRead: (n) =>
    `\`git fetch origin pull/${n}/head\` then \`git diff <base branch>...FETCH_HEAD\`, and \`tea pr ${n}\`; the \`get_pr_status\` tool shows CI on its head`,
  runLogs: (sha) =>
    `\`tea actions runs list\` (the runs for ${sha.slice(0, 7)}) and \`tea actions runs logs <run id>\``,
  failedLogs: "for Gitea Actions: `tea actions runs list`, then `tea actions runs logs <run-id>`",
};

// shortcut: the Gitea CLI installed on this machine, as `GiteaAuth` last found it (one server
// per machine); `gt` until it has looked. Pass it per call if a server ever serves two machines.
let giteaCli: "gt" | "tea" = "gt";

/** Record the Gitea CLI found on this machine (`GiteaAuth`). */
export function noteGiteaCli(name: "gt" | "tea"): void {
  giteaCli = name;
}

/**
 * A repository's web page: on the Gitea server it is on, else on github.com. For links built
 * without asking the forge (issues the sync hasn't seen, PRs named in notices).
 */
export function repoWebUrl(
  repo: Pick<GitHubRepo, "owner" | "repo" | "forge" | "serverUrl">,
): string {
  const base =
    repo.forge === "gitea" && repo.serverUrl
      ? repo.serverUrl.replace(/\/+$/, "")
      : "https://github.com";
  return `${base}/${repo.owner}/${repo.repo}`;
}

/** The web page of PR `number` (`pulls/` on Gitea, `pull/` on GitHub). */
export function prWebUrl(repo: Parameters<typeof repoWebUrl>[0], number: number): string {
  return `${repoWebUrl(repo)}/${repo.forge === "gitea" ? "pulls" : "pull"}/${number}`;
}

/** A project's host in prose: "Gitea" for a Gitea project, else "GitHub" (as texts always said). */
export function hostOf(project: Project | null | undefined): "GitHub" | "Gitea" {
  return project?.kind === "github" && project.github.forge === "gitea" ? "Gitea" : "GitHub";
}

export function forgeCli(forge: Forge | undefined = "github"): ForgeCli {
  if (forge !== "gitea") return GITHUB;
  return giteaCli === "tea" ? TEA : GT;
}
