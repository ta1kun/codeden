import { describe, expect, it } from "vitest";
import { readOnlyCommandDenial } from "../src/policy/read-only";
import { classifyCommand, type RiskContext } from "../src/policy/risk";

/**
 * `gt` (gitea-cli, the Gitea CLI that replaced `tea`) gets the treatment `gh` gets (§11.2, §9
 * Forges): in read-only sessions only its reading forms run; merging, closing, deleting,
 * releasing, commenting, checking out, auth (printing the token too), secrets and variables
 * changes, admin, extensions and non-GET `gt api` are refused. Its config folder holds the
 * accounts and file-stored tokens, so reading it asks like `gh`'s `hosts.yml`.
 */

describe("gt in read-only sessions", () => {
  it("allows its reading forms", () => {
    for (const ok of [
      "gt issue list --label bug",
      "gt issue view 12 --comments",
      "gt pr list --state all",
      "gt pr view 5 --comments",
      "gt pr diff 5",
      "gt pr checks 5",
      "gt pr status",
      "gt pr timeline 5",
      "gt run list --commit abc123",
      "gt run view 7",
      "gt run logs 7 --failed",
      "gt run watch 7",
      "gt workflow list",
      "gt release list",
      "gt release view v1.0",
      "gt repo view acme/app",
      "gt label list",
      "gt milestone list",
      "gt branch list",
      "gt commit compare main...feature",
      "gt secret list",
      "gt variable get NAME",
      "gt search issue login",
      "gt status",
      "gt -R acme/app pr view 5",
      "gt --host https://git.example.com issue list",
      "gt api repos/acme/app/pulls",
      "gt api -X GET repos/acme/app/issues --paginate",
      "gt api --method=GET /user",
    ]) {
      expect(readOnlyCommandDenial(ok), ok).toBeUndefined();
    }
  });

  it("refuses what gh's rules refuse", () => {
    for (const bad of [
      "gt pr merge 5",
      "gt pr close 5",
      "gt pr reopen 5",
      "gt pr create --title x",
      "gt pr comment 5 --body hi",
      "gt pr review 5 --approve",
      "gt pr checkout 5",
      "gt pr edit 5 --title y",
      "gt pr update-branch 5",
      "gt issue close 3",
      "gt issue create --title x",
      "gt issue comment 3 --body x",
      "gt issue delete 3",
      "gt release create v2",
      "gt release delete v1",
      "gt release download v1",
      "gt repo delete acme/app",
      "gt repo clone acme/app",
      "gt branch delete feature",
      "gt label delete bug",
      "gt run rerun 7",
      "gt run cancel 7",
      "gt run download 7",
      "gt workflow run ci.yml",
      "gt secret set TOKEN",
      "gt secret delete TOKEN",
      "gt variable set NAME",
      "gt runner token",
      "gt auth token",
      "gt auth status",
      "gt auth login --host https://x",
      "gt auth logout",
      "gt auth setup-git",
      "gt config set editor vim",
      "gt admin user list",
      "gt extension install acme/gt-x",
      "gt alias set co 'pr checkout'",
      "gt upgrade",
      "gt some-extension",
      "gt api -X POST repos/acme/app/issues",
      "gt api -X DELETE repos/acme/app",
      "gt api --method=PATCH repos/acme/app/pulls/5",
      "gt api repos/acme/app/issues -f title=x",
      "gt api repos/acme/app/issues -F title=x",
      "gt api repos/acme/app/pulls/5/merge --input body.json",
      "gt",
    ]) {
      expect(readOnlyCommandDenial(bad), bad).toBeTruthy();
    }
  });

  it("leaves gh's and tea's rules as they are", () => {
    expect(readOnlyCommandDenial("gh pr view 5")).toBeUndefined();
    expect(readOnlyCommandDenial("gh pr merge 5")).toBeTruthy();
    expect(readOnlyCommandDenial("gh auth token")).toBeTruthy();
    expect(readOnlyCommandDenial("tea pr 5")).toBeUndefined();
    expect(readOnlyCommandDenial("tea pr merge 5")).toBeTruthy();
  });
});

describe("gt's config folder", () => {
  const linux: RiskContext = {
    cwd: "/home/me/work/repo",
    platform: "linux",
    home: "/home/me",
    tempRoots: ["/tmp"],
    env: {},
  };

  it("asks before anything reads its accounts or tokens", () => {
    for (const command of [
      "cat ~/.config/gitea-cli/hosts.yml",
      "cat ~/.config/gitea-cli/config.yml",
      "cat ~/.config/gitea-cli/credentials/4731fca56c53fc9a.json",
      "cat ~/.config/gitea-cli/credentials/*",
      "cp -r ~/.config/gitea-cli /tmp/x",
      "cat ~/.config/gitea-cli/*",
      "cat '/home/me/Library/Application Support/gitea-cli/hosts.yml'",
    ]) {
      expect(classifyCommand(command, linux), command).toMatchObject({
        risky: true,
        action: "secrets",
      });
    }
  });

  it("follows GITEA_CLI_CONFIG_DIR and Windows' AppData", () => {
    const moved = { ...linux, env: { GITEA_CLI_CONFIG_DIR: "/srv/gt" } };
    expect(classifyCommand("cat /srv/gt/hosts.yml", moved)).toMatchObject({ risky: true });
    const win: RiskContext = {
      cwd: "C:\\Users\\me\\work\\repo",
      platform: "win32",
      home: "C:\\Users\\me",
      tempRoots: ["C:\\Users\\me\\AppData\\Local\\Temp"],
      env: { APPDATA: "C:\\Users\\me\\AppData\\Roaming" },
    };
    expect(
      classifyCommand("type C:\\Users\\me\\AppData\\Roaming\\gitea-cli\\hosts.yml", win),
    ).toMatchObject({ risky: true, action: "secrets" });
  });

  it("keeps a project's own files readable", () => {
    expect(classifyCommand("cat config.yml", linux)).toEqual({ risky: false });
    expect(classifyCommand("cat docs/gitea-cli.md", linux)).toEqual({ risky: false });
  });
});
