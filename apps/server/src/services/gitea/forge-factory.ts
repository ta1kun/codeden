import type { ChecksState, GitHubPrRef, GitHubRepo } from "@codeden/contracts";
import { ServiceError } from "../errors";
import type { CiPolicy } from "../factory/ci-policy";
import type { MainSince } from "../factory/github-port";
import type { CompareFile } from "../github/forge";
import {
  combineChecks,
  VISION_BRANCH,
  VISION_COMMIT_MESSAGE,
  VISION_PR_TITLE,
  visionPrBody,
} from "../github/forge-github-factory";
import type { GiteaClient } from "./client";
import type { GiteaForge } from "./forge";
import { type GiteaPull, splitDiff, statusState } from "./mapping";
import { sameFiles, treeOf } from "./revert";

/**
 * Gitea's side of the factory's merge queue (§10.1, §9 Forges): CI from commit statuses (Gitea
 * Actions report there), compares, update-branch, revert checks and the vision PR. What Gitea
 * has no API for degrades to "unknown" (the loop then waits or asks an agent), never to a guess.
 */

const path = (repo: GitHubRepo, rest = "") =>
  `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}${rest}`;

/** Commits a compare lists at most per call; past it `complete` is false. */
const COMPARE_COMMITS = 250;

export async function commitChecks(
  forge: GiteaForge,
  repo: GitHubRepo,
  sha: string,
): Promise<{ state: ChecksState; failed: string[] }> {
  const combined = await forge.status(repo, sha);
  return combineChecks(
    (combined?.statuses ?? []).map((s) => {
      const state = statusState(s);
      return {
        name: s.context || "status",
        state: state === "SUCCESS" ? "success" : state === "PENDING" ? "pending" : "failure",
      };
    }),
  );
}

export async function branchHead(
  client: GiteaClient,
  repo: GitHubRepo,
  branch: string,
): Promise<string> {
  const res = await client.request<{ commit?: { id?: string } }>(
    path(repo, `/branches/${encodeURIComponent(branch)}`),
  );
  const sha = res?.commit?.id;
  if (!sha) throw new ServiceError(404, "github_not_found", `Gitea: no branch ${branch}`);
  return sha;
}

interface GiteaCommit {
  sha: string;
  created?: string;
  commit?: { committer?: { date?: string } };
  parents?: Array<{ sha: string }>;
  files?: Array<{ filename: string }>;
}

/**
 * The default branch's newest commit at `at`. `until` filters on servers that know it; the
 * commit dates are checked here too, page by page, for those that don't.
 */
export async function mainShaAt(
  client: GiteaClient,
  repo: GitHubRepo,
  at: string,
): Promise<string | null> {
  const limit = Date.parse(at);
  for (let page = 1; page <= 5; page++) {
    const commits = await client.request<GiteaCommit[] | null>(path(repo, "/commits"), {
      query: { sha: repo.defaultBranch, until: at, page, limit: 50, stat: false, files: false },
    });
    for (const c of commits ?? []) {
      const date = Date.parse(c.commit?.committer?.date ?? c.created ?? "");
      if (!Number.isNaN(date) && date <= limit) return c.sha;
    }
    if (!commits || commits.length < 50) return null;
  }
  return null;
}

/** What the default branch has that `headSha` doesn't: a compare from the head to it. */
export async function mainSince(
  client: GiteaClient,
  repo: GitHubRepo,
  headSha: string,
): Promise<MainSince> {
  const data = await client.request<{ total_commits?: number; commits?: GiteaCommit[] }>(
    path(
      repo,
      `/compare/${encodeURIComponent(headSha)}...${encodeURIComponent(repo.defaultBranch)}`,
    ),
  );
  const commits = data?.commits ?? [];
  const files = new Set<string>();
  for (const c of commits) for (const f of c.files ?? []) files.add(f.filename);
  const behind = data?.total_commits ?? commits.length;
  return {
    behind,
    files: [...files],
    complete: commits.length === behind && behind < COMPARE_COMMITS,
  };
}

/**
 * The files of `<base>...<headSha>` with their hunks, from the compare's raw diff. Servers
 * that can't send one answer `github_not_found`, which leaves the review fingerprint unknown.
 */
export async function compareFiles(
  client: GiteaClient,
  repo: GitHubRepo,
  base: string,
  headSha: string,
): Promise<CompareFile[]> {
  const diff = await client.request<string>(
    path(repo, `/compare/${encodeURIComponent(base)}...${encodeURIComponent(headSha)}`),
    { query: { output: "diff" }, text: true },
  );
  if (!diff.startsWith("diff --git ") && diff.trim() !== "") {
    throw new ServiceError(404, "github_not_found", "Gitea: this server sends no compare diffs");
  }
  return [...splitDiff(diff)].map(([filename, patch]) => ({ filename, status: "modified", patch }));
}

/**
 * Merge the default branch into the PR's branch (`pulls/:n/update`). Gitea takes no expected
 * head, so the head is checked first; a push in between is the remaining race.
 */
export async function updateBranch(
  client: GiteaClient,
  repo: GitHubRepo,
  number: number,
  expectedHeadSha: string,
): Promise<void> {
  const pull = await client.request<GiteaPull>(path(repo, `/pulls/${number}`));
  if (pull.head.sha !== expectedHeadSha) {
    throw new ServiceError(422, "github_validation", "Gitea: the pull request's head moved");
  }
  await client.request(path(repo, `/pulls/${number}/update`), {
    method: "POST",
    query: { style: "merge" },
  });
}

