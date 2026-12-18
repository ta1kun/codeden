import type { GitHubRepo } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { ServiceError } from "../src/services/errors";
import { GiteaForges } from "../src/services/gitea/forges";
import { splitDiff, toGqlPullRequest, toRestIssue } from "../src/services/gitea/mapping";
import { GithubNotConnectedError } from "../src/services/github/client";
import { toGithubPr } from "../src/services/github/graphql";
import { fakeGitea, fakeTea, SERVER, TOKEN } from "./support/fake-gitea";

/**
 * The Gitea forge against a fake Gitea and a fake `tea` (§9 Forges): the token comes from the
 * user's `tea` login and only goes to that login's server, answers map to the shapes the GitHub
 * code reads, and trust fails closed.
 */

const repo: GitHubRepo = {
  owner: "acme",
  repo: "app",
  remoteUrl: `${SERVER}/acme/app.git`,
  defaultBranch: "main",
  forge: "gitea",
  serverUrl: SERVER,
};

function setup(tokens?: string[]) {
  const gitea = fakeGitea();
  const tea = fakeTea(tokens);
  const forges = new GiteaForges({ exec: tea.exec, fetch: gitea.fetch });
  return { gitea, tea, forge: forges.forge(SERVER), forges };
}

const pull = (over: Record<string, unknown> = {}) => ({
  number: 7,
  title: "Harden fetch",
  body: "Fixes #3",
  state: "open",
  merged: false,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T11:00:00Z",
  html_url: `${SERVER}/acme/app/pulls/7`,
  user: { login: "ana" },
  mergeable: true,
  head: { ref: "codeden/fetch", sha: "abc123", repo: { full_name: "acme/app" } },
  base: { ref: "main" },
  requested_reviewers: [{ login: "bo" }],
  ...over,
});

describe("Gitea auth through tea", () => {
  it("asks tea for the login's token and sends it to that server only", async () => {
    const { gitea, tea, forge } = setup();
    gitea.on("GET", "/user", { body: { login: "ana" } });
    expect(await forge.connection()).toEqual({
      connected: true,
      source: "tea",
      login: "ana",
      message: null,
    });
    const helper = tea.calls.find((c) => c.args.includes("helper"));
    expect(helper?.input).toBe("protocol=https\nhost=git.example.com\n\n");
    expect(gitea.requests).toHaveLength(1);
    expect(gitea.requests[0]?.url.origin).toBe(SERVER);
    expect(gitea.requests[0]?.authorization).toBe(`token ${TOKEN}`);
  });

  it("is not connected, and sends nothing, for a server without a tea login", async () => {
    const { gitea, forges } = setup();
    const other = forges.forge("https://evil.example");
    const connection = await other.connection();
    expect(connection.connected).toBe(false);
    expect(connection.message).toMatch(/No tea login for https:\/\/evil\.example/);
    expect(gitea.requests).toHaveLength(0);
  });

  it("asks tea once more after a 401, then gives up", async () => {
    const { gitea, forge } = setup(["old", "new"]);
    gitea.on("GET", "/user", (req) =>
      req.authorization === "token new" ? { body: { login: "ana" } } : { status: 401 },
    );
    expect((await forge.connection()).login).toBe("ana");

    const stale = setup(["old"]);
    stale.gitea.on("GET", "/user", { status: 401 });
    await expect(stale.forge.client.request("/user")).rejects.toBeInstanceOf(
      GithubNotConnectedError,
    );
  });

  it("maps errors to the GitHub client's codes", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/issues/9", { status: 404, body: { message: "not found" } });
    await expect(forge.getIssue(repo, 9)).rejects.toMatchObject({
      code: "github_not_found",
      message: "Gitea: not found",
    });
  });
});

