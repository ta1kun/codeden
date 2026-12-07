import {
  forgeOf,
  isFactoryMode,
  type Project,
  type ProjectDetection,
  type ProjectForgeChoice,
} from "@codeden/contracts";
import { conflict } from "../errors";

/**
 * The repository host the user picks for a project (§9 Forges): GitHub, Gitea / Forgejo, or
 * none. Only `PUT /api/projects/:id/forge` (the project's settings) applies it; no MCP tool can,
 * and detection only suggests. Pure, so the rules are unit-tested.
 */

/** The host a project uses now. */
export function currentForge(project: Project): ProjectForgeChoice {
  return project.kind === "github" ? forgeOf(project.github) : "none";
}

/** What the folder suggests: GitHub for a github.com origin, Gitea for a `tea` server's. */
export function suggestedForge(detected: ProjectDetection | null): ProjectForgeChoice {
  if (detected?.github) return "github";
  if (detected?.gitea) return "gitea";
  return "none";
}

/**
 * The project with `choice` applied, given what its folder shows now. The coordinates come from
 * `origin` and, for Gitea, the server of the user's matching `tea` login: never from the
 * request. Refused in a factory mode, and when the folder doesn't back the choice. Switching
 * hosts leaves Docker sandboxes (GitHub-only) and starts the issue and PR sync afresh.
 */
export function applyForgeChoice(
  project: Project,
  choice: ProjectForgeChoice,
  detected: ProjectDetection | null,
  now: string,
): Project {
  if (choice === currentForge(project)) {
    if (choice !== "gitea" || project.kind !== "github") return project;
    // Picking Gitea again takes the current login's server (a re-added login, a new URL).
    if (!detected?.gitea || detected.gitea.serverUrl === project.github.serverUrl) return project;
  }
  if (isFactoryMode(project.autonomyMode)) {
    throw conflict(
      "Switch the autonomy mode to assisted or manual before changing the repository host",
      "factory_mode",
    );
  }
  const { remoteWarning: _warning, ...rest } = project;
  const base = { ...rest, updatedAt: now };
  if (choice === "github") {
    if (!detected?.github) {
      throw conflict(
        "origin isn't on GitHub, so this project can't use GitHub",
        "github_remote_missing",
      );
    }
    const github = detected.github;
    return {
      ...base,
      kind: "github",
      github,
      defaultBranch: project.defaultBranch ?? github.defaultBranch,
    };
  }
  if (choice === "gitea") {
    if (!detected?.gitea) {
      throw conflict(
        "origin isn't on a Gitea server you're logged in to with tea. Run `tea login add` for that server first",
        "gitea_remote_missing",
      );
    }
    const github = { ...detected.gitea, forge: "gitea" as const };
    return {
      ...base,
      kind: "github",
      github,
      defaultBranch: project.defaultBranch ?? github.defaultBranch,
      // Sandboxes made for the old host cloned from it: the user picks Docker again for this one.
      execution: { backend: "local" },
    };
  }
  if (detected?.github) {
    throw conflict(
      `origin still points to ${detected.github.owner}/${detected.github.repo} on GitHub; change or remove it first`,
      "github_remote_present",
    );
  }
  const { github: _github, ...local } = base as typeof base & { github?: unknown };
  return { ...local, kind: "local", execution: { backend: "local" } } as Project;
}
