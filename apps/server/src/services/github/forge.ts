import {
  type ChecksState,
  forgeOf,
  type GitHubPrRef,
  type GitHubRepo,
  type GithubConnection,
} from "@codeden/contracts";
import { conflict } from "../errors";
import type { CiPolicy } from "../factory/ci-policy";
import type { Commenter, IssueAuthor, MainSince } from "../factory/github-port";
import type { ConditionalResult, GithubClient } from "./client";
import type { RestIssue } from "./diff";
import { GithubForge } from "./forge-github";
import type { FetchedPr } from "./graphql";
import type { PrFileList, PrInfo } from "./pr-files";

/**
 * The forge seam (§9 Forges): everything CodeDen asks of the host behind a `github` project, in
 * the shapes the GitHub code already uses (REST issues and comments, GraphQL pull request nodes,
 * the factory's PR reads). `GithubForge` is GitHub over Octokit; `GiteaForge` maps Gitea's REST
 * API (and the user's `tea` login) to the same shapes. The projections, events, routes and
 * tools above it don't know which one they talk to.
 */

/** A comment on an issue or pull request conversation, as GitHub's REST API lists it. */
export interface RestComment {
  id: number;
  user: { login: string } | null;
  body?: string | null;
  created_at: string;
  html_url: string;
}

/** A file of a three-dot compare, as the review fingerprint reads it (`diffKeyAt`). */
export interface CompareFile {
  filename: string;
  previous_filename?: string;
  status: string;
  patch?: string;
  sha?: string | null;
}

export interface Forge {
  /** Whether `attach_evidence` can commit files to the evidence branch on this host. */
  readonly evidence: boolean;
  /**
   * Upload a file as an attachment of comment `commentId` (hosts without an evidence branch:
   * Gitea). Its URL, or why the host refused it (attachments off, type not allowed, too large).
   */
  attachToComment?(
    repo: GitHubRepo,
    commentId: number,
    file: { name: string; bytes: Buffer },
  ): Promise<{ url: string } | { refused: string }>;
  /** Replace a comment's body (to embed the attachments uploaded to it). */
  editComment?(repo: GitHubRepo, commentId: number, body: string): Promise<void>;
  /** Whether the host can be reached with the user's login, and as whom. */
  connection(): Promise<GithubConnection>;

  // ------------------------------------------------------------ issues
  getIssue(repo: GitHubRepo, number: number): Promise<RestIssue>;
  /** Conversation comments, oldest first: the first page, or `all` of them; `since` filters. */
  listComments(
    repo: GitHubRepo,
    number: number,
    opts?: { since?: string; all?: boolean },
  ): Promise<RestComment[]>;
  createIssue(
    repo: GitHubRepo,
    req: { title: string; body?: string; labels?: string[] },
  ): Promise<RestIssue>;
  /** Comment on an issue or a pull request's conversation; `body` is posted as given. */
  comment(repo: GitHubRepo, number: number, body: string): Promise<{ id: number; url: string }>;
  addLabels(repo: GitHubRepo, number: number, labels: string[]): Promise<void>;
  /** Remove a label; one the issue doesn't have is no error. */
  removeLabel(repo: GitHubRepo, number: number, name: string): Promise<void>;
  closeIssue(repo: GitHubRepo, number: number, reason: "completed" | "not_planned"): Promise<void>;
  /** The first import: open issues and PRs, plus those closed since `closedSince`. */
  baselineIssues(repo: GitHubRepo, closedSince: string): Promise<RestIssue[]>;
  /**
   * One page (1-based, 100 per page where the host allows) of the issues and PRs updated since
   * `since` (all when null), oldest first. `etag` makes it a conditional read where the host
   * supports one (`304`: nothing changed).
   */
  changedIssues(
    repo: GitHubRepo,
    since: string | null,
    etag: string | undefined,
    page: number,
  ): Promise<ConditionalResult<RestIssue[]>>;
  /** The issue's web URL. */
  issueUrl(repo: GitHubRepo, number: number): string;

  // ------------------------------------------------------------ pull requests
  /**
   * PRs by number, as GraphQL pull request nodes; missing numbers are left out. With
   * `factoryDetails`, nodes also carry their size and merge state where the host gives them.
   */
  pullRequests(repo: GitHubRepo, numbers: number[], factoryDetails?: boolean): Promise<FetchedPr[]>;
  /** The open PR whose head is `branch` in the repository itself, if any. */
  openPrFor(
    repo: GitHubRepo,
    branch: string,
  ): Promise<{ number: number; url: string; title: string } | null>;
  createPr(
    repo: GitHubRepo,
    req: { title: string; body: string; head: string; base: string; draft?: boolean },
  ): Promise<{ number: number; url: string; title: string }>;
  updatePr(
    repo: GitHubRepo,
    number: number,
    patch: { title?: string; body?: string; state?: "closed" },
  ): Promise<void>;
  mergePr(
    repo: GitHubRepo,
    number: number,
    req: {
      method: "merge" | "squash" | "rebase";
      sha?: string;
      commitTitle?: string;
      commitMessage?: string;
    },
  ): Promise<{ merged: boolean; sha: string | null }>;
  prInfo(repo: GitHubRepo, number: number): Promise<PrInfo>;
  /** Every changed file with its patch. */
  prFiles(repo: GitHubRepo, number: number): Promise<PrFileList>;

