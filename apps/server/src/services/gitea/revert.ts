import type { GitHubPrRef, GitHubRepo } from "@codeden/contracts";
import { revertTestResults } from "../factory/github-port-revert";
import type { GiteaClient } from "./client";
import type { GiteaForge } from "./forge";
import { branchHead, gitCommit } from "./forge-factory";

/**
 * The factory's automatic revert on Gitea (§10.1 Merge, §9 Forges), through the API like on
 * GitHub: when the squash merge is still the head of the default branch, one commit on a new
 * branch (`POST /contents`, every file operation in one commit) puts back each file the merge
 * changed, as its parent had it, binary files and deletions included. The new branch's tree is
 * then compared with the parent's tree; on any difference the branch is deleted and the factory
 * asks an agent to write the revert, as it does when main moved on. Nothing is written to the
 * default branch.
 *
 * Falls back (null) when: the default branch moved on, the merge isn't a squash (one parent), a
 * changed path is a symlink, an executable or a submodule, or only a mode changed (the contents
 * API writes plain files), the tree listing is cut short, the API refuses, or the tree differs.
 */

const path = (repo: GitHubRepo, rest = "") =>
  `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}${rest}`;

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

/** Plain files, the only kind the contents API writes. */
const PLAIN = "100644";
const TREE_PAGE = 1000;

/**
 * Every file of a commit's tree (recursive, all pages; directories left out); null when Gitea
 * cuts it short. Gitea's API names no tree sha of its own (its `commit.tree.sha` is the commit's
 * sha), so trees are compared by these listings: same paths, modes and blob shas.
 */
export async function treeOf(
  client: GiteaClient,
  repo: GitHubRepo,
  commitSha: string,
): Promise<Map<string, TreeEntry> | null> {
  const treeSha = commitSha;
  const entries = new Map<string, TreeEntry>();
  for (let page = 1; page <= 100; page++) {
    const res = await client.request<{
      tree?: TreeEntry[];
      truncated?: boolean;
      total_count?: number;
    }>(path(repo, `/git/trees/${encodeURIComponent(treeSha)}`), {
      query: { recursive: true, page, per_page: TREE_PAGE },
    });
    for (const e of res?.tree ?? []) if (e.type !== "tree") entries.set(e.path, e);
    if (!res?.truncated) return entries;
    if (!res.tree?.length) return null;
  }
  return null;
}

/** Whether two listings hold the same files: paths, modes and blob shas. */
export function sameFiles(a: Map<string, TreeEntry>, b: Map<string, TreeEntry>): boolean {
  if (a.size !== b.size) return false;
  for (const [p, e] of a) {
    const other = b.get(p);
    if (!other || other.sha !== e.sha || other.mode !== e.mode || other.type !== e.type) {
      return false;
    }
  }
  return true;
}

type FileOp =
  | { operation: "create"; path: string; content: string }
  | { operation: "update"; path: string; content: string; sha: string }
  | { operation: "delete"; path: string; sha: string };

/** The operations that turn `merged` back into `before`; null when they can't be expressed. */
export function revertOperations(
  before: Map<string, TreeEntry>,
  merged: Map<string, TreeEntry>,
): Array<{ op: FileOp["operation"]; path: string; from?: TreeEntry; to?: TreeEntry }> | null {
  const ops: Array<{ op: FileOp["operation"]; path: string; from?: TreeEntry; to?: TreeEntry }> =
    [];
  const paths = new Set([...before.keys(), ...merged.keys()]);
  for (const p of [...paths].sort()) {
    const was = before.get(p);
    const now = merged.get(p);
    if (was && now && was.sha === now.sha && was.mode === now.mode) continue;
    // The contents API writes plain files only: anything else must be left to an agent.
    for (const e of [was, now]) if (e && (e.type !== "blob" || e.mode !== PLAIN)) return null;
    if (was && now) ops.push({ op: "update", path: p, from: now, to: was });
    else if (was) ops.push({ op: "create", path: p, to: was });
    else if (now) ops.push({ op: "delete", path: p, from: now });
  }
  return ops;
}

async function blob(client: GiteaClient, repo: GitHubRepo, sha: string): Promise<string> {
  const res = await client.request<{ content?: string; encoding?: string }>(
    path(repo, `/git/blobs/${encodeURIComponent(sha)}`),
  );
  if (res?.encoding !== "base64" || typeof res.content !== "string") {
    throw new Error(`blob ${sha} came back without base64 content`);
  }
  return res.content.replace(/\s+/g, "");
}

export async function revertMerge(
  forge: GiteaForge,
  repo: GitHubRepo,
  merge: { sha: string; prNumber: number; title: string },
): Promise<GitHubPrRef | null> {
  const { client } = forge;
  const main = repo.defaultBranch;
  if ((await branchHead(client, repo, main)) !== merge.sha) return null;
  const merged = await gitCommit(client, repo, merge.sha);
  const parent = merged.parents?.[0]?.sha;
  if (!parent || merged.parents?.length !== 1) return null;
  const [was, now] = await Promise.all([
    treeOf(client, repo, parent),
    treeOf(client, repo, merge.sha),
  ]);
  if (!was || !now) return null;
  const plan = revertOperations(was, now);
  if (!plan || plan.length === 0) return null;
  const files: FileOp[] = [];
  for (const step of plan) {
    if (step.op === "delete") {
      files.push({ operation: "delete", path: step.path, sha: step.from?.sha as string });
      continue;
    }
    const content = await blob(client, repo, step.to?.sha as string);
    files.push(
      step.op === "update"
        ? { operation: "update", path: step.path, content, sha: step.from?.sha as string }
        : { operation: "create", path: step.path, content },
    );
  }
  const branch = `codeden/revert-${merge.prNumber}-${merge.sha.slice(0, 7)}`;
  try {
    await client.request(path(repo, "/contents"), {
      method: "POST",
      body: {
        branch: main,
        new_branch: branch,
        message: `Revert "${merge.title}" (#${merge.prNumber})\n\nAutomatic revert by the CodeDen factory: CI on ${main} failed after the merge.`,
        files,
      },
    });
  } catch {
    return null;
  }
  // The commit must sit right on the merge and restore the parent's files exactly.
  const headSha = await branchHead(client, repo, branch);
  const head = await gitCommit(client, repo, headSha);
  const restored = await treeOf(client, repo, headSha);
  const exact =
    head.parents?.length === 1 &&
    head.parents[0]?.sha === merge.sha &&
    restored !== null &&
    sameFiles(restored, was);
  if (!exact) {
    await client
      .request(path(repo, `/branches/${encodeURIComponent(branch)}`), { method: "DELETE" })
      .catch(() => undefined);
    return null;
  }
  const pr = await forge.createPr(repo, {
    title: `Revert "${merge.title}"`,
    body: `Reverts #${merge.prNumber} (${merge.sha}).\n\nCI on \`${main}\` failed after the merge, so the CodeDen factory opened this revert and paused its loop. It merges first, once its own CI is green; the loop resumes when \`${main}\` is green again.\n\n${revertTestResults(main, merge.prNumber)}`,
    head: branch,
    base: main,
  });
  return { number: pr.number, url: pr.url, state: "open", title: pr.title };
}
