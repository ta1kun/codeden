import { pullRequestCommands } from "@codeden/providers";
import { describe, expect, it } from "vitest";
import type { FetchedPr } from "../src/services/github/graphql";
import { openingSession } from "../src/services/github/pr-origin";
import type { GithubStore } from "../src/services/github/store";

/** PRs an agent opened with `gt` or `tea` on a Gitea project (§9 "Session linkage"). */

const url = "https://git.example.com/acme/app/pulls/7";

/** The session found for PR 7 when session `s1` ran `command` as the PR was created. */
function sessionFor(command: string, text = "") {
  const store = {
    projectSessions: () => [
      { id: "s1", role: "agent", startedBy: { kind: "user" }, createdAt: "2026-12-01T09:00:00Z" },
    ],
    commandsDuring: () => [{ sessionId: "s1", item: { command, output: { text } } }],
  } as unknown as GithubStore;
  const node = {
    url,
    state: "OPEN",
    author: { login: "ana" },
    createdAt: "2026-12-01T10:00:00Z",
    headRefName: "own-name",
  };
  return openingSession(store, "p", { node, viewer: "ana" } as unknown as FetchedPr);
}

describe("PRs opened with a Gitea CLI", () => {
  it.each<[command: string, text?: string]>([
    ["gt pr create --head own-name --yes"],
    ["gt -R acme/app pr new -H own-name"],
    ["tea pulls c -r acme/app -R origin --head own-name"],
    ["gt pr create --fill", `${url}\n`],
    ["gt api repos/acme/app/pulls -f head=own-name -f base=main"],
    ["tea api -X POST /api/v1/repos/acme/app/pulls -d '{}'", `{"html_url":"${url}"}`],
  ])("links %s", (command, text) => {
    expect(sessionFor(command, text)).toBe("s1");
  });

  it.each([
    "gt pr view 7",
    "tea pr 7",
    "tea pr ls",
    "gt api repos/acme/app/pulls",
    "gt pr create -R acme/other --head own-name",
    "tea pr create -r acme/other --head own-name",
  ])("doesn't link %s", (command) => {
    expect(sessionFor(command, url)).toBeNull();
  });

  it("reads gh's own flags as before", () => {
    expect(pullRequestCommands("gh pr create -R acme/app -H ana:x")).toEqual([
      { head: "x", repo: "acme/app" },
    ]);
  });
});
