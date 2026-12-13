import type { GitHubRepo, GithubAuthorAssociation, GithubConnection } from "@codeden/contracts";
import { errorMessage, ServiceError } from "../errors";
import type { Commenter, IssueAuthor } from "../factory/github-port";
import type { ConditionalResult } from "../github/client";
import type { RestIssue } from "../github/diff";
import type { CompareFile, Forge, RestComment } from "../github/forge";
import type { FetchedPr } from "../github/graphql";
import type { PrFileList, PrInfo } from "../github/pr-files";
import * as attachments from "./attachments";
import type { GiteaClient } from "./client";
import * as factoryOps from "./forge-factory";
import { ensureLabelIds, labelIds } from "./labels";
import {
  type GiteaChangedFile,
  type GiteaCombinedStatus,
  type GiteaComment,
  type GiteaIssue,
  type GiteaPrCommit,
  type GiteaPull,
  type GiteaReview,
  isDraft,
  loginOf,
  mergeableState,
  toGqlPullRequest,
  toPrFiles,
  toRestComment,
  toRestIssue,
} from "./mapping";
import { revertMerge } from "./revert";

/** How many open pages the first import reads (50 issues and PRs each). */
const BASELINE_OPEN_PAGES = 10;
/** How long a collaborator's permission is remembered. */
const PERMISSION_TTL_MS = 5 * 60_000;

const path = (repo: GitHubRepo, rest = "") =>
  `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}${rest}`;

/**
 * A Gitea (or Forgejo) server behind the forge seam (§9 Forges), with the user's Gitea CLI login.
 * Answers are mapped to the GitHub shapes (`mapping.ts`). Trust fails closed: an author's write
 * access comes from the repository's collaborator permission, and any error or unknown answer
 * means no access. No evidence branch: evidence files are attachments of the evidence comment.
 */
export class GiteaForge implements Forge {
  readonly evidence = false;

  attachToComment(repo: GitHubRepo, commentId: number, file: { name: string; bytes: Buffer }) {
    return attachments.attachToComment(this.client, repo, commentId, file);
  }

  editComment(repo: GitHubRepo, commentId: number, body: string) {
    return attachments.editComment(this.client, repo, commentId, body);
  }
  private readonly permissions = new Map<string, { value: GithubAuthorAssociation; at: number }>();

  constructor(
    readonly client: GiteaClient,
    private readonly now: () => number = Date.now,
  ) {}

  async connection(): Promise<GithubConnection> {
    try {
      const user = await this.client.request<{ login?: string; username?: string }>("/user");
      const login = loginOf(user);
      const source = (await this.client.cli()) ?? "gt";
      return { connected: true, source, login, message: null };
    } catch (error) {
      const message = error instanceof ServiceError ? error.message : errorMessage(error);
      return { connected: false, source: null, login: null, message };
    }
  }

  /**
   * The login of the account the token belongs to, read with each PR read (`FetchedPr.viewer`),
   * never remembered: a new CLI login to another account can't leave the old one trusted.
   * Null when Gitea doesn't say.
   */
  async viewer(): Promise<string | null> {
    return (await this.connection()).login;
  }

  // ------------------------------------------------------------ issues

  async getIssue(repo: GitHubRepo, number: number): Promise<RestIssue> {
    return toRestIssue(await this.client.request<GiteaIssue>(path(repo, `/issues/${number}`)));
  }

  async listComments(
    repo: GitHubRepo,
    number: number,
    opts: { since?: string; all?: boolean } = {},
  ): Promise<RestComment[]> {
    const comments = await this.client.request<GiteaComment[] | null>(
      path(repo, `/issues/${number}/comments`),
      { query: { since: opts.since } },
    );
    return (comments ?? []).map(toRestComment);
  }

  async createIssue(
    repo: GitHubRepo,
    req: { title: string; body?: string; labels?: string[] },
  ): Promise<RestIssue> {
    const labels = req.labels?.length ? await ensureLabelIds(this.client, repo, req.labels) : [];
    const raw = await this.client.request<GiteaIssue>(path(repo, "/issues"), {
      method: "POST",
      body: { title: req.title, body: req.body ?? "", labels },
    });
    return toRestIssue(raw);
  }

