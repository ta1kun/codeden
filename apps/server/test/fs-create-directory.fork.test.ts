import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDirectory } from "../src/services/files/fs-browser";
import { removeTree } from "./support/remove-tree";

// Fork: New folder hardening on top of upstream's createDirectory (FORK.md).
let root: string;
let dataHome: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "codeden-mkdir-fork-")));
  dataHome = join(root, "data");
  mkdirSync(dataHome);
});

afterEach(async () => {
  await removeTree(root);
});

describe("createDirectory fork hardening", () => {
  it("refuses DEL in folder names", () => {
    expect(() => createDirectory({ parent: root, name: "a\u007fb" }, dataHome)).toThrow(
      "valid folder name",
    );
    expect(existsSync(join(root, "a\u007fb"))).toBe(false);
  });

  it("follows a link into CodeDen's data to where it really points", () => {
    const link = join(root, "link-to-data");
    symlinkSync(dataHome, link, "junction");
    expect(() => createDirectory({ parent: link, name: "test" }, dataHome)).toThrow();
    expect(existsSync(join(dataHome, "test"))).toBe(false);
  });

  // Root reads anything and Windows has no write-only folders.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses a parent the folder browser can't list",
    () => {
      const dropBox = join(root, "drop");
      mkdirSync(dropBox);
      chmodSync(dropBox, 0o300);
      try {
        expect(() => createDirectory({ parent: dropBox, name: "test" }, dataHome)).toThrow(
          "Cannot access the parent folder",
        );
      } finally {
        chmodSync(dropBox, 0o700);
      }
      expect(existsSync(join(dropBox, "test"))).toBe(false);
    },
  );
});
