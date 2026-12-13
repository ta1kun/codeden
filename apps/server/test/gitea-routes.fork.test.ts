// Fork (Gitea and Forgejo forge): the routes in routes/gitea.fork.ts, mounted before upstream's
// project routes. "Check again" must still answer from the upstream route after the reload.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type RunningServer, startServer } from "../src";
import type { Exec } from "../src/services/exec";
import { removeTree } from "./support/remove-tree";

const TOKEN = "b".repeat(64);
let home: string;
let folder: string;
let server: RunningServer;

const noTools: Exec = async () => ({
  code: null,
  stdout: "",
  stderr: "",
  notFound: true,
  timedOut: false,
  path: null,
});

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "codeden-gitea-routes-"));
  folder = join(home, "user", "work", "app");
  mkdirSync(folder, { recursive: true });
  server = await startServer({
    port: 0,
    dataDir: join(home, "data"),
    token: TOKEN,
    runner: false,
    secrets: "memory",
    checkSetupOnStart: false,
    exec: noTools,
    userHome: join(home, "user"),
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await server.close();
  await removeTree(home);
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};

describe("Gitea routes", () => {
  it("reloads the Gitea logins on Check again, then answers from the project route", async () => {
    const created = await call("POST", "/projects", { source: { type: "local", path: folder } });
    expect(created.status).toBe(201);
    const id = (created.json.project as { id: string }).id;
    const reload = vi.spyOn(server.services.github.gitea.auth, "reload");

    const refreshed = await call("POST", `/projects/${id}/refresh`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.json).toHaveProperty("project");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("serves detection, the forge picker and the server list", async () => {
    const created = await call("POST", "/projects", { source: { type: "local", path: folder } });
    const id = (created.json.project as { id: string }).id;

    expect((await call("POST", "/projects/detect", { path: folder })).status).toBe(200);
    expect((await call("GET", `/projects/${id}/forge`)).json).toMatchObject({ current: "none" });
    const set = await call("PUT", `/projects/${id}/forge`, { forge: "none" });
    expect(set.status).toBe(200);
    expect(await call("GET", "/gitea/servers")).toEqual({
      status: 200,
      json: { cli: null, servers: [] },
    });
  });
});
