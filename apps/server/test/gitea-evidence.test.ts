import type { GitHubRepo, Session } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { GithubFactoryPort } from "../src/services/factory/github-port";
import { GiteaForges } from "../src/services/gitea/forges";
import { attachToComment } from "../src/services/github/attach-comment";
import type { GithubService } from "../src/services/github/github-service";
import { fakeGitea, fakeGt, SERVER } from "./support/fake-gitea";

/**
 * Evidence files on Gitea (§9 Forges): attached to the evidence comment itself, images inline
 * and other files linked; a file the server refuses is named with its reason while the summary
 * and test output still post; the factory finds the attached screenshots and test output.
 */

const repo: GitHubRepo = {
  owner: "acme",
  repo: "app",
  remoteUrl: `${SERVER}/acme/app.git`,
  defaultBranch: "main",
  forge: "gitea",
  serverUrl: SERVER,
};
const session = { id: "s1", title: "Fix" } as Session;
const PNG = Buffer.from("\x89PNG\r\n\x1a\nfake", "binary");
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function setup(assets: (name: string) => { status?: number; body?: unknown }) {
  const gitea = fakeGitea();
  const forge = new GiteaForges({ exec: fakeGt().exec, fetch: gitea.fetch }).forge(SERVER);
  gitea.on("POST", "/repos/acme/app/issues/7/comments", {
    status: 201,
    body: { id: 41, html_url: `${SERVER}/acme/app/pulls/7#issuecomment-41` },
  });
  let n = 0;
  gitea.on("POST", "/repos/acme/app/issues/comments/41/assets", (req) => {
    const name = req.url.searchParams.get("name") ?? "";
    const answer = assets(name);
    n += 1;
    return answer.status && answer.status >= 400
      ? answer
      : { status: 201, body: { browser_download_url: `${SERVER}/attachments/${uuid(n)}` } };
  });
  gitea.on("PATCH", "/repos/acme/app/issues/comments/41", { body: {} });
  return { gitea, forge };
}

const edited = (gitea: ReturnType<typeof fakeGitea>) =>
  (gitea.requests.find((r) => r.method === "PATCH")?.body as { body: string } | undefined)?.body;

describe("attach_evidence on Gitea", () => {
  it("attaches files to the comment: images inline, other files linked", async () => {
    const { gitea, forge } = setup(() => ({}));
    const result = await attachToComment(
      forge,
      repo,
      session,
      { kind: "pr", number: 7 },
      [
        { name: "home page.png", bytes: PNG, caption: "The new header" },
        { name: "notes.txt", bytes: Buffer.from("hi") },
      ],
      { summary: "Checked the header", testOutput: "12 passed" },
    );
    const body = edited(gitea);
    expect(body).toContain(`![The new header](${SERVER}/attachments/${uuid(1)})`);
    expect(body).toContain(`- [notes.txt](${SERVER}/attachments/${uuid(2)})`);
    expect(body).toContain("<summary>Test output</summary>");
    expect(body).toContain("<!-- codeden -->");
    expect(result.files.map((f) => f.name)).toEqual(["home-page.png", "notes.txt"]);
    expect(result.refused).toBeUndefined();
    const uploads = gitea.requests.filter((r) => r.url.pathname.endsWith("/assets"));
    expect(uploads.map((r) => r.url.searchParams.get("name"))).toEqual([
      "home-page.png",
      "notes.txt",
    ]);
  });

  it("names a refused file with the server's reason and posts the rest", async () => {
    const { gitea, forge } = setup((name) =>
      name.endsWith(".exe")
        ? {
            status: 422,
            body: {
              message: "This file cannot be uploaded due to a forbidden file extension or type.",
            },
          }
        : {},
    );
    const result = await attachToComment(
      forge,
      repo,
      session,
      { kind: "pr", number: 7 },
      [
        { name: "shot.png", bytes: PNG },
        { name: "tool.exe", bytes: Buffer.from("MZ") },
      ],
      { testOutput: "ok" },
    );
    expect(result.refused).toEqual([
      {
        name: "tool.exe",
        reason: "This file cannot be uploaded due to a forbidden file extension or type.",
      },
    ]);
    expect(edited(gitea)).toContain("**Not attached:**\n- tool.exe: This file cannot be uploaded");
    expect(edited(gitea)).toContain("![shot.png]");
  });

  it("still posts the summary and test output when attachments are turned off", async () => {
    const { gitea, forge } = setup(() => ({ status: 404, body: { message: "Not Found" } }));
    const result = await attachToComment(
      forge,
      repo,
      session,
      { kind: "issue", number: 7 },
      [{ name: "shot.png", bytes: PNG }],
      { summary: "Done", testOutput: "3 passed" },
    );
    expect(result.files).toEqual([]);
    expect(result.refused).toEqual([
      { name: "shot.png", reason: "attachments are turned off on the server" },
    ]);
    expect(edited(gitea)).toContain("3 passed");
  });
});

describe("the factory's evidence step on Gitea", () => {
  it("finds attached screenshots and test output in CodeDen's evidence comment", async () => {
    const gitea = fakeGitea();
    const forges = new GiteaForges({ exec: fakeGt().exec, fetch: gitea.fetch });
    gitea.on("GET", "/user", { body: { login: "ana" } });
    gitea.on("GET", "/repos/acme/app/issues/7/comments", {
      body: [
        {
          id: 41,
          user: { login: "ana" },
          created_at: "t",
          html_url: "u",
          body: `### Evidence from CodeDen\n\n![shot](${SERVER}/attachments/${uuid(1)})\n\n<details><summary>Test output</summary>\n\n</details>`,
        },
      ],
    });
    const github = {
      githubRepo: () => repo,
      gitea: forges,
      client: {},
    } as unknown as GithubService;
    expect(await new GithubFactoryPort(github).evidence("p1", 7, null)).toEqual({
      screenshots: true,
      testOutput: true,
    });
  });
});