  async comment(repo: GitHubRepo, number: number, body: string) {
    const raw = await this.client.request<GiteaComment>(path(repo, `/issues/${number}/comments`), {
      method: "POST",
      body: { body },
    });
    return { id: raw.id, url: raw.html_url };
  }

  async addLabels(repo: GitHubRepo, number: number, labels: string[]): Promise<void> {
    // GitHub creates a label it doesn't know yet; so does this, for the same triage flow.
    const ids = await ensureLabelIds(this.client, repo, labels);
    await this.client.request(path(repo, `/issues/${number}/labels`), {
      method: "POST",
      body: { labels: ids },
    });
  }

  async removeLabel(repo: GitHubRepo, number: number, name: string): Promise<void> {
    const id = (await labelIds(this.client, repo)).get(name.toLowerCase());
    if (id === undefined) return;
    try {
      await this.client.request(path(repo, `/issues/${number}/labels/${id}`), { method: "DELETE" });
    } catch (error) {
      // Removing a label the issue doesn't have is not an error for us.
      if (!(error instanceof ServiceError && error.code === "github_not_found")) throw error;
    }
  }

  async closeIssue(repo: GitHubRepo, number: number): Promise<void> {
    // Gitea keeps no reason for closing.
    await this.client.request(path(repo, `/issues/${number}`), {
      method: "PATCH",
      body: { state: "closed" },
    });
  }

  async baselineIssues(repo: GitHubRepo, closedSince: string): Promise<RestIssue[]> {
    const open = await this.client.paginate<GiteaIssue>(
      path(repo, "/issues"),
      { state: "open" },
      BASELINE_OPEN_PAGES,
    );
    const closed = await this.client.paginate<GiteaIssue>(
      path(repo, "/issues"),
      { state: "closed", since: closedSince },
      2,
    );
    return [...open, ...closed].map(toRestIssue);
  }

  async changedIssues(
    repo: GitHubRepo,
    since: string | null,
    _etag?: string,
    page = 1,
  ): Promise<ConditionalResult<RestIssue[]>> {
    // The first page lists everything (Gitea pages by 50 at most), so later pages are empty.
    if (page > 1) return { status: 200, data: [], etag: null };
    // No conditional reads: every poll lists what changed since the cursor, oldest first.
    const listed = await this.client.paginate<GiteaIssue>(path(repo, "/issues"), {
      state: "all",
      since: since ?? undefined,
    });
    const data = listed.map(toRestIssue).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
    return { status: 200, data, etag: null };
  }

  issueUrl(repo: GitHubRepo, number: number): string {
    return `${this.client.serverUrl}/${repo.owner}/${repo.repo}/issues/${number}`;
  }

  // ------------------------------------------------------------ pull requests

  /** One REST read per PR; nodes always carry size and merge state (`factoryDetails`). */
  async pullRequests(repo: GitHubRepo, numbers: number[]): Promise<FetchedPr[]> {
    const viewer = await this.viewer().catch(() => null);
    const out: FetchedPr[] = [];
    for (const number of [...new Set(numbers)]) {
      let pull: GiteaPull;
      try {
        pull = await this.client.request<GiteaPull>(path(repo, `/pulls/${number}`));
      } catch (error) {
        if (error instanceof ServiceError && error.code === "github_not_found") continue;
        throw error;
      }
      const [reviews, commits, status] = await Promise.all([
        this.client.paginate<GiteaReview>(path(repo, `/pulls/${number}/reviews`), {}, 4),
        this.client.paginate<GiteaPrCommit>(path(repo, `/pulls/${number}/commits`), {}, 4),
        pull.head.sha ? this.status(repo, pull.head.sha) : Promise.resolve(null),
      ]);
      const reviewers = new Set(reviews.map((r) => loginOf(r.user)).filter((l) => l !== null));
      const associations = new Map<string, GithubAuthorAssociation>();
      for (const login of reviewers) associations.set(login, await this.association(repo, login));
      const node = toGqlPullRequest({
        pull,
        reviews,
        commits,
        status,
        association: (login) => (login ? (associations.get(login) ?? "none") : "none"),
      });
      out.push({ node, viewer });
    }
    return out;
  }

