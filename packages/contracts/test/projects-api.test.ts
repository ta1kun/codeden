import { describe, expect, it } from "vitest";
import {
  CreateProjectRequest,
  DetectFolderRequest,
  DisconnectGithubResponse,
  EventEnvelope,
  FsCreateDirectoryRequest,
  FsCreateDirectoryResponse,
  forgeOf,
  GiteaServersResponse,
  GithubTokenSource,
  Project,
  ProjectDetection,
  ProjectForgeChoice,
  ProjectForgeResponse,
  ProjectRefreshOutcome,
  RefreshProjectResponse,
  SetProjectForgeRequest,
  SetProjectForgeResponse,
} from "../src";
import { sampleProject, ts } from "./fixtures";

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

describe("project re-detection", () => {
  it("round-trips a project with a remote warning, and one without", () => {
    const warned = roundTrip(Project, {
      ...sampleProject,
      remoteWarning: { code: "github_remote_missing", remoteUrl: null, detectedAt: ts },
    });
    expect(warned.remoteWarning).toEqual({
      code: "github_remote_missing",
      remoteUrl: null,
      detectedAt: ts,
    });
    expect(roundTrip(Project, sampleProject).remoteWarning).toBeUndefined();
    expect(
      Project.safeParse({ ...sampleProject, remoteWarning: { code: "other", detectedAt: ts } })
        .success,
    ).toBe(false);
  });

  it("parses project events written before remote warnings existed", () => {
    const envelope = roundTrip(EventEnvelope, {
      type: "project.updated",
      sessionId: null,
      payload: { project: sampleProject },
      seq: 1,
      ts,
    });
    expect(envelope.type === "project.updated" && envelope.payload.project.remoteWarning).toBe(
      undefined,
    );
  });

  it("round-trips every refresh outcome", () => {
    for (const outcome of ProjectRefreshOutcome.options) {
      roundTrip(RefreshProjectResponse, {
        project: outcome === "github_connected" ? sampleProject : local,
        outcome,
        changed: outcome !== "unchanged" && outcome !== "folder_missing",
        message: "Connected to acme/codeden",
        detected: outcome === "folder_missing" ? null : detected,
      });
    }
    expect(
      RefreshProjectResponse.safeParse({
        project: local,
        outcome: "upgraded",
        changed: true,
        message: "",
        detected: null,
      }).success,
    ).toBe(false);
  });

  it("round-trips the disconnect response", () => {
    expect(roundTrip(DisconnectGithubResponse, { project: local }).project.kind).toBe("local");
  });
});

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

describe("folder creation contracts", () => {
  it("round-trips an existing parent and a single folder name", () => {
    const input = { parent: "/projects", name: "My App" };
    expect(FsCreateDirectoryRequest.parse(JSON.parse(JSON.stringify(input)))).toEqual(input);
    expect(FsCreateDirectoryResponse.parse({ path: "/projects/My App" })).toEqual({
      path: "/projects/My App",
    });
  });

  it("rejects unsafe and non-portable folder names", () => {
    for (const name of [
      "",
      ".",
      "..",
      "../escape",
      "a/b",
      "a\\b",
      ".git",
      "CON",
      "foo.",
      "foo ",
      "a\nb",
      "a\u007fb",
    ]) {
      expect(FsCreateDirectoryRequest.safeParse({ parent: "/projects", name }).success).toBe(false);
    }
  });
});
