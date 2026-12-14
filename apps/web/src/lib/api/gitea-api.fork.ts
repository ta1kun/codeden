import {
  GiteaServersResponse,
  ProjectDetection,
  type ProjectForgeChoice,
  ProjectForgeResponse,
  SetProjectForgeResponse,
} from "@codeden/contracts";
import type { Fetcher } from "./http";

/**
 * Fork (Gitea and Forgejo forge): the client calls for a project's repository host and Gitea.
 * `CodeDenClient` extends this, so upstream's interface keeps one `extends`; the real client
 * spreads `httpGiteaApi`, the mock spreads `mockGiteaApi` (`mock/gitea.fork.ts`).
 */
export interface GiteaClientApi {
  /** The repository host the project uses, and the one its folder suggests (§9 Forges). */
  projectForge(projectId: string): Promise<ProjectForgeResponse>;
  /** The Gitea servers the user's Gitea CLI is logged in to (Add a project). */
  giteaServers(): Promise<GiteaServersResponse>;
  /** What a folder holds before it is added: its remote and the host it suggests. */
  detectFolder(path: string): Promise<ProjectDetection>;
  /** The user picks the project's repository host: GitHub, Gitea / Forgejo or none. */
  setProjectForge(projectId: string, forge: ProjectForgeChoice): Promise<SetProjectForgeResponse>;
}

export function httpGiteaApi({ get, post, call }: Fetcher): GiteaClientApi {
  const enc = encodeURIComponent;
  return {
    projectForge: (id) => get(`/projects/${enc(id)}/forge`, (v) => ProjectForgeResponse.parse(v)),
    giteaServers: () => get("/gitea/servers", (v) => GiteaServersResponse.parse(v)),
    detectFolder: (path) => post("/projects/detect", { path }, (v) => ProjectDetection.parse(v)),
    setProjectForge: (id, forge) =>
      call("PUT", `/projects/${enc(id)}/forge`, { forge }, (v) => SetProjectForgeResponse.parse(v)),
  };
}