  async openPrFor(repo: GitHubRepo, branch: string) {
    const open = await this.client.paginate<GiteaPull>(path(repo, "/pulls"), { state: "open" }, 10);
    const own = `${repo.owner}/${repo.repo}`.toLowerCase();
    const pr = open.find(
      (p) =>
        p.head.ref === branch &&
        (!p.head.repo?.full_name || p.head.repo.full_name.toLowerCase() === own),
    );
    return pr ? { number: pr.number, url: pr.html_url, title: pr.title } : null;
  }

  async createPr(
    repo: GitHubRepo,
    req: { title: string; body: string; head: string; base: string; draft?: boolean },
  ) {
    // Gitea marks drafts by a `WIP:` title prefix.
    const title = req.draft && !isDraft({ title: req.title }) ? `WIP: ${req.title}` : req.title;
    const pull = await this.client.request<GiteaPull>(path(repo, "/pulls"), {
      method: "POST",
      body: { title, body: req.body, head: req.head, base: req.base },
    });
    return { number: pull.number, url: pull.html_url, title: pull.title };
  }

  async updatePr(
    repo: GitHubRepo,
    number: number,
    patch: { title?: string; body?: string; state?: "closed" },
  ): Promise<void> {
    await this.client.request(path(repo, `/pulls/${number}`), { method: "PATCH", body: patch });
  }

  async mergePr(
    repo: GitHubRepo,
    number: number,
    req: {
      method: "merge" | "squash" | "rebase";
      sha?: string;
      commitTitle?: string;
      commitMessage?: string;
    },
  ): Promise<{ merged: boolean; sha: string | null }> {
    await this.client.request(path(repo, `/pulls/${number}/merge`), {
      method: "POST",
      // Older servers read the Go field names, newer ones snake case: send both.
      body: {
        Do: req.method,
        ...(req.sha ? { head_commit_id: req.sha } : {}),
        ...(req.commitTitle
          ? { MergeTitleField: req.commitTitle, merge_title_field: req.commitTitle }
          : {}),
        ...(req.commitMessage
          ? { MergeMessageField: req.commitMessage, merge_message_field: req.commitMessage }
          : {}),
      },
    });
    const pull = await this.client.request<GiteaPull>(path(repo, `/pulls/${number}`));
    return { merged: pull.merged === true, sha: pull.merge_commit_sha ?? null };
  }

  async prInfo(repo: GitHubRepo, number: number): Promise<PrInfo> {
    const pull = await this.client.request<GiteaPull>(path(repo, `/pulls/${number}`));
    return {
      body: pull.body ?? "",
      additions: pull.additions ?? 0,
      deletions: pull.deletions ?? 0,
      changedFiles: pull.changed_files ?? 0,
      headSha: pull.head.sha ?? "",
      baseBranch: pull.base.ref,
      mergeableState: mergeableState(pull),
    };
  }

  async prFiles(repo: GitHubRepo, number: number): Promise<PrFileList> {
    const [files, diff] = await Promise.all([
      this.client.paginate<GiteaChangedFile>(path(repo, `/pulls/${number}/files`), {}, 60),
      this.client
        .request<string>(path(repo, `/pulls/${number}.diff`), { text: true })
        .catch(() => null),
    ]);
    return toPrFiles(files, diff);
  }

  // ------------------------------------------------------------ trust (fails closed)

