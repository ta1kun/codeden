import { Project } from "@codeden/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git, SetupEnv, VISION } from "./support/setup-env";

/**
 * The guided setup on a project whose repository is on Gitea (§9 Forges): it reads that server's
 * sign-in, never asks GitHub about a repository of the same name, and creates none there.
 */

let env: SetupEnv;
beforeEach(async () => {
  env = await SetupEnv.start();
});
afterEach(() => env.close());

/** Gives the project's folder a Gitea `origin`. */
function putOnGitea({ projectId, path }: { projectId: string; path: string }): void {
  const remoteUrl = "https://git.example.com/octo/to-do.git";
  git(path, "remote", "add", "origin", remoteUrl);
  const github = {
    owner: "octo",
    repo: "to-do",
    remoteUrl,
    defaultBranch: "main",
    forge: "gitea",
    serverUrl: "https://git.example.com",
  };
  const project = Project.parse({
    ...env.services.projects.get(projectId),
    kind: "github",
    github,
  });
  env.services.store.append([{ type: "project.updated", sessionId: null, payload: { project } }]);
}

describe("guided setup on a Gitea project", () => {
  it("asks for the first commit of an empty repository, and pushes nothing itself", async () => {
    const app = await env.app();
    const { projectId } = app;
    await env.done("write_vision", { projectId, contents: VISION });
    putOnGitea(app);

    const state = await env.done("factory_setup_status", { projectId });
    expect(state).toMatchObject({ next: "commit", missing: ["commit", "github_login", "mode"] });
    expect(state.whatNext).toContain("CodeDen doesn't push to Gitea");

    const before = env.commands.length;
    await env.done("commit_project", { projectId });
    expect(env.commands.slice(before).filter((c) => / push |^gh /.test(c))).toEqual([]);
    expect((await env.done("factory_setup_status", { projectId })).missing).not.toContain("commit");
  });

  it("says it is on Gitea, and creates or pushes nothing on GitHub", async () => {
    const app = await env.committedApp();
    const { projectId } = app;
    // Somebody else's repository of the same name on GitHub must not matter.
    env.repositories.set("octo/to-do", { private: false });
    putOnGitea(app);

    const state = await env.done("factory_setup_status", { projectId });
    expect(state).toMatchObject({
      host: "Gitea",
      github: { connected: false, login: null, signInCommand: null },
      missing: ["github_login", "mode"],
    });
    expect(state.whatNext).toContain("gt auth login");

    expect(await env.refused("create_github_repository", { projectId })).toContain(
      "is on Gitea already",
    );
    expect(env.questions()).toHaveLength(0);
    expect(env.commands.filter((c) => c.includes(" push "))).toHaveLength(0);
  });
});