describe("trust fails closed", () => {
  it("gives write access only for write, admin or owner permission", async () => {
    const { gitea, forge } = setup();
    const perms: Record<string, { status?: number; body?: unknown }> = {
      writer: { body: { permission: "write" } },
      admin: { body: { permission: "admin" } },
      reader: { body: { permission: "read" } },
      nobody: { body: { permission: "none" } },
      odd: { body: { permission: "maintainer?" } },
      empty: { body: {} },
      broken: { status: 500, body: { message: "boom" } },
      gone: { status: 404 },
      forbidden: { status: 403 },
    };
    for (const [login, answer] of Object.entries(perms)) {
      gitea.on("GET", `/repos/acme/app/collaborators/${login}/permission`, answer);
    }
    const association = async (login: string) => forge.association(repo, login);
    expect(await association("writer")).toBe("collaborator");
    expect(await association("admin")).toBe("collaborator");
    for (const login of ["reader", "nobody", "odd", "empty", "broken", "gone", "forbidden"]) {
      expect(await association(login), login).toBe("none");
    }
    // The repository's owner, without asking.
    expect(await association("ACME")).toBe("owner");
  });

  it("reads an issue's author and their access", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/issues/4", {
      body: { number: 4, user: { login: "stranger" }, title: "x", state: "open" },
    });
    gitea.on("GET", "/repos/acme/app/collaborators/stranger/permission", { status: 502 });
    expect(await forge.issueAuthor(repo, 4)).toEqual({ login: "stranger", association: "none" });
  });
});

describe("issues", () => {
  it("maps an issue and keeps PRs apart", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/issues", (req) => ({
      body:
        req.url.searchParams.get("page") === "1"
          ? [
              {
                number: 2,
                title: "Later",
                state: "open",
                html_url: `${SERVER}/acme/app/issues/2`,
                labels: [{ name: "bug" }],
                user: { login: "ana" },
                comments: 1,
                created_at: "2026-12-01T00:00:00Z",
                updated_at: "2026-12-03T00:00:00Z",
                closed_at: null,
                pull_request: null,
              },
              {
                number: 7,
                title: "A PR",
                state: "open",
                html_url: `${SERVER}/acme/app/pulls/7`,
                labels: [],
                user: { login: "ana" },
                comments: 0,
                created_at: "2026-12-01T00:00:00Z",
                updated_at: "2026-12-02T00:00:00Z",
                pull_request: { merged: false },
              },
            ]
          : [],
    }));
    const res = await forge.changedIssues(repo, "2026-12-01T00:00:00Z", undefined);
    expect(res.status).toBe(200);
    const data = res.status === 200 ? res.data : [];
    expect(data.map((i) => i.number)).toEqual([7, 2]);
    expect(data[1]).toMatchObject({
      labels: [{ name: "bug" }],
      user: { login: "ana" },
      state_reason: null,
    });
    expect(data[1]?.pull_request).toBeUndefined();
    expect(data[0]?.pull_request).toBeTruthy();
    expect(gitea.requests[0]?.url.searchParams.get("since")).toBe("2026-12-01T00:00:00Z");
    expect(forge.issueUrl(repo, 2)).toBe(`${SERVER}/acme/app/issues/2`);
  });

  it("creates labels it doesn't know, then adds them by id", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/labels", { body: [{ id: 1, name: "Bug" }] });
    gitea.on("GET", "/orgs/acme/labels", { status: 404 });
    gitea.on("POST", "/repos/acme/app/labels", { body: { id: 9, name: "triage:ready" } });
    gitea.on("POST", "/repos/acme/app/issues/3/labels", { body: [] });
    await forge.addLabels(repo, 3, ["bug", "triage:ready"]);
    const added = gitea.requests.find((r) => r.url.pathname.endsWith("/issues/3/labels"));
    expect(added?.body).toEqual({ labels: [1, 9] });
  });
});

