import type { Forge } from "@codeden/contracts";

/**
 * The command-line hints CodeDen's briefs give agents, per forge (§9 Forges): the GitHub CLI
 * (`gh`) for GitHub projects, the Gitea CLI (`tea`) and plain git for Gitea ones. Everything else
 * an agent needs (opening a PR, its status, comments) goes through CodeDen's own tools, which
 * work on both.
 */
export interface ForgeCli {
  /** The host's name in prose ("GitHub", "Gitea"). */
  host: string;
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
  issueView: (n) => `gh issue view ${n} --comments`,
  prView: (n) => `gh pr view ${n} --comments`,
  prRead: (n) =>
    `\`gh pr diff ${n}\` and \`gh pr view ${n}\`; \`gh pr checks ${n}\` shows CI on its head`,
  runLogs: (sha) => `\`gh run list --commit ${sha}\` and \`gh run view <run id> --log-failed\``,
  failedLogs: "for GitHub Actions: `gh run view <run-id> --log-failed`",
};

const GITEA: ForgeCli = {
  host: "Gitea",
  issueView: (n) => `tea issues ${n} --comments`,
  prView: (n) => `tea pr ${n} --comments`,
  prRead: (n) =>
    `\`git fetch origin pull/${n}/head\` then \`git diff <base branch>...FETCH_HEAD\`, and \`tea pr ${n}\`; the \`get_pr_status\` tool shows CI on its head`,
  runLogs: (sha) =>
    `\`tea actions runs list\` (the runs for ${sha.slice(0, 7)}) and \`tea actions runs logs <run id>\``,
  failedLogs: "for Gitea Actions: `tea actions runs list`, then `tea actions runs logs <run-id>`",
};

export function forgeCli(forge: Forge | undefined = "github"): ForgeCli {
  return forge === "gitea" ? GITEA : GITHUB;
}
