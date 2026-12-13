import type { GitHubRepo, GithubConnection } from "@codeden/contracts";
import { errorMessage, ServiceError } from "../errors";
import { branchPolicy } from "../factory/ci-policy";
import { commenters } from "../factory/github-port-comments";
import * as prOps from "../factory/github-port-prs";
import * as revertOps from "../factory/github-port-revert";
import { emptyRollups } from "../factory/github-port-watch";
import type { ConditionalResult, GithubClient } from "./client";
import type { RestIssue } from "./diff";
import type { CompareFile, Forge, RestComment } from "./forge";
import * as factoryOps from "./forge-github-factory";
import { type FetchedPr, fetchPullRequests } from "./graphql";
import { type PrFileList, type PrInfo, readPrFiles, readPrInfo } from "./pr-files";

/** How many open pages the first import reads (100 issues and PRs each). */
const BASELINE_OPEN_PAGES = 5;

/** GitHub behind the forge seam: Octokit and GraphQL through `GithubClient`. */
export class GithubForge implements Forge {
  readonly evidence = true;
  private login: { value: string; token: string } | null = null;

  constructor(private readonly client: GithubClient) {}

  async connection(): Promise<GithubConnection> {
    const auth = this.client.auth;
    const token = await auth.token();
    if (!token) {
      return {
        connected: false,
        source: null,
        login: null,
        message: auth.lastReason() ?? "GitHub is not connected",
      };
    }
    if (this.login?.token !== token.value) {
      try {
        const login = await this.client.run(
          async (o) => (await o.rest.users.getAuthenticated()).data.login,
        );
        this.login = { value: login, token: token.value };
      } catch (error) {
        const message = error instanceof ServiceError ? error.message : errorMessage(error);
        return { connected: false, source: token.source, login: null, message };
      }
    }
    return {
      connected: true,
      source: token.source,
      login: this.login?.value ?? null,
      message: null,
    };
  }

  // ------------------------------------------------------------ issues

  getIssue(repo: GitHubRepo, number: number): Promise<RestIssue> {
    return this.client.run(async (octokit) => {
      const res = await octokit.rest.issues.get({
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
      });
      return res.data as RestIssue;
    });
  }

  listComments(
    repo: GitHubRepo,
    number: number,
    opts: { since?: string; all?: boolean } = {},
  ): Promise<RestComment[]> {
    return this.client.run(async (o) => {
      const params = {
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
        per_page: 100,
        ...(opts.since ? { since: opts.since } : {}),
      };
      if (opts.all) return o.paginate(o.rest.issues.listComments, params);
      return (await o.rest.issues.listComments(params)).data;
    });
  }

  createIssue(
    repo: GitHubRepo,
    req: { title: string; body?: string; labels?: string[] },
  ): Promise<RestIssue> {
    return this.client.run(async (octokit) => {
      const res = await octokit.rest.issues.create({
        owner: repo.owner,
        repo: repo.repo,
        title: req.title,
        body: req.body,
        labels: req.labels,
      });
      return res.data as RestIssue;
    });
  }

  comment(repo: GitHubRepo, number: number, body: string): Promise<{ id: number; url: string }> {
    return this.client.run(async (octokit) => {
      const res = await octokit.rest.issues.createComment({
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
        body,
      });
      return { id: res.data.id, url: res.data.html_url };
    });
  }

  async addLabels(repo: GitHubRepo, number: number, labels: string[]): Promise<void> {
    await this.client.run((octokit) =>
      octokit.rest.issues.addLabels({
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
        labels,
      }),
    );
  }

  async removeLabel(repo: GitHubRepo, number: number, name: string): Promise<void> {
    await this.client.run(async (octokit) => {
      try {
        await octokit.rest.issues.removeLabel({
          owner: repo.owner,
          repo: repo.repo,
          issue_number: number,
          name,
        });
      } catch (error) {
        // Removing a label the issue doesn't have is not an error for us.
        if ((error as { status?: number }).status !== 404) throw error;
      }
    });
  }

  async closeIssue(
    repo: GitHubRepo,
    number: number,
    reason: "completed" | "not_planned",
  ): Promise<void> {
    await this.client.run((octokit) =>
      octokit.rest.issues.update({
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
        state: "closed",
        state_reason: reason,
      }),
    );
  }

  baselineIssues(repo: GitHubRepo, closedSince: string): Promise<RestIssue[]> {
    return this.client.run(async (octokit) => {
      const listed: RestIssue[] = [];
      for (let page = 1; page <= BASELINE_OPEN_PAGES; page++) {
        const res = await octokit.rest.issues.listForRepo({
          owner: repo.owner,
          repo: repo.repo,
          state: "open",
          per_page: 100,
          page,
        });
        listed.push(...(res.data as RestIssue[]));
        if (res.data.length < 100) break;
      }
      const closed = await octokit.rest.issues.listForRepo({
        owner: repo.owner,
        repo: repo.repo,
        state: "closed",
        sort: "updated",
        since: closedSince,
        per_page: 100,
      });
      listed.push(...(closed.data as RestIssue[]));
      return listed;
    });
  }

