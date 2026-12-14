import {
  forgeOf,
  type GitCredential,
  type GitHubRepo,
  onGithub,
  type Project,
} from "@codeden/contracts";
import { githubCloneUrl } from "../git-broker";
import { isRemoteRunner, type RunnerPort } from "../runner-port";

// Fork (Gitea and Forgejo forge): the Gitea side of the git broker (`services/git-broker.ts`,
// docs/fork/gitea.md "Remote runners"). A Gitea project clones from its own server, and its
// token (from the user's Gitea CLI login) goes only to that server, over https.

/** The https URL a Gitea repository is cloned from: on the project's own server. */
export function giteaCloneUrl(serverUrl: string, owner: string, repo: string): string {
  return `${serverUrl.replace(/\/+$/, "")}/${owner}/${repo}.git`;
}

/** Where the container clones `repo` from, or null for a Gitea repository with no server. */
export function repoCloneUrl(repo: GitHubRepo): string | null {
  if (forgeOf(repo) === "github") return githubCloneUrl(repo.owner, repo.repo);
  return repo.serverUrl ? giteaCloneUrl(repo.serverUrl, repo.owner, repo.repo) : null;
}

/**
 * The scope the Gitea token of `serverUrl` may be sent to (`https://host[:port]`), or null when
 * it may not: a server on plain http, with credentials in its URL, or a host the runner's
 * credential scope can't name.
 */
export function giteaScope(serverUrl: string): string | null {
  try {
    const url = new URL(serverUrl);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const scope = `https://${url.host.toLowerCase()}`;
    return /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(scope) ? scope : null;
  } catch {
    return null;
  }
}

/** True when `remoteUrl` is on the Gitea server `serverUrl` (same scope, under its path). */
function onGiteaServer(remoteUrl: string, serverUrl: string, scope: string): boolean {
  try {
    const url = new URL(remoteUrl);
    if (url.username || url.password || `${url.protocol}//${url.host.toLowerCase()}` !== scope) {
      return false;
    }
    const root = new URL(serverUrl).pathname.replace(/\/+$/, "");
    return url.pathname.startsWith(`${root}/`);
  } catch {
    return false;
  }
}

const LOOPBACK = /^(localhost|.*\.localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

/**
 * Why `project` can't run in a Docker sandbox, or null when it can: the container clones from
 * GitHub, or from the project's Gitea server over https, with the brokered token (§9.2).
 */
export function sandboxRefusal(project: Project): string | null {
  if (onGithub(project)) return null;
  const server = project.kind === "github" ? project.github.serverUrl : undefined;
  if (!server) {
    return "Docker sandboxes need a GitHub project or a Gitea project: each container clones the repository from its host";
  }
  if (!server.startsWith("https:")) {
    return `Docker sandboxes need a Gitea server on https: CodeDen sends your Gitea token only over https, and ${server} isn't`;
  }
  if (!giteaScope(server)) return `CodeDen can't hand a container your Gitea token for ${server}`;
  if (LOOPBACK.test(new URL(server).hostname)) {
    return `A container can't reach ${server}: localhost inside it is the container itself. Log in to the server with an address the container can reach`;
  }
  return null;
}

/**
 * `GitBroker.credentialFor` for a Gitea repository: the token of the user's Gitea CLI login for
 * the repository's server, only for a runner other than the home runner, only over https, and
 * only for a remote under the server's own URL with no credentials in it.
 */
export async function giteaCredential(
  runner: RunnerPort,
  remoteUrl: string | null,
  repo: GitHubRepo,
  giteaToken: ((serverUrl: string) => Promise<string | null>) | undefined,
): Promise<GitCredential | undefined> {
  if (!isRemoteRunner(runner) || !remoteUrl) return undefined;
  const server = repo.serverUrl?.replace(/\/+$/, "");
  const scope = server ? giteaScope(server) : null;
  if (!server || !scope || !onGiteaServer(remoteUrl, server, scope)) return undefined;
  const token = (await giteaToken?.(server)) ?? null;
  // Gitea takes a token as the password and ignores the user name.
  return token ? { scope, username: "x-access-token", password: token } : undefined;
}
