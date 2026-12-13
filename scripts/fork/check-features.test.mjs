import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkFeatures, FEATURES } from "./check-features.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const script = fileURLToPath(new URL("./check-features.mjs", import.meta.url));

describe("fork feature check", () => {
  it("finds every fork feature in this checkout (an upstream sync dropped one if this fails)", () => {
    expect(checkFeatures(root).filter((f) => f.missing.length > 0)).toEqual([]);
  });

  it("has one FORK.md section per feature", () => {
    const manifest = readFileSync(join(root, "FORK.md"), "utf8");
    for (const { name } of FEATURES) expect(manifest).toContain(`### ${name}\n`);
  });

  it("exits 1 and names the missing anchors", () => {
    const empty = mkdtempSync(join(tmpdir(), "fork-check-"));
    try {
      const run = spawnSync(process.execPath, [script, empty], { encoding: "utf8" });
      expect(run.status).toBe(1);
      expect(run.stdout).toContain("MISSING Run in terminal");
      expect(run.stdout).toContain("apps/web/src/lib/terminal-run.ts: file missing");
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