describe("pull requests", () => {
  it("maps a PR, its reviews, commits and commit statuses to the PR projection", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/user", { body: { login: "ana" } });
    gitea.on("GET", "/repos/acme/app/pulls/7", {
      body: pull({ title: "WIP: Harden fetch", additions: 5, deletions: 2, changed_files: 1 }),
    });
    gitea.on("GET", "/repos/acme/app/pulls/7/reviews", {
      body: [
        { id: 1, user: { login: "bo" }, state: "APPROVED", body: "ok", submitted_at: "t1" },
        { id: 2, user: { login: "cy" }, state: "REQUEST_CHANGES", body: "no", submitted_at: "t2" },
        { id: 3, user: { login: "dee" }, state: "REQUEST_REVIEW" },
      ],
    });
    gitea.on("GET", "/repos/acme/app/pulls/7/commits", {
      body: [{ sha: "abc123", commit: { message: "Harden fetch\n\nbody" } }],
    });
    gitea.on("GET", "/repos/acme/app/commits/abc123/status", {
      body: {
        state: "failure",
        statuses: [
          { context: "ci/test", status: "success", target_url: "https://ci/1" },
          { context: "ci/lint", status: "failure" },
          { context: "ci/e2e", status: "pending" },
          { context: "ci/warn", status: "warning" },
        ],
      },
    });
    gitea.on("GET", "/repos/acme/app/collaborators/bo/permission", {
      body: { permission: "write" },
    });
    gitea.on("GET", "/repos/acme/app/collaborators/cy/permission", {
      body: { permission: "read" },
    });
    const [fetched] = await forge.pullRequests(repo, [7, 8]);
    expect(fetched?.viewer).toBe("ana");
    // The factory's snapshot reads these from the same REST answer.
    expect(fetched?.node).toMatchObject({
      additions: 5,
      deletions: 2,
      changedFiles: 1,
      mergeStateStatus: "DRAFT",
    });
    const pr = toGithubPr("p1", fetched?.node as never, null);
    expect(pr).toMatchObject({
      number: 7,
      state: "draft",
      headBranch: "codeden/fetch",
      headSha: "abc123",
      mergeable: "mergeable",
      reviewDecision: "changes_requested",
      linkedIssues: [3],
      requestedReviewers: ["bo"],
      commits: [{ sha: "abc123", message: "Harden fetch" }],
    });
    expect(pr.checks).toMatchObject({
      state: "failure",
      total: 4,
      passed: 1,
      failed: 2,
      pending: 1,
    });
    expect(pr.reviews.map((r) => [r.author, r.state, r.authorAssociation])).toEqual([
      ["bo", "approved", "collaborator"],
      ["cy", "changes_requested", "none"],
    ]);
  });

  it("merges with the expected head and reads the merge commit", async () => {
    const { gitea, forge } = setup();
    gitea.on("POST", "/repos/acme/app/pulls/7/merge", { status: 200 });
    gitea.on("GET", "/repos/acme/app/pulls/7", {
      body: pull({ state: "closed", merged: true, merge_commit_sha: "m1" }),
    });
    expect(
      await forge.mergePr(repo, 7, { method: "squash", sha: "abc123", commitTitle: "T (#7)" }),
    ).toEqual({ merged: true, sha: "m1" });
    expect(gitea.requests[0]?.body).toMatchObject({
      Do: "squash",
      head_commit_id: "abc123",
      MergeTitleField: "T (#7)",
      merge_title_field: "T (#7)",
    });
    gitea.on("POST", "/repos/acme/app/pulls/7/merge", { status: 409, body: { message: "moved" } });
    await expect(forge.mergePr(repo, 7, { method: "squash" })).rejects.toMatchObject({
      code: "github_conflict",
    });
  });

  it("finds the open PR of a branch in the repository itself", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/pulls", {
      body: [
        pull({ number: 5, head: { ref: "codeden/fetch", repo: { full_name: "fork/app" } } }),
        pull({ number: 7 }),
      ],
    });
    expect((await forge.openPrFor(repo, "codeden/fetch"))?.number).toBe(7);
    expect(await forge.openPrFor(repo, "other")).toBeNull();
  });

  it("reads CI on a commit from its statuses; warnings fail", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/commits/c1/status", {
      body: {
        statuses: [
          { context: "a", status: "success" },
          { context: "b", status: "warning" },
        ],
      },
    });
    gitea.on("GET", "/repos/acme/app/commits/c2/status", { body: { statuses: [] } });
    expect(await forge.commitChecks(repo, "c1")).toEqual({ state: "failure", failed: ["b"] });
    expect(await forge.commitChecks(repo, "c2")).toEqual({ state: "none", failed: [] });
  });

  it("has no evidence branch: files go to comment attachments instead", async () => {
    const { forge } = setup();
    expect(forge.evidence).toBe(false);
    expect(typeof forge.attachToComment).toBe("function");
  });

  it("refuses an update-branch whose head moved", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/pulls/7", { body: pull() });
    await expect(forge.updateBranch(repo, 7, "other")).rejects.toBeInstanceOf(ServiceError);
    expect(gitea.requests.some((r) => r.url.pathname.endsWith("/update"))).toBe(false);
  });
});

