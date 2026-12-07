import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { runTool } from "../src/services/exec";
import { ProjectService } from "../src/services/projects/project-service";
import { removeTree } from "./support/remove-tree";

/**
 * Docker sandboxes for Gitea projects (`docs/remote-runners.md` §9.2): a Gitea project on an
 * https server can pick Docker under Where sessions run; one on plain http or on this machine's
 * loopback can't, and the refusal says why.
 */

let dir: string;
let database: Database;
let store: EventStore;

function service(server: string) {
  return new ProjectService({
    db: database.db,
    store,
    exec: runTool,
    projectsDir: dir,
    gitea: async (remoteUrl) =>
      remoteUrl.startsWith(server) ? { owner: "acme", repo: "app", serverUrl: server } : null,
    giteaCli: async () => "gt",
  });
}

async function giteaProject(server: string) {
  const folder = mkdtempSync(join(dir, "app-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", folder, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", `${server}/acme/app.git`);
  const projects = service(server);
  const { project } = await projects.create({
    source: { type: "local", path: folder },
    forge: "gitea",
  });
  return { projects, project };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codeden-docker-gitea-"));
  mkdirSync(join(dir, "projects"));
  database = openDatabase(join(dir, "codeden.db"));
  store = new EventStore(database.db);
});

afterEach(async () => {
  database.close();
  await removeTree(dir);
});

describe("Where sessions run, for a Gitea project", () => {
  it("lets a Gitea project on an https server pick Docker", async () => {
    const { projects, project } = await giteaProject("https://git.example.com");
    expect(project.kind === "github" && project.github.forge).toBe("gitea");
    const updated = projects.update(project.id, { execution: { backend: "docker" } });
    expect(updated.execution.backend).toBe("docker");
  });

  it.each([
    ["http://git.lan", /only over https/],
    ["https://localhost:3000", /can't reach/],
  ])("refuses Docker for a server on %s, saying why", async (server, why) => {
    const { projects, project } = await giteaProject(server);
    expect(() => projects.update(project.id, { execution: { backend: "docker" } })).toThrow(why);
    expect(projects.get(project.id).execution.backend).toBe("local");
  });
});
