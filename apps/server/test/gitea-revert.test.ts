import type { GitHubRepo } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { GiteaForges } from "../src/services/gitea/forges";
import { revertOperations, sameFiles } from "../src/services/gitea/revert";
import { fakeGitea, fakeGt, SERVER } from "./support/fake-gitea";

/**
 * The factory's automatic revert on Gitea (§10.1, §9 Forges): one commit through the contents
 * API on a new branch, checked against the parent's tree before a PR is opened. Anything the
 * API can't write exactly, or a branch that moved, falls back to an agent (null).
 */

const repo: GitHubRepo = {
  owner: "acme",
  repo: "app",
  remoteUrl: `${SERVER}/acme/app.git`,
  defaultBranch: "main",
  forge: "gitea",
  serverUrl: SERVER,
};
const MERGE = "m".repeat(40);
const PARENT = "p".repeat(40);
const blobEntry = (path: string, sha: string, mode = "100644") => ({
  path,
  sha,
  mode,
  type: "blob",
});
const trees: Record<string, ReturnType<typeof blobEntry>[]> = {
  "tree-parent": [
    blobEntry("src/a.ts", "a1"),
    blobEntry("logo.png", "png1"),
    blobEntry("old.txt", "o1"),
  ],
  "tree-merge": [
    blobEntry("src/a.ts", "a2"),
    blobEntry("logo.png", "png2"),
    blobEntry("new.txt", "n1"),
  ],
};

function setup(opts: { head?: string; revertTree?: string; mergeTree?: string } = {}) {
  const gitea = fakeGitea();
  const forge = new GiteaForges({ exec: fakeGt().exec, fetch: gitea.fetch }).forge(SERVER);
  gitea.on("GET", "/repos/acme/app/branches/main", {
    body: { commit: { id: opts.head ?? MERGE } },
  });
  gitea.on("GET", "/repos/acme/app/branches/codeden%2Frevert-12-mmmmmmm", {
    body: { commit: { id: "r".repeat(40) } },
  });
  // As on Gitea, `commit.tree.sha` is the commit's own sha; trees are listed per commit.
  const REVERT = "r".repeat(40);
  const commits: Record<string, unknown> = {
    [MERGE]: { sha: MERGE, parents: [{ sha: PARENT }], commit: { tree: { sha: MERGE } } },
    [PARENT]: { sha: PARENT, parents: [{ sha: "x" }], commit: { tree: { sha: PARENT } } },
    [REVERT]: { sha: REVERT, parents: [{ sha: MERGE }], commit: { tree: { sha: REVERT } } },
  };
  for (const [sha, body] of Object.entries(commits)) {
    gitea.on("GET", `/repos/acme/app/git/commits/${sha}`, { body });
  }
  const listing: Record<string, ReturnType<typeof blobEntry>[]> = {
    ...trees,
    "tree-other": [blobEntry("src/a.ts", "a1")],
    "tree-exec": [blobEntry("run.sh", "s2", "100755")],
  };
  const treeOfCommit: Record<string, string> = {
    [MERGE]: opts.mergeTree ?? "tree-merge",
    [PARENT]: "tree-parent",
    [REVERT]: opts.revertTree ?? "tree-parent",
  };
  for (const [sha, name] of Object.entries(treeOfCommit)) {
    gitea.on("GET", `/repos/acme/app/git/trees/${sha}`, {
      body: { tree: listing[name], truncated: false },
    });
  }
  for (const sha of ["a1", "png1", "o1"]) {
    gitea.on("GET", `/repos/acme/app/git/blobs/${sha}`, {
      body: { content: Buffer.from(`content of ${sha}`).toString("base64"), encoding: "base64" },
    });
  }
  gitea.on("POST", "/repos/acme/app/contents", { status: 201, body: {} });
  gitea.on("DELETE", "/repos/acme/app/branches/codeden%2Frevert-12-mmmmmmm", { status: 204 });
  gitea.on("POST", "/repos/acme/app/pulls", {
    status: 201,
    body: { number: 13, html_url: `${SERVER}/acme/app/pulls/13`, title: 'Revert "Add x"' },
  });
  return { gitea, forge };
}

