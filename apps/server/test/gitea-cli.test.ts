import { afterEach, describe, expect, it } from "vitest";
import type { Exec } from "../src/services/exec";
import { GiteaAuth } from "../src/services/gitea/auth";
import { GiteaForges } from "../src/services/gitea/forges";
import { parseGtAccounts } from "../src/services/gitea/gt";
import { forgeCli, noteGiteaCli, prWebUrl, repoWebUrl } from "../src/services/github/forge-cli";
import { fakeGitea, fakeGt, fakeTea, SERVER, TOKEN } from "./support/fake-gitea";

/**
 * The Gitea CLI behind a Gitea project's login (§9 Forges): `gt` (gitea-cli) when it is
 * installed, else `tea`. Its accounts are listed without tokens; one server's token is read at
 * runtime and only goes to that server; a 401 asks the CLI once more.
 */

// `GiteaAuth` records the CLI it finds for the briefs (module state other files share).
afterEach(() => noteGiteaCli("gt"));

describe("gt accounts", () => {
  it("keeps each instance's active account with a credential", () => {
    const stdout = JSON.stringify([
      { host: "https://git.example.com/", user: "ana", active: true, credential_available: true },
      { host: "https://git.example.com", user: "old", active: false, credential_available: true },
      { host: "https://other.test/git", user: "bo", active: true, credential_available: false },
      { host: "ftp://nope", user: "x", active: true, credential_available: true },
    ]);
    expect(parseGtAccounts(stdout)).toEqual([
      {
        name: "ana@https://git.example.com",
        url: "https://git.example.com",
        sshHost: null,
        user: "ana",
        isDefault: true,
      },
    ]);
    expect(parseGtAccounts("Error: no accounts")).toEqual([]);
  });
});

describe("GiteaAuth", () => {
  it("uses gt, asks for one server's token, and sends it only there", async () => {
    const gt = fakeGt();
    const gitea = fakeGitea();
    gitea.on("GET", "/user", { body: { login: "ana" } });
    const forges = new GiteaForges({ exec: gt.exec, fetch: gitea.fetch });
    expect(await forges.forge(SERVER).connection()).toEqual({
      connected: true,
      source: "gt",
      login: "ana",
      message: null,
    });
    const tokenCall = gt.calls.find((c) => c.args.includes("token"));
    expect(tokenCall?.args).toEqual([
      "--no-input",
      "auth",
      "token",
      "--host",
      SERVER,
      "--user",
      "ana",
    ]);
    expect(gitea.requests.map((r) => [r.url.origin, r.authorization])).toEqual([
      [SERVER, `token ${TOKEN}`],
    ]);
    expect(forgeCli("gitea").name).toBe("gt");
    expect(await forges.match(`${SERVER}/acme/app.git`)).toMatchObject({ owner: "acme" });
  });

  it("asks gt again once after a 401", async () => {
    const gitea = fakeGitea();
    gitea.on("GET", "/user", (req) =>
      req.authorization === "token new" ? { body: { login: "ana" } } : { status: 401 },
    );
    const forges = new GiteaForges({ exec: fakeGt(["old", "new"]).exec, fetch: gitea.fetch });
    expect((await forges.forge(SERVER).connection()).login).toBe("ana");
  });

  it("says how to log in with gt for a server it has no account on, and sends nothing", async () => {
    const gitea = fakeGitea();
    const forges = new GiteaForges({ exec: fakeGt().exec, fetch: gitea.fetch });
    const connection = await forges.forge("https://evil.example").connection();
    expect(connection.message).toBe(
      "No gt login for https://evil.example. Run `gt auth login --host https://evil.example --oauth`.",
    );
    expect(gitea.requests).toHaveLength(0);
  });

  it("prefers gt over tea when both are installed, and falls back to tea", async () => {
    const tea = fakeTea();
    const both = new GiteaAuth({ exec: fakeGt(["from-gt"], { tea }).exec });
    expect(await both.cli()).toBe("gt");
    expect((await both.token(SERVER))?.value).toBe("from-gt");
    expect(tea.calls).toHaveLength(0);

    const teaOnly = new GiteaAuth({ exec: fakeTea(["from-tea"]).exec });
    expect(await teaOnly.cli()).toBe("tea");
    expect((await teaOnly.token(SERVER))?.value).toBe("from-tea");
    expect(await teaOnly.loginCommand(SERVER)).toBe(`tea login add --url ${SERVER}`);
  });

  it("says to install the Gitea CLI when neither is there", async () => {
    const none: Exec = async () => ({
      code: null,
      stdout: "",
      stderr: "",
      notFound: true,
      timedOut: false,
      path: null,
    });
    noteGiteaCli("tea");
    const auth = new GiteaAuth({ exec: none });
    expect(await auth.cli()).toBeNull();
    // Briefs name `gt` again, not the CLI an earlier look found.
    expect(forgeCli("gitea").name).toBe("gt");
    expect(await auth.token(SERVER)).toBeNull();
    expect(auth.lastReason(SERVER)).toBe(
      `The Gitea CLI is not installed. Install gitea-cli (command \`gt\`), then run \`gt auth login --host ${SERVER} --oauth\`.`,
    );
    expect(await auth.loginCommand(SERVER)).toBe(`gt auth login --host ${SERVER} --oauth`);
  });
});

describe("links built without asking the forge", () => {
  it("go to the project's Gitea server, and to github.com for GitHub", () => {
    const gitea = {
      owner: "admin",
      repo: "klaudy",
      forge: "gitea" as const,
      serverUrl: `${SERVER}/`,
    };
    expect(repoWebUrl(gitea)).toBe(`${SERVER}/admin/klaudy`);
    expect(prWebUrl(gitea, 5)).toBe(`${SERVER}/admin/klaudy/pulls/5`);
    const github = { owner: "acme", repo: "app" };
    expect(repoWebUrl(github)).toBe("https://github.com/acme/app");
    expect(prWebUrl(github, 5)).toBe("https://github.com/acme/app/pull/5");
  });
});