  /**
   * An account's relation to the repository from its collaborator permission: the repository's
   * owner, `collaborator` for write or admin access, else `none`. Errors and unknown answers are
   * `none`, and are not remembered, so trust comes back when the server does.
   */
  async association(repo: GitHubRepo, login: string): Promise<GithubAuthorAssociation> {
    if (login.toLowerCase() === repo.owner.toLowerCase()) return "owner";
    const key = `${repo.owner}/${repo.repo}:${login}`.toLowerCase();
    const known = this.permissions.get(key);
    if (known && this.now() - known.at < PERMISSION_TTL_MS) return known.value;
    try {
      const res = await this.client.request<{ permission?: string | null }>(
        path(repo, `/collaborators/${encodeURIComponent(login)}/permission`),
      );
      const permission = (res?.permission ?? "").toLowerCase();
      const value: GithubAuthorAssociation = ["owner", "admin", "write"].includes(permission)
        ? "collaborator"
        : "none";
      this.permissions.set(key, { value, at: this.now() });
      return value;
    } catch {
      return "none";
    }
  }

  async issueAuthor(repo: GitHubRepo, number: number): Promise<IssueAuthor> {
    const issue = await this.client.request<GiteaIssue>(path(repo, `/issues/${number}`));
    const login = loginOf(issue.user);
    return { login, association: login ? await this.association(repo, login) : "none" };
  }

  async commenters(repo: GitHubRepo, number: number, pr: boolean): Promise<Commenter[]> {
    const comments = await this.listComments(repo, number, { all: true });
    const reviews = pr
      ? await this.client.paginate<GiteaReview>(path(repo, `/pulls/${number}/reviews`))
      : [];
    const logins = [
      ...comments.map((c) => c.user?.login ?? null),
      ...reviews.filter((r) => r.state !== "REQUEST_REVIEW").map((r) => loginOf(r.user)),
    ];
    const out: Commenter[] = [];
    for (const login of logins) {
      out.push({ login, association: login ? await this.association(repo, login) : "none" });
    }
    return out;
  }

  // ------------------------------------------------------------ the factory's merge queue

  status(repo: GitHubRepo, sha: string): Promise<GiteaCombinedStatus | null> {
    return this.client.request<GiteaCombinedStatus | null>(
      path(repo, `/commits/${encodeURIComponent(sha)}/status`),
    );
  }

  commitChecks(repo: GitHubRepo, sha: string) {
    return factoryOps.commitChecks(this, repo, sha);
  }

  branchHead(repo: GitHubRepo, branch: string) {
    return factoryOps.branchHead(this.client, repo, branch);
  }

  mainShaAt(repo: GitHubRepo, at: string) {
    return factoryOps.mainShaAt(this.client, repo, at);
  }

  async behindBy(repo: GitHubRepo, headSha: string): Promise<number> {
    return (await factoryOps.mainSince(this.client, repo, headSha)).behind;
  }

  mainSince(repo: GitHubRepo, headSha: string) {
    return factoryOps.mainSince(this.client, repo, headSha);
  }

  compareFiles(repo: GitHubRepo, base: string, headSha: string): Promise<CompareFile[]> {
    return factoryOps.compareFiles(this.client, repo, base, headSha);
  }

  updateBranch(repo: GitHubRepo, number: number, expectedHeadSha: string) {
    return factoryOps.updateBranch(this.client, repo, number, expectedHeadSha);
  }

  readonly workflowDirs = factoryOps.GITEA_WORKFLOW_DIRS.map((dir) => `${dir}/`);

  ciPolicy(repo: GitHubRepo, branch: string) {
    return factoryOps.ciPolicy(this.client, repo, branch);
  }

  /** One commit through the contents API, checked against the parent's tree (`revert.ts`). */
  revertMerge(repo: GitHubRepo, merge: { sha: string; prNumber: number; title: string }) {
    return revertMerge(this, repo, merge);
  }

  revertMatches(repo: GitHubRepo, revert: { headSha: string; mergeSha: string }) {
    return factoryOps.revertMatches(this.client, repo, revert);
  }

  shareVision(repo: GitHubRepo, file: string, contents: string) {
    return factoryOps.shareVision(this, repo, file, contents);
  }
}
