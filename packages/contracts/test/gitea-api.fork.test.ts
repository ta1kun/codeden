// Fork (Gitea and Forgejo forge): contract round-trips, kept out of upstream's test files.
import { describe, expect, it } from "vitest";
import {
  CreateProjectRequest,
  DetectFolderRequest,
  forgeOf,
  GiteaServersResponse,
  GithubTokenSource,
  Project,
  ProjectDetection,
  ProjectForgeChoice,
  ProjectForgeResponse,
  SetProjectForgeRequest,
  SetProjectForgeResponse,
} from "../src";
import { sampleProject } from "./fixtures";

function roundTrip<T>(schema: { parse: (v: unknown) => T }, value: unknown): T {
  const first = schema.parse(value);
  const second = schema.parse(JSON.parse(JSON.stringify(first)));
  expect(second).toEqual(first);
  return second;
}

const local = { ...sampleProject, kind: "local" as const, github: undefined };
const detected = {
  isGitRepo: true,
  gitRoot: "C:/Projects/codeden",
  remoteUrl: "https://github.com/acme/codeden.git",
  github: {
    owner: "acme",
    repo: "codeden",
    remoteUrl: "https://github.com/acme/codeden.git",
    defaultBranch: "main",
  },
  defaultBranch: "main",
  currentBranch: "main",
  packageManager: "pnpm",
  suggestedSetupCommands: ["pnpm install"],
};

describe("forges", () => {
  const gitea = {
    owner: "acme",
    repo: "codeden",
    remoteUrl: "ssh://git@git.example.com:2222/acme/codeden.git",
    defaultBranch: "main",
    forge: "gitea",
    serverUrl: "https://example.com/git",
  };

  it("reads projects and detections written before forges existed as GitHub", () => {
    const project = roundTrip(Project, sampleProject);
    // Nothing is added to a GitHub project: it serializes exactly as before.
    expect(project).toEqual(Project.parse(sampleProject));
    expect(JSON.stringify(project)).not.toContain("forge");
    expect(project.kind === "github" && forgeOf(project.github)).toBe("github");
    expect(roundTrip(ProjectDetection, detected).gitea).toBeUndefined();
  });

  it("round-trips a Gitea project and detection", () => {
    const project = roundTrip(Project, { ...sampleProject, github: gitea });
    expect(project.kind === "github" && project.github.forge).toBe("gitea");
    expect(roundTrip(ProjectDetection, { ...detected, github: null, gitea }).gitea).toEqual(gitea);
    expect(
      Project.safeParse({ ...sampleProject, github: { ...gitea, forge: "gitlab" } }).success,
    ).toBe(false);
    expect(
      Project.safeParse({ ...sampleProject, github: { ...gitea, serverUrl: "file:///etc" } })
        .success,
    ).toBe(false);
  });

  it("round-trips the forge requests and responses", () => {
    for (const forge of ProjectForgeChoice.options) {
      roundTrip(SetProjectForgeRequest, { forge });
      roundTrip(ProjectForgeResponse, { current: forge, suggested: "gitea", detected: null });
    }
    expect(SetProjectForgeRequest.safeParse({ forge: "gitlab" }).success).toBe(false);
    // The request carries no server: extra keys are dropped.
    expect(
      SetProjectForgeRequest.parse({ forge: "gitea", serverUrl: "https://evil.example" }),
    ).toEqual({ forge: "gitea" });
    roundTrip(SetProjectForgeResponse, { project: local, detected });
    expect(GithubTokenSource.parse("tea")).toBe("tea");
  });

  it("round-trips project creation on Gitea and the Gitea server list", () => {
    const create = roundTrip(CreateProjectRequest, {
      source: { type: "clone", url: "https://git.example.com/acme/app.git" },
      forge: "gitea",
      serverUrl: "https://evil.example",
    });
    // The request names no server: the login's URL is used.
    expect(create).toEqual({
      source: { type: "clone", url: "https://git.example.com/acme/app.git" },
      forge: "gitea",
    });
    expect(CreateProjectRequest.safeParse({ ...create, forge: "github" }).success).toBe(false);
    roundTrip(GiteaServersResponse, {
      cli: "gt",
      servers: [{ url: "https://git.example.com", user: "ana" }],
    });
    roundTrip(GiteaServersResponse, { cli: null, servers: [] });
    roundTrip(DetectFolderRequest, { path: "/work/app" });
  });
});
