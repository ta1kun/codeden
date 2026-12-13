import type { Forge, Project } from "@codeden/contracts";
import type { Exec } from "../exec";
import type { ProjectServiceDeps } from "../projects/project-service";
import { GiteaForges } from "./forges";

/**
 * Fork: what `createServices` (`services/container.ts`) hands to upstream services for Gitea
 * projects (§9 Forges). One `GiteaForges`, with the user's Gitea CLI logins, is shared by
 * project detection, the GitHub service's forge seam and the git broker. Runners that don't
 * share this disk get the Gitea token of a Gitea project's own server, from that login.
 */
export function giteaWiring(exec: Exec) {
  const forges = new GiteaForges({ exec });
  const projectDeps: Pick<ProjectServiceDeps, "gitea" | "giteaCli"> = {
    gitea: (remoteUrl) => forges.match(remoteUrl),
    giteaCli: () => forges.auth.cli(),
  };
  return {
    forges,
    /** `ProjectService` deps: the Gitea server a remote is on, and the installed Gitea CLI. */
    projectDeps,
    /** `GitBrokerDeps.giteaToken`: the user's token for a Gitea server. */
    giteaToken: async (serverUrl: string) => (await forges.auth.token(serverUrl))?.value ?? null,
  };
}

/** The forge of a project on a forge, for services that word their prompts per host. */
export function projectForgeOf(projects: { get(id: string): Project }) {
  return (projectId: string): Forge | undefined => {
    const project = projects.get(projectId);
    return project.kind === "github" ? project.github.forge : undefined;
  };
}
