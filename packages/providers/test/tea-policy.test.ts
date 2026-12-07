import { describe, expect, it } from "vitest";
import { readOnlyCommandDenial } from "../src/policy/read-only";
import { classifyCommand, type RiskContext } from "../src/policy/risk";

/**
 * The Gitea CLI (`tea`) gets the treatment `gh` gets (§11.2, §9 Forges): in read-only sessions
 * only its reading forms run (listing, showing, GET through `tea api`); merging, closing,
 * deleting, releasing, commenting, checking out and logging in are refused. Its login file holds
 * the user's Gitea tokens, so reading it asks like `gh`'s `hosts.yml`.
 */

describe("tea in read-only sessions", () => {
  it("allows its reading forms", () => {
    for (const ok of [
      "tea issues",
      "tea issues 12",
      "tea issues 12 --comments",
      "tea issue list --state closed",
      "tea i ls -o json",
      "tea pr",
      "tea pr 5",
      "tea pulls 5 --comments",
      "tea pr ls --state all",
      "tea pr review-comments 5",
      "tea labels",
      "tea labels ls",
      "tea releases",
      "tea releases assets list v1.0",
      "tea repos search codeden",
      "tea branches ls",
      "tea actions runs list",
      "tea actions runs logs 7",
      "tea actions workflows list",
      "tea comments list 5",
      "tea notifications ls",
      "tea whoami",
      "tea -R origin pr 5",
      "tea api /repos/o/r/pulls",
      "tea api -X GET /repos/o/r/issues",
      "tea api --method=GET /user",
    ]) {
      expect(readOnlyCommandDenial(ok), ok).toBeUndefined();
    }
  });

  it("refuses what changes something: the same actions as gh", () => {
    for (const bad of [
      "tea pr merge 5",
      "tea pr m 5",
      "tea pr close 5",
      "tea pr reopen 5",
      "tea pr create --title x",
      "tea pr approve 5",
      "tea pr reject 5",
      "tea pr checkout 5",
      "tea pr clean",
      "tea issues close 3",
      "tea issues open 3",
      "tea issues create --title x",
      "tea issues edit 3 --title y",
      "tea comment 3 looks-good",
      "tea comments add 3 x",
      "tea labels delete 4",
      "tea releases create --tag v2",
      "tea releases delete v1",
      "tea r rm v1",
      "tea releases assets delete v1 a.zip",
      "tea repos delete o/r",
      "tea repos create --name x",
      "tea branches protect main",
      "tea milestones close v1",
      "tea milestones issues add v1 3",
      "tea actions runs delete 7",
      "tea actions secrets create X",
      "tea actions workflows dispatch ci.yml",
      "tea notifications read 1",
      "tea webhooks create https://x",
      "tea login add",
      "tea login helper get",
      "tea logout",
      "tea clone o/r",
      "tea open 5",
      "tea admin users list",
      "tea api -X POST /repos/o/r/issues",
      "tea api -X DELETE /repos/o/r",
      "tea api --method=PATCH /repos/o/r/pulls/5",
      "tea api /repos/o/r/issues -f title=x",
      "tea api /repos/o/r/issues -F title=x",
      "tea api /repos/o/r/pulls/5/merge -d @body.json",
      "tea",
      "tea unknown-group",
    ]) {
      expect(readOnlyCommandDenial(bad), bad).toBeTruthy();
    }
  });

  it("leaves gh's rules as they are", () => {
    expect(readOnlyCommandDenial("gh pr view 5")).toBeUndefined();
    expect(readOnlyCommandDenial("gh pr merge 5")).toBeTruthy();
    expect(readOnlyCommandDenial("gh api -X POST repos/o/r/issues")).toBeTruthy();
  });
});

describe("tea's login file", () => {
  const ctx: RiskContext = {
    cwd: "/home/me/work/repo",
    platform: "linux",
    home: "/home/me",
    tempRoots: ["/tmp"],
    env: {},
  };

  it("asks before anything reads it", () => {
    for (const command of [
      "cat ~/.config/tea/config.yml",
      "cat /home/me/.config/tea/config.yml",
      "cp ~/.config/tea/config.yml /tmp/x",
      "cat ~/.tea/tea.yml",
      "cat ~/.config/tea/*",
    ]) {
      expect(classifyCommand(command, ctx), command).toMatchObject({
        risky: true,
        action: "secrets",
      });
    }
  });

  it("keeps a project's own config.yml readable", () => {
    expect(classifyCommand("cat config.yml", ctx)).toEqual({ risky: false });
    expect(classifyCommand("cat src/tea/notes.md", ctx)).toEqual({ risky: false });
  });
});
