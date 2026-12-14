import type { GitHubRepo, Project } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { createGitBroker } from "../src/services/git-broker";
import { giteaScope, sandboxRefusal } from "../src/services/gitea/broker";
import type { RunnerPort } from "../src/services/runner-port";

/**
 * The git credential broker for Gitea projects (`docs/remote-runners.md` §9.2): a sandbox clones
 * from the project's own server, and the token of the user's Gitea CLI login for that server goes
 * with one git operation, over https, to that server only.
 */

const GITEA_TOKEN = "gitea_brokered";
const GITHUB_TOKEN = "gho_brokered";
const SERVER = "https://git.example.com";

function port(remote?: { backend: "docker" }): RunnerPort {
  return {
    ...(remote ? { remote: () => remote } : {}),
    isConnected: () => true,
    runnerId: () => "r",
    providers: () => [],
    mcpProxyUrl: () => null,
    waitForConnection: async () => true,
    request: async () => {
      throw new Error("no commands here");
    },
  };
}
const sandbox = port({ backend: "docker" });

function broker(tokens: Record<string, string> = { [SERVER]: GITEA_TOKEN }) {
  const asked: string[] = [];
  const git = createGitBroker({
    exec: async () => {
      throw new Error("a Gitea project never reads origin");
    },
    token: async () => GITHUB_TOKEN,
    giteaToken: async (serverUrl) => {
      asked.push(serverUrl);
      return tokens[serverUrl] ?? null;
    },
  });
  return { git, asked };
}

const repo = (serverUrl: string): GitHubRepo => ({
  owner: "acme",
  repo: "app",
  remoteUrl: `${serverUrl}/acme/app.git`,
  defaultBranch: "main",
  forge: "gitea",
  serverUrl,
});
const giteaProject = (serverUrl = SERVER) =>
  ({
    id: "p1",
    kind: "github",
    path: "/repos/app",
    github: repo(serverUrl),
  }) as Project;

describe("Gitea projects in the git broker", () => {
  it("clones from the project's own server, sub-path and port included", async () => {
    const { git } = broker();
    expect(await git.cloneUrl(giteaProject())).toBe("https://git.example.com/acme/app.git");
    expect(await git.cloneUrl(giteaProject("https://example.com:8443/git/"))).toBe(
      "https://example.com:8443/git/acme/app.git",
    );
  });

  it("brokers the server's Gitea token to a sandbox, scoped to that server", async () => {
    const { git, asked } = broker();
    const url = "https://git.example.com/acme/app.git";
    expect(await git.credentialFor(sandbox, url, repo(SERVER))).toEqual({
      scope: "https://git.example.com",
      username: "x-access-token",
      password: GITEA_TOKEN,
    });
    expect(asked).toEqual([SERVER]);
    expect(await git.credentialForProject(sandbox, giteaProject())).toMatchObject({
      password: GITEA_TOKEN,
    });
  });

  it("keeps a port and a sub-path in the scope check", async () => {
    const server = "https://example.com:8443/git";
    const { git } = broker({ [server]: GITEA_TOKEN });
    expect(await git.credentialFor(sandbox, `${server}/acme/app.git`, repo(server))).toMatchObject({
      scope: "https://example.com:8443",
      password: GITEA_TOKEN,
    });
    expect(
      await git.credentialFor(sandbox, "https://example.com:8443/other/acme/app.git", repo(server)),
    ).toBeUndefined();
  });

  it.each([
    "https://github.com/acme/app.git",
    "https://evil.example/acme/app.git",
    "https://git.example.com.evil.example/acme/app.git",
    "https://git.example.com:444/acme/app.git",
    "http://git.example.com/acme/app.git",
    "https://me:pw@git.example.com/acme/app.git",
    "git@git.example.com:acme/app.git",
    "/repos/app.git",
  ])("never sends the Gitea token for %s", async (remote) => {
    const { git } = broker();
    expect(await git.credentialFor(sandbox, remote, repo(SERVER))).toBeUndefined();
  });

  it("never brokers over http, to the home runner, or without a login for the server", async () => {
    const http = "http://git.example.com";
    const { git, asked } = broker({ [http]: GITEA_TOKEN });
    expect(await git.credentialFor(sandbox, `${http}/acme/app.git`, repo(http))).toBeUndefined();
    expect(asked).toEqual([]);
    const url = "https://git.example.com/acme/app.git";
    expect(await broker().git.credentialFor(port(), url, repo(SERVER))).toBeUndefined();
    expect(await broker({}).git.credentialFor(sandbox, url, repo(SERVER))).toBeUndefined();
  });

  it("never gives the GitHub token to a Gitea server, nor a Gitea token without its repo", async () => {
    const { git, asked } = broker();
    const url = "https://git.example.com/acme/app.git";
    expect(await git.credentialFor(sandbox, url)).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe("sandboxRefusal", () => {
  it("lets GitHub projects and https Gitea servers a container can reach use Docker", () => {
    const github = {
      kind: "github",
      github: { owner: "a", repo: "b", remoteUrl: "x", defaultBranch: "main" },
    } as Project;
    expect(sandboxRefusal(github)).toBeNull();
    expect(sandboxRefusal(giteaProject())).toBeNull();
    expect(sandboxRefusal(giteaProject("https://192.168.1.20:3000"))).toBeNull();
  });

  it("says why local projects, http servers and loopback servers can't", () => {
    expect(sandboxRefusal({ kind: "local" } as Project)).toMatch(
      /need a GitHub project or a Gitea project/,
    );
    expect(sandboxRefusal(giteaProject("http://git.lan"))).toMatch(/only over https/);
    expect(sandboxRefusal(giteaProject("https://localhost:3000"))).toMatch(/can't reach/);
    expect(sandboxRefusal(giteaProject("https://127.0.0.1"))).toMatch(/can't reach/);
  });

  it("names only scopes the runner accepts", () => {
    expect(giteaScope("https://Git.Example.com:3000/sub")).toBe("https://git.example.com:3000");
    expect(giteaScope("https://[::1]:3000")).toBeNull();
    expect(giteaScope("http://git.example.com")).toBeNull();
  });
});