describe("CI detection", () => {
  const branch = (enable_status_check: boolean) => ({
    body: { name: "main", commit: { id: "c0" }, enable_status_check },
  });
  const file = (path: string) => ({ name: path.split("/").at(-1), path, type: "file" });
  const source = (text: string) => ({
    body: { content: Buffer.from(text).toString("base64"), encoding: "base64" },
  });

  it("requires CI when the branch protection requires status checks", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/branches/main", branch(true));
    expect(await forge.ciPolicy(repo, "main")).toBe("required");
  });

  it("finds no CI with Actions off or without a workflow folder", async () => {
    const { gitea, forge } = setup();
    gitea.on("GET", "/repos/acme/app/branches/main", branch(false));
    gitea.on("GET", "/repos/acme/app", { body: { has_actions: false } });
    expect(await forge.ciPolicy(repo, "main")).toBe("absent");
    gitea.on("GET", "/repos/acme/app", { body: { has_actions: true } });
    expect(await forge.ciPolicy(repo, "main")).toBe("absent");
  });

  it("reads .gitea/workflows first, else .github/workflows, at the branch head", async () => {
    const { gitea, forge } = setup();
    expect(forge.workflowDirs).toEqual([".gitea/workflows/", ".github/workflows/"]);
    gitea.on("GET", "/repos/acme/app/branches/main", branch(false));
    gitea.on("GET", "/repos/acme/app", { body: { has_actions: true } });
    gitea.on("GET", "/repos/acme/app/contents/.github/workflows", {
      body: [file(".github/workflows/ci.yml"), file(".github/workflows/README.md")],
    });
    gitea.on("GET", "/repos/acme/app/contents/.github/workflows/ci.yml", source("on: push"));
    expect(await forge.ciPolicy(repo, "main")).toEqual(["on: push"]);
    const reads = gitea.requests.filter((r) => r.url.pathname.includes("/contents/"));
    expect(reads.every((r) => r.url.searchParams.get("ref") === "c0")).toBe(true);

    gitea.on("GET", "/repos/acme/app/contents/.gitea/workflows", {
      body: [file(".gitea/workflows/test.yaml")],
    });
    gitea.on(
      "GET",
      "/repos/acme/app/contents/.gitea/workflows/test.yaml",
      source("on: [pull_request]"),
    );
    expect(await forge.ciPolicy(repo, "main")).toEqual(["on: [pull_request]"]);
  });
});

describe("timestamps", () => {
  it("maps offset dates to UTC and Go's zero time to null", () => {
    const issue = toRestIssue({
      number: 3,
      title: "Crash",
      state: "open",
      html_url: `${SERVER}/acme/app/issues/3`,
      created_at: "2026-12-18T12:00:00+01:00",
      updated_at: "2026-12-18T07:30:00-05:00",
      closed_at: "0001-01-01T00:00:00Z",
    });
    expect([issue.created_at, issue.updated_at, issue.closed_at]).toEqual([
      "2026-12-18T11:00:00Z",
      "2026-12-18T12:30:00Z",
      null,
    ]);
    const pr = toGqlPullRequest({
      pull: pull({ merged_at: "0000-12-31T19:00:00-05:00", closed_at: null }),
      reviews: [],
      commits: [],
      status: null,
      association: () => "none",
    });
    expect([pr.createdAt, pr.mergedAt, pr.closedAt]).toEqual(["2026-12-01T10:00:00Z", null, null]);
  });
});

describe("diffs", () => {
  it("splits a unified diff into each file's hunks", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1..2 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "diff --git a/old.ts b/old.ts",
      "deleted file mode 100644",
      "--- a/old.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-gone",
      "",
    ].join("\n");
    const files = splitDiff(diff);
    expect(files.get("src/a.ts")).toBe("@@ -1 +1 @@\n-a\n+b");
    expect(files.get("old.ts")).toBe("@@ -1 +0,0 @@\n-gone");
  });
});
