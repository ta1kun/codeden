import type { Project } from "@codeden/contracts";
import type { GiteaClientApi } from "../gitea-api.fork";
import { ApiRequestError } from "../http";
import type { MockWorld } from "./world";

const later = <T>(value: T, ms: number): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

/** Fork: the mock's repository-host calls. The mock machine has no Gitea CLI login. */
export function mockGiteaApi(world: MockWorld): GiteaClientApi {
  const find = (id: string) => {
    const project = world.snapshot.projects.find((p) => p.id === id);
    if (!project) throw new ApiRequestError(404, "project_not_found", `No project ${id}`);
    return project;
  };

  return {
    async projectForge(id) {
      const project = find(id);
      const current = project.kind === "github" ? (project.github.forge ?? "github") : "none";
      return later({ current, suggested: current, detected: null }, 80);
    },

    // The mock machine has no Gitea CLI login, so the dialog looks as it does without one.
    async giteaServers() {
      return later({ cli: null, servers: [] }, 40);
    },

    async detectFolder() {
      return later(
        {
          isGitRepo: true,
          gitRoot: null,
          remoteUrl: null,
          github: null,
          defaultBranch: "main",
          currentBranch: "main",
          packageManager: null,
          suggestedSetupCommands: [],
        },
        40,
      );
    },

    async setProjectForge(id, forge) {
      const current = find(id);
      // The mock folders have no tea login to match: only GitHub and none are possible.
      if (forge === "gitea") {
        throw new ApiRequestError(
          409,
          "gitea_remote_missing",
          "origin isn't on a Gitea server you're logged in to with tea",
        );
      }
      if (forge === "github" && current.kind !== "github") {
        throw new ApiRequestError(409, "github_remote_missing", "origin isn't on GitHub");
      }
      if (forge === "github" || current.kind !== "github") {
        return later({ project: current, detected: null }, 80);
      }
      const { github: _github, remoteWarning: _warning, ...rest } = current;
      const project: Project = { ...rest, kind: "local", updatedAt: new Date().toISOString() };
      world.emitDomain({ type: "project.updated", sessionId: null, payload: { project } });
      return later({ project, detected: null }, 80);
    },
  };
}