  // ------------------------------------------------------------ trust (fails closed)
  /** Who opened an issue and their relation to the repository. */
  issueAuthor(repo: GitHubRepo, number: number): Promise<IssueAuthor>;
  /** One entry per conversation comment and, with `pr`, per review and review comment. */
  commenters(repo: GitHubRepo, number: number, pr: boolean): Promise<Commenter[]>;

  // ------------------------------------------------------------ the factory's merge queue
  /** CI on a commit: combined state and the names of the checks that failed. */
  commitChecks(repo: GitHubRepo, sha: string): Promise<{ state: ChecksState; failed: string[] }>;
  branchHead(repo: GitHubRepo, branch: string): Promise<string>;
  /** The default branch's newest commit at `at`; null when it had none by then. */
  mainShaAt(repo: GitHubRepo, at: string): Promise<string | null>;
  /** Commits the default branch has that `headSha` doesn't. */
  behindBy(repo: GitHubRepo, headSha: string): Promise<number>;
  mainSince(repo: GitHubRepo, headSha: string): Promise<MainSince>;
  /**
   * The files of `base...headSha` with their patches (and blob shas where the host gives them).
   * Throws `ServiceError` `github_not_found` / `github_validation` when the host doesn't know
   * the commit.
   */
  compareFiles(repo: GitHubRepo, base: string, headSha: string): Promise<CompareFile[]>;
  /** Merge the default branch into the PR's branch; refused when the head moved. */
  updateBranch(repo: GitHubRepo, number: number, expectedHeadSha: string): Promise<void>;
  /** Folders whose workflow files the host's CI runs (a PR changing one may bring CI). */
  readonly workflowDirs: readonly string[];
  /**
   * Whether CI must run on PRs into `branch`: "required" by its protection, else the sources of
   * the workflows that could run, "absent" when none can, "unknown" when it can't tell.
   */
  ciPolicy(repo: GitHubRepo, branch: string): Promise<CiPolicy>;
  /** Of `shas`, the commits confirmed to have no checks at all; hosts without the query omit it. */
  emptyRollups?(repo: GitHubRepo, shas: string[]): Promise<Set<string>>;
  /** Open the revert of a squash merge still at the head of the default branch, else null. */
  revertMerge(
    repo: GitHubRepo,
    merge: { sha: string; prNumber: number; title: string },
  ): Promise<GitHubPrRef | null>;
  /** Whether `headSha` is exactly the revert of squash merge `mergeSha` (tree comparison). */
  revertMatches(repo: GitHubRepo, revert: { headSha: string; mergeSha: string }): Promise<boolean>;
  /** Commit the vision file to `codeden/vision` and open or update its PR; null when unchanged. */
  shareVision(repo: GitHubRepo, path: string, contents: string): Promise<GitHubPrRef | null>;
}

/** Where `forgeFor` finds each host: GitHub's client, and Gitea forges per server. */
export interface ForgeSource {
  client: GithubClient;
  /** Gitea forges; absent where only GitHub is wired (tests that fake GitHub alone). */
  gitea?: { forge(serverUrl: string): Forge };
}

/** One GitHub forge per client, so its remembered login lives as long as the client. */
const githubForges = new WeakMap<GithubClient, Forge>();

/**
 * The forge of a repository: GitHub over `source.client`, or the Gitea server the user chose.
 * A Gitea repository without its server (or without Gitea wired) is refused, never sent to
 * GitHub.
 */
export function forgeFor(
  source: ForgeSource,
  repo: Pick<GitHubRepo, "forge" | "serverUrl">,
): Forge {
  if (forgeOf(repo) === "gitea") {
    if (!repo.serverUrl || !source.gitea) {
      throw conflict(
        "This Gitea project has no server; pick Gitea again in its settings",
        "no_forge",
      );
    }
    return source.gitea.forge(repo.serverUrl);
  }
  let forge = githubForges.get(source.client);
  if (!forge) {
    forge = new GithubForge(source.client);
    githubForges.set(source.client, forge);
  }
  return forge;
}
