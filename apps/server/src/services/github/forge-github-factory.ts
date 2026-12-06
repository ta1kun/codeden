import type { ChecksState, GitHubPrRef, GitHubRepo } from "@codeden/contracts";
import type { IssueAuthor } from "../factory/github-port";
import type { GithubClient } from "./client";
import { authorAssociation } from "./graphql";

/**
 * GitHub's side of the factory's reads and writes that aren't issues or PR sync: who opened an
 * issue, CI on a commit, a branch's head, and committing the vision file (`GithubForge`).
 */

/** Branch the vision editor commits to. */
export const VISION_BRANCH = "codeden/vision";

export async function issueAuthor(
  client: GithubClient,
  repo: GitHubRepo,
  number: number,
): Promise<IssueAuthor> {
  const data = await client.run(
    async (o) =>
      (await o.rest.issues.get({ owner: repo.owner, repo: repo.repo, issue_number: number })).data,
  );
  return {
    login: data.user?.login ?? null,
    association: authorAssociation(data.author_association),
  };
}

export function branchHead(client: GithubClient, repo: GitHubRepo, branch: string) {
  return client.run(
    async (o) =>
      (await o.rest.repos.getBranch({ owner: repo.owner, repo: repo.repo, branch })).data.commit
        .sha,
  );
}

/** Commit statuses and check runs on `sha`, combined. */
export function commitChecks(
  client: GithubClient,
  repo: GitHubRepo,
  sha: string,
): Promise<{ state: ChecksState; failed: string[] }> {
  return client.run(async (o) => {
    const [combined, runs] = await Promise.all([
      o.rest.repos.getCombinedStatusForRef({ owner: repo.owner, repo: repo.repo, ref: sha }),
      o.rest.checks.listForRef({ owner: repo.owner, repo: repo.repo, ref: sha, per_page: 100 }),
    ]);
    const states: Array<{ name: string; state: "success" | "failure" | "pending" }> = [
      ...combined.data.statuses.map((s) => ({
        name: s.context,
        state:
          s.state === "success"
            ? ("success" as const)
            : s.state === "pending"
              ? ("pending" as const)
              : ("failure" as const),
      })),
      ...runs.data.check_runs.map((r) => ({
        name: r.name,
        state:
          r.status !== "completed"
            ? ("pending" as const)
            : ["success", "neutral", "skipped"].includes(r.conclusion ?? "")
              ? ("success" as const)
              : ("failure" as const),
      })),
    ];
    return combineChecks(states);
  });
}

/** One state for a commit's checks: any failure fails, any pending waits, none is `none`. */
export function combineChecks(
  states: Array<{ name: string; state: "success" | "failure" | "pending" }>,
): { state: ChecksState; failed: string[] } {
  const failed = states.filter((s) => s.state === "failure").map((s) => s.name);
  if (states.length === 0) return { state: "none", failed };
  if (failed.length > 0) return { state: "failure", failed };
  if (states.some((s) => s.state === "pending")) return { state: "pending", failed };
  return { state: "success", failed };
}

export function shareVision(
  client: GithubClient,
  repo: GitHubRepo,
  path: string,
  contents: string,
): Promise<GitHubPrRef | null> {
  const { owner, repo: name, defaultBranch } = repo;
  const ref = (pr: { number: number; html_url: string; title: string }): GitHubPrRef => ({
    number: pr.number,
    url: pr.html_url,
    state: "open",
    title: pr.title,
  });
  return client.run(async (o) => {
    const open = (
      await o.rest.pulls.list({
        owner,
        repo: name,
        head: `${owner}:${VISION_BRANCH}`,
        state: "open",
        per_page: 1,
      })
    ).data[0];
    const parentRef = open ? `heads/${VISION_BRANCH}` : `heads/${defaultBranch}`;
    const parent = (await o.rest.git.getRef({ owner, repo: name, ref: parentRef })).data.object.sha;
    const parentTree = (await o.rest.git.getCommit({ owner, repo: name, commit_sha: parent })).data
      .tree.sha;
    const tree = await o.rest.git.createTree({
      owner,
      repo: name,
      base_tree: parentTree,
      tree: [{ path, mode: "100644", type: "blob", content: contents }],
    });
    if (tree.data.sha === parentTree) return open ? ref(open) : null;
    const commit = await o.rest.git.createCommit({
      owner,
      repo: name,
      message: VISION_COMMIT_MESSAGE,
      tree: tree.data.sha,
      parents: [parent],
    });
    if (open) {
      await o.rest.git.updateRef({
        owner,
        repo: name,
        ref: `heads/${VISION_BRANCH}`,
        sha: commit.data.sha,
      });
      return ref(open);
    }
    // A stale branch from a merged or closed vision PR is reset onto the new commit.
    await o.rest.git
      .createRef({ owner, repo: name, ref: `refs/heads/${VISION_BRANCH}`, sha: commit.data.sha })
      .catch(() =>
        o.rest.git.updateRef({
          owner,
          repo: name,
          ref: `heads/${VISION_BRANCH}`,
          sha: commit.data.sha,
          force: true,
        }),
      );
    const pr = await o.rest.pulls.create({
      owner,
      repo: name,
      head: VISION_BRANCH,
      base: defaultBranch,
      title: VISION_PR_TITLE,
      body: visionPrBody(path, defaultBranch),
    });
    return ref(pr.data);
  });
}

export const VISION_COMMIT_MESSAGE =
  "docs: update the project vision\n\nSaved from the CodeDen vision editor.";
export const VISION_PR_TITLE = "Update the project vision";

export function visionPrBody(path: string, defaultBranch: string): string {
  return `Commits \`${path}\`, saved from the CodeDen vision editor. The factory reads the vision from the local checkout right away; merging this shares it with agent worktrees, which start from \`${defaultBranch}\`.`;
}
