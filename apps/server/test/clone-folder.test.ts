import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { runTool } from "../src/services/exec";
import { checkCloneFolder } from "../src/services/projects/clone-folder";
import { ProjectService } from "../src/services/projects/project-service";
import { removeTree } from "./support/remove-tree";

let dir: string;
let home: string;
let database: Database;
let cloneDir: string | null;
let service: ProjectService;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codeden-clone-folder-"));
  home = join(dir, "codeden-home");
  mkdirSync(home);
  database = openDatabase(join(home, "codeden.db"));
  cloneDir = null;
  service = new ProjectService({
    db: database.db,
    store: new EventStore(database.db),
    exec: runTool,
    projectsDir: join(dir, "default"),
    cloneDir: () => cloneDir,
    dataHome: home,
  });
});

afterEach(async () => {
  database.close();
  await removeTree(dir);
});

/** A bare repository named `app` with one commit, standing in for the remote. */
function remote(): string {
  const work = join(dir, "work");
  mkdirSync(work);
  const git = (...args: string[]) => execFileSync("git", ["-C", work, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@e.st", "-c", "user.name=T", "commit", "-q", "--allow-empty", "-m", "i");
  const bare = join(dir, "app.git");
  execFileSync("git", ["clone", "-q", "--bare", work, bare], { stdio: "pipe" });
  return pathToFileURL(bare).href;
}

describe("checkCloneFolder", () => {
  it("accepts an existing folder and refuses anything else with a reason", () => {
    const ok = join(dir, "code");
    mkdirSync(ok);
    expect(() => checkCloneFolder(ok, home)).not.toThrow();
    const reason = (path: string) => {
      try {
        checkCloneFolder(path, home);
      } catch (error) {
        return (error as Error).message;
      }
      return "accepted";
    };
    expect(reason("relative/code")).toContain("use an absolute path");
    expect(reason(join(dir, "missing"))).toContain("doesn't exist");
    writeFileSync(join(dir, "file"), "x");
    expect(reason(join(dir, "file"))).toContain("isn't a folder");
    expect(reason(home)).toContain("inside CodeDen's home");
    mkdirSync(join(home, "wt"));
    expect(reason(join(home, "wt"))).toContain("inside CodeDen's home");
    // A link into CodeDen's home is refused too.
    symlinkSync(home, join(dir, "link"), "junction");
    expect(reason(join(dir, "link"))).toContain("inside CodeDen's home");
  });
});

describe("cloning into the chosen folder", () => {
  it("uses the request's folder, then the setting, then the default", async () => {
    const url = remote();
    const picked = join(dir, "picked");
    const setting = join(dir, "setting");
    mkdirSync(picked);
    mkdirSync(setting);
    cloneDir = setting;

    const one = await service.create({ source: { type: "clone", url, parentDir: picked } });
    expect(one.project.path).toBe(join(picked, "app"));
    service.archive(one.project.id);
    const two = await service.create({ source: { type: "clone", url } });
    expect(two.project.path).toBe(join(setting, "app"));
    service.archive(two.project.id);
    cloneDir = null;
    const three = await service.create({ source: { type: "clone", url } });
    expect(three.project.path).toBe(join(dir, "default", "app"));
  });

  it("refuses a setting whose folder is gone instead of creating it", async () => {
    const url = remote();
    cloneDir = join(dir, "gone");
    await expect(service.create({ source: { type: "clone", url } })).rejects.toMatchObject({
      code: "invalid_clone_folder",
      status: 400,
    });
    expect(existsSync(cloneDir)).toBe(false);
    await expect(
      service.create({ source: { type: "clone", url, parentDir: home } }),
    ).rejects.toMatchObject({ code: "invalid_clone_folder" });
  });
});
