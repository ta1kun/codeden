import { z } from "zod";
import { ProjectDetection } from "./api";
import { Project } from "./entities/project";

// Fork (Gitea and Forgejo forge, docs/fork/gitea.md): the Gitea endpoints' own schemas, kept out
// of upstream's api.ts and projects-api.ts. Fields on upstream objects (`GitHubRepo.forge`,
// `CreateProjectRequest.forge`, `ProjectDetection.gitea`) stay where those objects are.

/**
 * `GET /api/gitea/servers`: the Gitea servers the user's Gitea CLI (`gt`, else `tea`) is logged
 * in to, for the Add a project dialog. Names and accounts only, never tokens. Empty (and `cli`
 * null) when no Gitea CLI is installed.
 */
export const GiteaServersResponse = z.object({
  cli: z.enum(["gt", "tea"]).nullable(),
  servers: z.array(z.object({ url: z.url(), user: z.string().nullable() })),
});
export type GiteaServersResponse = z.infer<typeof GiteaServersResponse>;

/** `POST /api/projects/detect`: what a folder holds, before it is added (`ProjectDetection`). */
export const DetectFolderRequest = z.object({ path: z.string().min(1) });
export type DetectFolderRequest = z.infer<typeof DetectFolderRequest>;

/** The repository host a user can pick for a project: GitHub, Gitea / Forgejo, or none. */
export const ProjectForgeChoice = z.enum(["github", "gitea", "none"]);
export type ProjectForgeChoice = z.infer<typeof ProjectForgeChoice>;

/**
 * `PUT /api/projects/:id/forge` (§9 Forges): the user picks the project's repository host in its
 * settings. Only the UI calls it; no MCP tool can. The request names no server: the coordinates
 * come from the folder's `origin` and, for Gitea, the URL of the user's matching `tea` login.
 * Refused while the project is in a factory mode (`409 factory_mode`), for `github` without a
 * GitHub `origin` (`409 github_remote_missing`), for `gitea` without a `tea` login for the
 * `origin`'s server (`409 gitea_remote_missing`), and for `none` while `origin` is on GitHub
 * (`409 github_remote_present`, the next check would connect it again).
 */
export const SetProjectForgeRequest = z.object({ forge: ProjectForgeChoice });
export type SetProjectForgeRequest = z.infer<typeof SetProjectForgeRequest>;

/** `PUT /api/projects/:id/forge` response: the project and what its folder showed. */
export const SetProjectForgeResponse = z.object({
  project: Project,
  detected: ProjectDetection.nullable(),
});
export type SetProjectForgeResponse = z.infer<typeof SetProjectForgeResponse>;

/**
 * `GET /api/projects/:id/forge`: the host the project uses now and what its folder suggests
 * (`suggested`: GitHub for a github.com `origin`, Gitea for an `origin` on a server the user is
 * logged in to with `tea`, else none), so the settings can preselect it.
 */
export const ProjectForgeResponse = z.object({
  current: ProjectForgeChoice,
  suggested: ProjectForgeChoice,
  detected: ProjectDetection.nullable(),
});
export type ProjectForgeResponse = z.infer<typeof ProjectForgeResponse>;
