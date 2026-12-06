import {
  type CreateGithubIssueRequest,
  type GitHubRepo,
  GithubIssue,
  type GithubIssueComment,
  type GithubIssueDetails,
  type GithubLabelRequest,
  type TriageIssueRequest,
  type TriageIssueResult,
} from "@codeden/contracts";
import type { EventStore } from "../../events/store";
import { diffIssue, type RestIssue, toGithubIssue } from "./diff";
import type { Forge } from "./forge";
import type { GithubStore } from "./store";

export interface IssueDeps {
  /** The project's forge (GitHub, or the Gitea server the user chose). */
  forge: Forge;
  store: GithubStore;
  events: EventStore;
}

/** Project a REST issue we just read or changed (appends `issue.*` when it differs). */
function project(deps: IssueDeps, projectId: string, raw: RestIssue): GithubIssue {
  const next = GithubIssue.parse(toGithubIssue(projectId, raw));
  const events = diffIssue(deps.store.issue(projectId, raw.number), next);
  if (events.length > 0) deps.events.append(events);
  return deps.store.issue(projectId, raw.number) ?? next;
}

/** An issue fresh from the forge with its latest comments. */
export async function getIssueDetails(
  deps: IssueDeps,
  projectId: string,
  repo: GitHubRepo,
  number: number,
): Promise<GithubIssueDetails> {
  const raw = await deps.forge.getIssue(repo, number);
  const issue = project(deps, projectId, raw);
  const comments = (await deps.forge.listComments(repo, number)).slice(-20);
  const recentComments: GithubIssueComment[] = comments.map((c) => ({
    id: c.id,
    author: c.user?.login ?? null,
    body: withoutMarker(c.body ?? ""),
    createdAt: c.created_at,
    url: c.html_url,
  }));
  return { ...issue, recentComments };
}

export async function createIssue(
  deps: IssueDeps,
  projectId: string,
  repo: GitHubRepo,
  req: CreateGithubIssueRequest,
): Promise<GithubIssue> {
  const raw = await deps.forge.createIssue(repo, {
    title: req.title,
    body: req.body,
    labels: req.labels,
  });
  return project(deps, projectId, raw);
}

/** Comment on an issue or a PR conversation (PRs are issues for comments). */
/**
 * Hidden marker on every comment CodeDen posts, so the sync can tell them apart from people's
 * comments (they are written with the user's own token) and never triggers on its own words.
 */
export const CODEDEN_COMMENT_MARKER = "<!-- codeden -->";
const MARKER_SUFFIX = `\n\n${CODEDEN_COMMENT_MARKER}`;

/** True when a comment body was posted by CodeDen. */
export function isCodedenComment(body: string): boolean {
  return body.includes(CODEDEN_COMMENT_MARKER) || body.includes("<!-- codeden:");
}

/** A comment body without CodeDen's hidden marker (for briefs and the UI). */
export function withoutMarker(body: string): string {
  return body.replace(MARKER_SUFFIX, "").replace(CODEDEN_COMMENT_MARKER, "");
}

export async function commentOnIssue(
  deps: Pick<IssueDeps, "forge">,
  repo: GitHubRepo,
  number: number,
  body: string,
): Promise<{ id: number; url: string }> {
  return deps.forge.comment(
    repo,
    number,
    isCodedenComment(body) ? body : `${body}${MARKER_SUFFIX}`,
  );
}

export async function labelIssue(
  deps: IssueDeps,
  projectId: string,
  repo: GitHubRepo,
  number: number,
  req: GithubLabelRequest,
): Promise<GithubIssue> {
  if (req.add.length > 0) await deps.forge.addLabels(repo, number, req.add);
  for (const name of req.remove) await deps.forge.removeLabel(repo, number, name);
  return project(deps, projectId, await deps.forge.getIssue(repo, number));
}

/** Apply a triage decision (§10): labels, comment, and optionally close. */
export async function triageIssue(
  deps: IssueDeps,
  projectId: string,
  repo: GitHubRepo,
  number: number,
  req: TriageIssueRequest,
): Promise<TriageIssueResult> {
  if (req.labels.length > 0 || req.removeLabels.length > 0) {
    await labelIssue(deps, projectId, repo, number, { add: req.labels, remove: req.removeLabels });
  }
  const comment = req.comment ? await commentOnIssue(deps, repo, number, req.comment) : null;
  if (req.close) {
    await deps.forge.closeIssue(
      repo,
      number,
      req.decision === "ready" ? "completed" : "not_planned",
    );
  }
  const issue = project(deps, projectId, await deps.forge.getIssue(repo, number));
  return {
    issue,
    decision: req.decision,
    commentUrl: comment?.url ?? null,
    closed: issue.state === "closed",
  };
}
