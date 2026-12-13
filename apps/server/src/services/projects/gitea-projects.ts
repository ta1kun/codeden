import { resolve } from "node:path";
import type {
  CreateProjectRequest,
  Project,
  ProjectDetection,
  ProjectForgeChoice,
  ProjectForgeResponse,
  SetProjectForgeResponse,
} from "@codeden/contracts";
import type { EventStore } from "../../events/store";
import { badRequest } from "../errors";
import { isDirectory } from "./detect";
import type { GiteaMatcher } from "./detect-gitea.fork";
import { applyForgeChoice, currentForge, suggestedForge } from "./forge-choice";
import type { ProjectService } from "./project-service";

// Fork (Gitea and Forgejo forge, docs/fork/gitea.md): what projects do for Gitea, kept out of
// upstream's project-service.ts, which calls these with one line each.

/** `ProjectServiceDeps` for Gitea, set by `giteaWiring` (`services/gitea/wiring.ts`). */
export interface GiteaProjectDeps {
  /** Finds an `origin` on one of the user's Gitea servers (Gitea CLI logins), for suggestions. */
  gitea?: GiteaMatcher;
  /** The installed Gitea CLI, for the commands in messages (`gt` when unknown). */
  giteaCli?: () => Promise<"gt" | "tea" | null>;
}

/**
 * The user's pick of Gitea in the Add a project dialog (`req.forge`): applied when `origin` is
 * on a server their Gitea CLI is logged in to, as Settings → Repository host would.
 */
export function withGiteaPick(
  req: CreateProjectRequest,
  project: Project,
  detected: ProjectDetection,
): Project {
  if (req.forge !== "gitea" || !detected.gitea || currentForge(project) === "gitea") {
    return project;
  }
  return applyForgeChoice(project, "gitea", detected, project.updatedAt);
}

/**
 * A failed clone's message (`detail`), plus how to let git clone from a Gitea server when it
 * failed for lack of credentials: CodeDen never changes git's configuration itself, so it names
 * the command for the installed CLI.
 */
export async function withGiteaCloneHint(
  deps: GiteaProjectDeps,
  url: string,
  stderr: string,
  detail: string,
): Promise<string> {
  const denied =
    /could not read (username|password)|authentication failed|terminal prompts disabled|permission denied \(publickey\)|403|401/i;
  if (!denied.test(stderr)) return detail;
  const server = (await deps.gitea?.(url).catch(() => null))?.serverUrl;
  if (!server) return detail;
  const cli = (await deps.giteaCli?.().catch(() => null)) ?? "gt";
  const command = cli === "tea" ? "tea login helper setup" : `gt auth setup-git --host ${server}`;
  const hint = `git has no credentials for ${server}. Run \`${command}\` (or clone over ssh with your key), then try again.`;
  return `${detail || "git clone failed"}\n${hint}`;
}

type Projects = Pick<ProjectService, "get" | "detect">;

/** What a folder holds, before it is added (the Add a project dialog). */
export function detectFolder(projects: Projects, path: string): Promise<ProjectDetection> {
  const folder = resolve(path);
  if (!isDirectory(folder)) throw badRequest(`Folder not found: ${folder}`, "folder_not_found");
  return projects.detect(folder);
}

/**
 * The user's pick of repository host from the project's settings (`applyForgeChoice`). Only
 * the UI route calls this; no MCP tool can.
 */
export async function setProjectForge(
  projects: Projects,
  store: EventStore,
  id: string,
  choice: ProjectForgeChoice,
): Promise<SetProjectForgeResponse> {
  const before = projects.get(id);
  const detected = isDirectory(before.path) ? await projects.detect(before.path) : null;
  // Re-read: another change may have landed while git and tea ran.
  const current = projects.get(id);
  const next = applyForgeChoice(current, choice, detected, new Date().toISOString());
  if (next !== current) {
    store.append([{ type: "project.updated", sessionId: null, payload: { project: next } }]);
  }
  return { project: next, detected };
}

/** The host a project uses and the one its folder suggests, for the settings' select. */
export async function projectForgeInfo(
  projects: Projects,
  id: string,
): Promise<ProjectForgeResponse> {
  const project = projects.get(id);
  const detected = isDirectory(project.path) ? await projects.detect(project.path) : null;
  return { current: currentForge(project), suggested: suggestedForge(detected), detected };
}
