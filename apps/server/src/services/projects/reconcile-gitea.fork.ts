import type {
  GitHubRepo,
  Project,
  ProjectDetection,
  ProjectRefreshOutcome,
} from "@codeden/contracts";
import { type Reconciled, type ReconcileFacts, sameGithubRepo } from "./reconcile";

// Fork (Gitea and Forgejo forge): re-detection of Gitea projects, called from upstream's
// reconcile.ts with one line each.

const label = (r: Pick<GitHubRepo, "owner" | "repo">) => `${r.owner}/${r.repo}`;

/**
 * For a local project whose `origin` is on another host: another host isn't a missing GitHub
 * remote, so say where to pick it. Null without an `origin`.
 */
export function giteaRemoteHint(detected: ProjectDetection): string | null {
  if (!detected.remoteUrl) return null;
  return `origin is ${detected.remoteUrl}, not on GitHub. For a Gitea or Forgejo server, pick it in Settings → Repository host`;
}

/**
 * A Gitea project (§9 Forges): only the user picks the forge and the server, so detection never
 * changes either. The repository follows `origin` on the same server (as on GitHub); `origin`
 * anywhere else (another server, GitHub, none) leaves the coordinates and sets a warning. A Gitea
 * suggestion never turns a local project into a Gitea one: the user picks it in the settings.
 */
export function reconcileGitea(
  project: Extract<Project, { kind: "github" }>,
  detected: ProjectDetection,
  facts: ReconcileFacts,
): Reconciled {
  const { remoteWarning, ...current } = project;
  const server = project.github.serverUrl;
  const found = detected.gitea;
  const remoteUrl = detected.isGitRepo ? detected.remoteUrl : null;
  const keep = (outcome: ProjectRefreshOutcome, message: string): Reconciled => ({
    project,
    changed: false,
    outcome,
    message,
  });
  const update = (next: Project, outcome: ProjectRefreshOutcome, message: string): Reconciled => ({
    project: { ...next, updatedAt: facts.now },
    changed: true,
    outcome,
    message,
  });
  if (remoteUrl && remoteUrl === project.github.remoteUrl) {
    if (remoteWarning) {
      return update(current, "github_connected", `Connected to ${label(project.github)} again`);
    }
    return keep("unchanged", `Connected to ${label(project.github)} on ${server}`);
  }
  if (remoteUrl && found && found.serverUrl === server) {
    const github = { ...project.github, owner: found.owner, repo: found.repo, remoteUrl };
    return update(
      { ...current, github },
      "github_changed",
      sameGithubRepo(project.github, found)
        ? `Updated the remote of ${label(found)} to ${remoteUrl}`
        : `Now connected to ${label(found)} (was ${label(project.github)})`,
    );
  }
  const message = remoteUrl
    ? `origin now points to ${remoteUrl}, not ${server}; Gitea features still use ${label(project.github)}`
    : `This folder has no origin on ${server} any more; Gitea features still use ${label(project.github)}`;
  if (remoteWarning && remoteWarning.remoteUrl === remoteUrl) {
    return keep("github_remote_missing", message);
  }
  return update(
    {
      ...project,
      remoteWarning: { code: "github_remote_missing", remoteUrl, detectedAt: facts.now },
    },
    "github_remote_missing",
    message,
  );
}