/** False when Actions are off for the repository; null otherwise (workflows aren't listed). */
/** Workflow folders in the order Gitea Actions reads them: the first that exists is used. */
export const GITEA_WORKFLOW_DIRS = [".gitea/workflows", ".github/workflows"];
/** More workflow files than this is "unknown", as on GitHub. */
const MAX_WORKFLOWS = 12;

/**
 * Whether CI must run on PRs into `branch` (`ci-policy.ts`): "required" when its protection
 * requires status checks, "absent" when Actions are off or no workflow folder exists, else the
 * sources of the workflow files Gitea Actions would read at the branch's head. Anything it can't
 * read completely is "unknown" (or throws), which never lets the factory skip CI.
 */
export async function ciPolicy(
  client: GiteaClient,
  repo: GitHubRepo,
  branch: string,
): Promise<CiPolicy> {
  const base = await client.request<{ commit?: { id?: string }; enable_status_check?: boolean }>(
    path(repo, `/branches/${encodeURIComponent(branch)}`),
  );
  if (base?.enable_status_check) return "required";
  const info = await client.request<{ has_actions?: boolean | null }>(path(repo));
  if (info?.has_actions === false) return "absent";
  const ref = base?.commit?.id;
  if (!ref) return "unknown";
  for (const dir of GITEA_WORKFLOW_DIRS) {
    let entries: Array<{ name: string; path: string; type: string }>;
    try {
      entries = await client.request(path(repo, `/contents/${dir}`), { query: { ref } });
    } catch (error) {
      if (error instanceof ServiceError && error.code === "github_not_found") continue;
      throw error;
    }
    if (!Array.isArray(entries)) return "unknown";
    const files = entries.filter((e) => e.type === "file" && /\.ya?ml$/i.test(e.name));
    if (files.length > MAX_WORKFLOWS) return "unknown";
    const sources: string[] = [];
    for (const f of files) {
      const file = await client.request<{ content?: string | null; encoding?: string | null }>(
        path(repo, `/contents/${f.path.split("/").map(encodeURIComponent).join("/")}`),
        { query: { ref } },
      );
      if (!file?.content || file.encoding !== "base64") return "unknown";
      sources.push(Buffer.from(file.content, "base64").toString());
    }
    return sources;
  }
  return "absent";
}

export async function gitCommit(client: GiteaClient, repo: GitHubRepo, sha: string) {
  return client.request<{
    sha: string;
    parents?: Array<{ sha: string }>;
    commit?: { tree?: { sha?: string } };
  }>(path(repo, `/git/commits/${encodeURIComponent(sha)}`), {
    query: { stat: false, files: false, verification: false },
  });
}

/** Whether `headSha` is exactly the revert of squash merge `mergeSha` (tree comparison). */
export async function revertMatches(
  client: GiteaClient,
  repo: GitHubRepo,
  revert: { headSha: string; mergeSha: string },
): Promise<boolean> {
  const head = await gitCommit(client, repo, revert.headSha);
  if (head.parents?.length !== 1 || head.parents[0]?.sha !== revert.mergeSha) return false;
  const merge = await gitCommit(client, repo, revert.mergeSha);
  const parent = merge.parents?.[0]?.sha;
  if (!parent || merge.parents?.length !== 1) return false;
  // Gitea's `commit.tree.sha` is the commit's own sha: compare the file listings instead.
  const [restored, before] = await Promise.all([
    treeOf(client, repo, revert.headSha),
    treeOf(client, repo, parent),
  ]);
  return restored !== null && before !== null && sameFiles(restored, before);
}

/**
 * Commit the vision file to `codeden/vision` with the contents API and open (or update) its PR.
 * Null when the file already matches. A stale branch from a closed vision PR is replaced.
 */
export async function shareVision(
  forge: GiteaForge,
  repo: GitHubRepo,
  file: string,
  contents: string,
): Promise<GitHubPrRef | null> {
  const { client } = forge;
  const open = await forge.openPrFor(repo, VISION_BRANCH);
  const branch = open ? VISION_BRANCH : repo.defaultBranch;
  const current = await client
    .request<{ sha?: string; content?: string }>(path(repo, `/contents/${encodeURI(file)}`), {
      query: { ref: branch },
    })
    .catch((error: unknown) => {
      if (error instanceof ServiceError && error.code === "github_not_found") return null;
      throw error;
    });
  const encoded = Buffer.from(contents, "utf8").toString("base64");
  const same =
    current?.content !== undefined &&
    Buffer.from(current.content, "base64").toString("utf8") === contents;
  const ref = (pr: { number: number; url: string; title: string }): GitHubPrRef => ({
    ...pr,
    state: "open",
  });
  if (same) return open ? ref(open) : null;
  if (!open) {
    await client
      .request(path(repo, `/branches/${encodeURIComponent(VISION_BRANCH)}`), { method: "DELETE" })
      .catch(() => undefined);
  }
  await client.request(path(repo, `/contents/${encodeURI(file)}`), {
    method: current?.sha ? "PUT" : "POST",
    body: {
      content: encoded,
      message: VISION_COMMIT_MESSAGE,
      branch,
      ...(current?.sha ? { sha: current.sha } : {}),
      ...(open ? {} : { new_branch: VISION_BRANCH }),
    },
  });
  if (open) return ref(open);
  const pr = await forge.createPr(repo, {
    title: VISION_PR_TITLE,
    body: visionPrBody(file, repo.defaultBranch),
    head: VISION_BRANCH,
    base: repo.defaultBranch,
  });
  return ref(pr);
}
