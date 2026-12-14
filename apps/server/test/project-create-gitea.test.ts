import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { allTools } from "../src/mcp/tools";
import { type Exec, runTool } from "../src/services/exec";
import { detectFolder } from "../src/services/projects/gitea-projects";
import { ProjectService } from "../src/services/projects/project-service";
import { removeTree } from "./support/remove-tree";

/**
 * Adding a project whose `origin` is on a Gitea server the user's Gitea CLI knows (§9 Forges):
 * the Add a project dialog (`forge: "gitea"`, the user's choice) creates it on Gitea; without
 * that choice (declined, or any MCP tool) it stays local-only until the user picks the host.
 */

const SERVER = "https://git.example.com";
const ORIGIN = `${SERVER}/acme/app.git`;
let dir: string;
let database: Database;
let store: EventStore;

const gitea = async (remoteUrl: string) =>
  remoteUrl.startsWith(SERVER) ? { owner: "acme", repo: "app", serverUrl: SERVER } : null;

function service(exec: Exec = runTool) {
  return new ProjectService({
    db: database.db,
    store,
    exec,
    projectsDir: dir,
    gitea,
    giteaCli: async () => "gt",
  });
}

function checkout(): string {
  const folder = join(dir, "app");
  mkdirSync(folder);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", folder, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", ORIGIN);
  return folder;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codeden-create-gitea-"));
  database = openDatabase(join(dir, "codeden.db"));
  store = new EventStore(database.db);
});

afterEach(async () => {
  database.close();
  await removeTree(dir);
});

describe("adding a project on Gitea", () => {
  it("creates it on Gitea when the user chose Gitea in the dialog", async () => {
    const { project, detected } = await service().create({
      source: { type: "local", path: checkout() },
      forge: "gitea",
    });
    expect(detected.gitea?.serverUrl).toBe(SERVER);
    expect(project.kind === "github" && project.github).toMatchObject({
      owner: "acme",
      repo: "app",
      forge: "gitea",
      serverUrl: SERVER,
    });
  });

  it("keeps it local-only when the user declined", async () => {
    const { project, detected } = await service().create({
      source: { type: "local", path: checkout() },
    });
    expect(detected.gitea?.serverUrl).toBe(SERVER);
    expect(project.kind).toBe("local");
  });

  it("detects a folder before it is added", async () => {
    const detected = await detectFolder(service(), checkout());
    expect(detected).toMatchObject({ remoteUrl: ORIGIN, github: null });
    expect(detected.gitea?.serverUrl).toBe(SERVER);
  });

  it("never takes a forge from an MCP tool: create_project passes none", async () => {
    const tool = allTools.find((t) => t.name === "create_project");
    const create = vi.fn(async () => ({ project: {}, detected: {} }));
    const input = tool?.input.parse({ path: "/work/app", forge: "gitea", serverUrl: SERVER });
    expect(input).toEqual({ path: "/work/app" });
    await tool?.handler(input as never, { services: { projects: { create } } } as never);
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ forge: expect.anything() }));
  });

  it("says how to give git credentials when a clone fails for lack of them, and adds nothing", async () => {
    const exec: Exec = async (command, args, opts) => {
      if (command === "git" && args[0] === "clone") {
        return {
          code: 128,
          stdout: "",
          stderr:
            "fatal: could not read Username for 'https://git.example.com': terminal prompts disabled",
          notFound: false,
          timedOut: false,
          path: "/usr/bin/git",
        };
      }
      return runTool(command, args, opts);
    };
    const projects = service(exec);
    await expect(
      projects.create({ source: { type: "clone", url: ORIGIN }, forge: "gitea" }),
    ).rejects.toMatchObject({
      code: "clone_failed",
      message: expect.stringContaining(`gt auth setup-git --host ${SERVER}`),
    });
    expect(projects.list()).toEqual([]);
  });
});
