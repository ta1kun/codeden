import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Project, type ProjectDetection } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { projectToRow, rowToProject } from "../src/db/rows";
import { allTools } from "../src/mcp/tools";
import { applyForgeChoice, suggestedForge } from "../src/services/projects/forge-choice";
import { reconcileProject } from "../src/services/projects/reconcile";

/**
 * Only the user chooses a project's repository host (§9 Forges): the settings route is the one
 * way to set it. No MCP tool (agent, PM, orchestrator) can name a forge or a server, detection
 * only suggests, and re-detection never changes a Gitea project's forge or server, whatever an
 * agent does to `origin` or writes in an issue.
 */

const ts = "2026-12-01T10:00:00.000Z";
const now = "2026-12-06T10:00:00.000Z";
const SERVER = "https://git.example.com";

const local = Project.parse({
  id: "p1",
  kind: "local",
  name: "app",
  slug: "app",
  path: "/work/app",
  isGitRepo: true,
  defaultBranch: "main",
  defaultProvider: null,
  defaultSpeed: null,
  autonomy: null,
  timezone: null,
  createdAt: ts,
  updatedAt: ts,
  archivedAt: null,
});

const giteaRepo = {
  owner: "acme",
  repo: "app",
  remoteUrl: `${SERVER}/acme/app.git`,
  defaultBranch: "main",
  forge: "gitea" as const,
  serverUrl: SERVER,
};
const gitea = Project.parse({ ...local, kind: "github", github: giteaRepo });

const detection = (patch: Partial<ProjectDetection> = {}): ProjectDetection => ({
  isGitRepo: true,
  gitRoot: "/work/app",
  remoteUrl: giteaRepo.remoteUrl,
  github: null,
  gitea: giteaRepo,
  defaultBranch: "main",
  currentBranch: "main",
  packageManager: null,
  suggestedSetupCommands: [],
  ...patch,
});
const facts = { now, gitDirPresent: true, ownCheckout: true };

describe("the forge is the user's choice", () => {
  it("is not a parameter of any MCP tool", () => {
    for (const tool of allTools) {
      const schema = JSON.stringify(z.toJSONSchema(tool.input, { io: "input" })).toLowerCase();
      expect(schema, tool.name).not.toMatch(/"(forge|serverurl|server_url|repositoryhost)"/);
    }
  });

  it("is set by no MCP tool's code", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith(".ts")) files.push(path);
      }
    };
    walk(join(import.meta.dirname, "../src/mcp"));
    for (const file of files) {
      // The route's path (`/forge` ending a string), not modules named `forge-…`.
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /setForge|applyForgeChoice|\/forge["'`]/,
      );
    }
  });

  it("is dropped from update_project's input", () => {
    const update = allTools.find((t) => t.name === "update_project");
    const parsed = update?.input.parse({
      projectId: "p1",
      name: "x",
      forge: "gitea",
      serverUrl: "https://evil.example",
      github: giteaRepo,
    });
    expect(parsed).toEqual({ projectId: "p1", name: "x" });
  });

  it("is only suggested by detection: a local project never becomes Gitea on its own", () => {
    const result = reconcileProject(local, detection(), facts);
    expect(result.project.kind).toBe("local");
    expect(suggestedForge(detection())).toBe("gitea");
  });

  it("never changes a Gitea project's forge or server on re-detection", () => {
    // origin moved to GitHub (an agent could run `git remote set-url`): warn, keep Gitea.
    const toGithub = reconcileProject(
      gitea,
      detection({
        remoteUrl: "https://github.com/acme/app.git",
        gitea: null,
        github: {
          owner: "acme",
          repo: "app",
          remoteUrl: "https://github.com/acme/app.git",
          defaultBranch: "main",
        },
      }),
      facts,
    );
    expect(toGithub.outcome).toBe("github_remote_missing");
    expect(toGithub.project.kind === "github" && toGithub.project.github).toMatchObject({
      forge: "gitea",
      serverUrl: SERVER,
    });
    // origin moved to another Gitea server the user is also logged in to: still this server.
    const otherServer = reconcileProject(
      gitea,
      detection({
        remoteUrl: "https://evil.example/acme/app.git",
        gitea: { ...giteaRepo, serverUrl: "https://evil.example" },
      }),
      facts,
    );
    expect(otherServer.outcome).toBe("github_remote_missing");
    expect(otherServer.project.kind === "github" && otherServer.project.github.serverUrl).toBe(
      SERVER,
    );
    // Another repository on the same server: the coordinates follow, as on GitHub.
    const moved = reconcileProject(
      gitea,
      detection({
        remoteUrl: `${SERVER}/acme/next.git`,
        gitea: { ...giteaRepo, repo: "next", remoteUrl: `${SERVER}/acme/next.git` },
      }),
      facts,
    );
    expect(moved.project.kind === "github" && moved.project.github).toMatchObject({
      repo: "next",
      forge: "gitea",
      serverUrl: SERVER,
    });
  });
});

describe("applying the user's choice", () => {
  it("takes the coordinates from the folder and the tea login, never from elsewhere", () => {
    const next = applyForgeChoice(local, "gitea", detection(), now);
    expect(next.kind === "github" && next.github).toEqual(giteaRepo);
    expect(next.execution).toEqual({ backend: "local" });
  });

  it("refuses what the folder doesn't back, and any change in a factory mode", () => {
    expect(() => applyForgeChoice(local, "gitea", detection({ gitea: null }), now)).toThrow(
      expect.objectContaining({ code: "gitea_remote_missing" }),
    );
    expect(() => applyForgeChoice(local, "github", detection(), now)).toThrow(
      expect.objectContaining({ code: "github_remote_missing" }),
    );
    const factory = { ...gitea, autonomyMode: "software_factory" } as Project;
    expect(() => applyForgeChoice(factory, "none", detection(), now)).toThrow(
      expect.objectContaining({ code: "factory_mode" }),
    );
  });

  it("turns a Gitea project local again, and keeps an unchanged choice as it is", () => {
    const off = applyForgeChoice(gitea, "none", detection(), now);
    expect(off.kind).toBe("local");
    expect("github" in off).toBe(false);
    expect(applyForgeChoice(gitea, "gitea", detection(), now)).toBe(gitea);
  });
});

describe("storage an older build can read", () => {
  it("stores a Gitea project as local with its coordinates, and reads it back as Gitea", () => {
    const row = projectToRow(gitea);
    expect(row.kind).toBe("local");
    expect(row.github).toEqual(giteaRepo);
    expect(rowToProject(row)).toEqual(gitea);
  });

  it("stores GitHub and local projects exactly as before", () => {
    const github = Project.parse({
      ...local,
      kind: "github",
      github: { owner: "acme", repo: "app", remoteUrl: "x", defaultBranch: "main" },
    });
    expect(projectToRow(github).kind).toBe("github");
    expect(projectToRow(local)).toMatchObject({ kind: "local", github: null });
    expect(rowToProject(projectToRow(github))).toEqual(github);
  });
});
