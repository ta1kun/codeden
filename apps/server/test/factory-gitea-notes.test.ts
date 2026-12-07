import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostOf } from "../src/services/github/forge-cli";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * The factory's notes name the project's host (§9 Forges): a Gitea project's items read "on
 * Gitea" where a GitHub project's read "on GitHub", exactly as before.
 */

let env: FactoryEnv;
const { item, tick, enable, backlogItem } = factorySteps(() => env);

beforeEach(() => {
  env = createFactoryEnv({ gitea: true });
});
afterEach(() => env.close());

describe("factory notes on a Gitea project", () => {
  it("say the issue was closed on Gitea", async () => {
    await enable();
    const issue = env.gh.openIssue({
      projectId: env.project.id,
      title: "Fix it",
      author: "codeden",
    });
    const created = backlogItem("Fix it", issue.number);
    await tick();
    const builder = item(created.id).builderSessionId as string;
    await env.setStatus(builder, "stopped");
    await tick();
    env.gh.closeIssue(issue.number, "duplicate");
    await tick();
    expect(item(created.id).reason).toBe("The issue was closed on Gitea as a duplicate");
  });

  it("name GitHub for GitHub projects and projects that are gone", () => {
    expect(hostOf(env.project)).toBe("Gitea");
    expect(hostOf(null)).toBe("GitHub");
    expect(hostOf({ kind: "github", github: { owner: "a", repo: "b" } } as never)).toBe("GitHub");
  });
});