const merge = { sha: MERGE, prNumber: 12, title: "Add x" };

describe("automatic revert on Gitea", () => {
  it("restores every file the merge changed in one commit on a new branch, then opens a PR", async () => {
    const { gitea, forge } = setup();
    expect(await forge.revertMerge(repo, merge)).toEqual({
      number: 13,
      url: `${SERVER}/acme/app/pulls/13`,
      state: "open",
      title: 'Revert "Add x"',
    });
    const change = gitea.requests.find(
      (r) => r.method === "POST" && r.url.pathname.endsWith("/contents"),
    );
    expect(change?.body).toMatchObject({ branch: "main", new_branch: "codeden/revert-12-mmmmmmm" });
    expect((change?.body as { files: unknown[] } | undefined)?.files).toEqual([
      {
        operation: "update",
        path: "logo.png",
        content: Buffer.from("content of png1").toString("base64"),
        sha: "png2",
      },
      { operation: "delete", path: "new.txt", sha: "n1" },
      {
        operation: "create",
        path: "old.txt",
        content: Buffer.from("content of o1").toString("base64"),
      },
      {
        operation: "update",
        path: "src/a.ts",
        content: Buffer.from("content of a1").toString("base64"),
        sha: "a2",
      },
    ]);
    // Nothing is written to the default branch.
    expect(
      gitea.requests.some((r) => r.method !== "GET" && r.url.pathname.includes("/branches/main")),
    ).toBe(false);
  });

  it("leaves it to an agent when the default branch moved on", async () => {
    const { gitea, forge } = setup({ head: "z".repeat(40) });
    expect(await forge.revertMerge(repo, merge)).toBeNull();
    expect(gitea.requests.some((r) => r.method === "POST")).toBe(false);
  });

  it("deletes the branch and leaves it to an agent when the tree doesn't match", async () => {
    const { gitea, forge } = setup({ revertTree: "tree-other" });
    expect(await forge.revertMerge(repo, merge)).toBeNull();
    expect(gitea.requests.some((r) => r.method === "DELETE")).toBe(true);
    expect(gitea.requests.some((r) => r.url.pathname.endsWith("/pulls"))).toBe(false);
  });

  it("leaves it to an agent when an executable or symlink changed", async () => {
    const { gitea, forge } = setup({ mergeTree: "tree-exec" });
    expect(await forge.revertMerge(repo, merge)).toBeNull();
    expect(gitea.requests.some((r) => r.method === "POST")).toBe(false);
  });
});

describe("sameFiles", () => {
  it("is true only for the same paths, modes and blobs", () => {
    const map = (...e: ReturnType<typeof blobEntry>[]) => new Map(e.map((x) => [x.path, x]));
    expect(sameFiles(map(blobEntry("a", "1")), map(blobEntry("a", "1")))).toBe(true);
    expect(sameFiles(map(blobEntry("a", "1")), map(blobEntry("a", "2")))).toBe(false);
    expect(sameFiles(map(blobEntry("a", "1")), map(blobEntry("a", "1", "100755")))).toBe(false);
    expect(sameFiles(map(blobEntry("a", "1")), map(blobEntry("a", "1"), blobEntry("b", "2")))).toBe(
      false,
    );
  });
});

describe("revertOperations", () => {
  const map = (...e: ReturnType<typeof blobEntry>[]) => new Map(e.map((x) => [x.path, x]));
  it("refuses mode-only changes, submodules and symlinks", () => {
    expect(
      revertOperations(map(blobEntry("a", "1", "100644")), map(blobEntry("a", "1", "100755"))),
    ).toBeNull();
    expect(
      revertOperations(map(), map({ path: "lib", sha: "c", mode: "160000", type: "commit" })),
    ).toBeNull();
    expect(revertOperations(map(blobEntry("l", "1", "120000")), map())).toBeNull();
    expect(revertOperations(map(blobEntry("a", "1")), map(blobEntry("a", "1")))).toEqual([]);
  });
});
