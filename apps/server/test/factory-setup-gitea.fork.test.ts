import { Project } from "@codeden/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git, SetupEnv } from "./support/setup-env";

/**
 * The guided setup on a project whose repository is on Gitea (§9 Forges): it reads that server's
 * sign-in, never asks GitHub about a repository of the same name, and creates none there.
 */

let env: SetupEnv;
beforeEach(async () => {
  env = await SetupEnv.start();
});
afterEach(() => env.close());

describe("guided setup on a Gitea project", () => {
  it("says it is on Gitea, and creates or pushes nothing on GitHub", async () => {
    const { projectId, path } = await env.committedApp();
    // Somebody else's repository of the same name on GitHub must not matter.
    env.repositories.set("octo/to-do", { private: false });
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