  changedIssues(
    repo: GitHubRepo,
    since: string | null,
    etag: string | undefined,
    page = 1,
  ): Promise<ConditionalResult<RestIssue[]>> {
    return this.client.conditionalGet<RestIssue[]>(
      "GET /repos/{owner}/{repo}/issues",
      {
        owner: repo.owner,
        repo: repo.repo,
        state: "all",
        sort: "updated",
        direction: "asc",
        per_page: 100,
        ...(since ? { since } : {}),
        ...(page > 1 ? { page } : {}),
      },
      etag,
    );
  }

  issueUrl(repo: GitHubRepo, number: number): string {
    return `https://github.com/${repo.owner}/${repo.repo}/issues/${number}`;
  }

  // ------------------------------------------------------------ pull requests

  pullRequests(
    repo: GitHubRepo,
    numbers: number[],
    factoryDetails?: boolean,
  ): Promise<FetchedPr[]> {
    return fetchPullRequests(this.client, repo.owner, repo.repo, numbers, factoryDetails);
  }

  openPrFor(repo: GitHubRepo, branch: string) {
    return this.client.run(async (octokit) => {
      const res = await octokit.rest.pulls.list({
        owner: repo.owner,
        repo: repo.repo,
        head: `${repo.owner}:${branch}`,
        state: "open",
        per_page: 1,
      });
      const pr = res.data[0];
      return pr ? { number: pr.number, url: pr.html_url, title: pr.title } : null;
    });
  }

  createPr(
    repo: GitHubRepo,
    req: { title: string; body: string; head: string; base: string; draft?: boolean },
  ) {
    return this.client.run(async (octokit) => {
      const { data } = await octokit.rest.pulls.create({
        owner: repo.owner,
        repo: repo.repo,
        title: req.title,
        body: req.body,
        head: req.head,
        base: req.base,
        draft: req.draft ?? false,
      });
      return { number: data.number, url: data.html_url, title: data.title };
    });
  }

  async updatePr(
    repo: GitHubRepo,
    number: number,
    patch: { title?: string; body?: string; state?: "closed" },
  ): Promise<void> {
    await this.client.run((octokit) =>
      octokit.rest.pulls.update({
        owner: repo.owner,
        repo: repo.repo,
        pull_number: number,
        ...patch,
      }),
    );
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
    const res = await this.client.run((octokit) =>
      octokit.rest.pulls.merge({
        owner: repo.owner,
        repo: repo.repo,
        pull_number: number,
        merge_method: req.method,
        ...(req.sha ? { sha: req.sha } : {}),
        ...(req.commitTitle ? { commit_title: req.commitTitle } : {}),
        ...(req.commitMessage ? { commit_message: req.commitMessage } : {}),
      }),
    );
    return { merged: res.data.merged, sha: res.data.sha ?? null };
  }

  prInfo(repo: GitHubRepo, number: number): Promise<PrInfo> {
    return readPrInfo(this.client, repo, number);
  }

  prFiles(repo: GitHubRepo, number: number): Promise<PrFileList> {
    return readPrFiles(this.client, repo, number);
  }

  // ------------------------------------------------------------ trust

  issueAuthor(repo: GitHubRepo, number: number) {
    return factoryOps.issueAuthor(this.client, repo, number);
  }

  commenters(repo: GitHubRepo, number: number, pr: boolean) {
    return commenters(this.client, repo, number, pr);
  }

  // ------------------------------------------------------------ the factory's merge queue

  commitChecks(repo: GitHubRepo, sha: string) {
    return factoryOps.commitChecks(this.client, repo, sha);
  }

  branchHead(repo: GitHubRepo, branch: string) {
    return factoryOps.branchHead(this.client, repo, branch);
  }

  mainShaAt(repo: GitHubRepo, at: string) {
    return prOps.mainShaAt(this.client, repo, at);
  }

  behindBy(repo: GitHubRepo, headSha: string) {
    return prOps.behindBy(this.client, repo, headSha);
  }

  mainSince(repo: GitHubRepo, headSha: string) {
    return prOps.mainSince(this.client, repo, headSha);
  }

  compareFiles(repo: GitHubRepo, base: string, headSha: string): Promise<CompareFile[]> {
    return prOps.compareFiles(this.client, repo, base, headSha);
  }

  updateBranch(repo: GitHubRepo, number: number, expectedHeadSha: string) {
    return prOps.updateBranch(this.client, repo, number, expectedHeadSha);
  }

  readonly workflowDirs = [".github/workflows/"];

  ciPolicy(repo: GitHubRepo, branch: string) {
    return branchPolicy(this.client, repo, branch);
  }

  emptyRollups(repo: GitHubRepo, shas: string[]) {
    return emptyRollups(this.client, repo, shas);
  }

  revertMerge(repo: GitHubRepo, merge: { sha: string; prNumber: number; title: string }) {
    return revertOps.revertMerge(this.client, repo, merge);
  }

  revertMatches(repo: GitHubRepo, revert: { headSha: string; mergeSha: string }) {
    return revertOps.revertMatches(this.client, repo, revert);
  }

  shareVision(repo: GitHubRepo, path: string, contents: string) {
    return factoryOps.shareVision(this.client, repo, path, contents);
  }
}
