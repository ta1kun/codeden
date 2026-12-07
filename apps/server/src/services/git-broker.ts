import {
  forgeOf,
  type GitCredential,
  type GitHubRepo,
  onGithub,
  type Project,
} from "@codeden/contracts";
import type { Exec } from "./exec";
import { parseGitHubRemote } from "./projects/detect";
import { isRemoteRunner, type RunnerPort } from "./runner-port";

/**
 * Git for runners that don't share the server's disk (`docs/remote-runners.md` §9): where they
 * clone a project from, and the credential the server brokers for one git operation (§9.2,
 * option A). The home runner gets no credential: it uses the user's own git setup, as before.
 * A Gitea project clones from its own server, and its token (from the user's Gitea CLI login)
 * goes only to that server, over https.
 */
export interface GitBroker {
  /** The URL such a runner clones the project from; null when it has no usable `origin`. */
  cloneUrl(project: Project): Promise<string | null>;
  /**
   * The credential for one clone, fetch or push of `remoteUrl` on `runner`, if any. `repo` names
   * a Gitea repository whose server's token may go with it; without it, only GitHub's can.
   */
  credentialFor(
    runner: RunnerPort,
    remoteUrl: string | null,
    repo?: GitHubRepo,
  ): Promise<GitCredential | undefined>;
  /** The credential for a push of a session's clone of `project` (its `origin`), if any. */
  credentialForProject(
    runner: RunnerPort,
    project: Project | null,
  ): Promise<GitCredential | undefined>;
}

export interface GitBrokerDeps {
  exec: Exec;
  /** The user's GitHub token (`GithubAuth`), or null when GitHub isn't connected. */
  token: () => Promise<string | null>;
  /** The user's token for a Gitea server (`GiteaAuth`), or null without a login for it. */
  giteaToken?: (serverUrl: string) => Promise<string | null>;
}

/** The only host the GitHub token is sent for. */
const GITHUB_HOST = "github.com";

/** The https URL of a GitHub repository, which the brokered token works with. */
export function githubCloneUrl(owner: string, repo: string): string {
  return `https://${GITHUB_HOST}/${owner}/${repo}.git`;
}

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

/** `url` without a user name or password (a token someone put into their remote). */
function withoutUserInfo(url: string): string {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return url;
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * True when the token may go with an operation on `remoteUrl`: https to github.com itself, on
 * the default port, with no credentials of its own in the URL.
 */
export function isGitHubHttpsRemote(remoteUrl: string): boolean {
  try {
    const url = new URL(remoteUrl);
    return (
      url.protocol === "https:" &&
      url.hostname.toLowerCase() === GITHUB_HOST &&
      url.port === "" &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

export function createGitBroker(deps: GitBrokerDeps): GitBroker {
  const broker: GitBroker = {
    async cloneUrl(project) {
      // A GitHub project clones over https, so the brokered token works whatever its remote is
      // locally (ssh, scp-style).
      if (project.kind === "github" && onGithub(project)) {
        return githubCloneUrl(project.github.owner, project.github.repo);
      }
      // A Gitea project clones from its own server, where its token works.
      if (project.kind === "github" && project.github.serverUrl) {
        return repoCloneUrl(project.github);
      }
      const result = await deps.exec("git", ["-C", project.path, "remote", "get-url", "origin"], {
        timeoutMs: 10_000,
      });
      const origin = result.code === 0 ? result.stdout.trim() : "";
      if (!origin) return null;
      const github = parseGitHubRemote(origin);
      return github ? githubCloneUrl(github.owner, github.repo) : withoutUserInfo(origin);
    },
    async credentialFor(runner, remoteUrl, repo) {
      if (!isRemoteRunner(runner) || !remoteUrl) return undefined;
      if (repo && forgeOf(repo) === "gitea") {
        const server = repo.serverUrl?.replace(/\/+$/, "");
        const scope = server ? giteaScope(server) : null;
        if (!server || !scope || !onGiteaServer(remoteUrl, server, scope)) return undefined;
        const token = (await deps.giteaToken?.(server)) ?? null;
        // Gitea takes a token as the password and ignores the user name.
        return token ? { scope, username: "x-access-token", password: token } : undefined;
      }
      if (!isGitHubHttpsRemote(remoteUrl)) return undefined;
      const token = await deps.token();
      const scope = `https://${GITHUB_HOST}`;
      return token ? { scope, username: "x-access-token", password: token } : undefined;
    },
    async credentialForProject(runner, project) {
      if (!isRemoteRunner(runner) || !project) return undefined;
      const repo = project.kind === "github" ? project.github : undefined;
      return broker.credentialFor(runner, await broker.cloneUrl(project), repo);
    },
  };
  return broker;
}
