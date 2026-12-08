import type { FactoryItem, RawEventEnvelope } from "@codeden/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPrompt } from "../src/mcp/prompt";
import { issueSessionPrompt } from "../src/services/automations/triage-prompts";
import { reviewerPrompt } from "../src/services/factory/prompts";
import { revertedPrompt } from "../src/services/factory/prompts-revert";
import { noteGiteaCli } from "../src/services/github/forge-cli";
import { prFeedbackFor } from "../src/services/sessions/pr-feedback";

/**
 * What CodeDen tells agents to run follows the project's forge (§9 Forges): a Gitea project's
 * briefs name the installed Gitea CLI (`gt`, else `tea`) and plain git, never `gh`; GitHub
 * projects keep `gh`.
 */

const GH = /`gh\b|\bgh (pr|issue|run|api)\b/;
const session = {
  role: "agent" as const,
  startedBy: { kind: "user" as const },
  worktreePath: "/wt",
  autonomy: "auto" as const,
};
const item = {
  title: "Fix",
  type: "bug",
  pr: { number: 7, url: "u", state: "open", title: "Fix" },
  acceptanceCriteria: [],
} as unknown as FactoryItem;
const failedEvent = {
  type: "pr.checks_failed",
  payload: {
    pr: {
      number: 7,
      state: "open",
      headSha: "abc1234",
      mergeable: "mergeable",
      checks: { checks: [{ name: "ci", status: "completed", conclusion: "failure", url: null }] },
    },
  },
} as unknown as RawEventEnvelope;
const reverted = () =>
  revertedPrompt({
    branch: "main",
    prNumber: 7,
    mergeSha: "abcdef1234",
    failed: ["ci"],
    revertPr: null,
    revertSha: null,
    forge: "gitea",
  });
const issue = () =>
  issueSessionPrompt(
    { number: 3, url: "https://git.example.com/acme/app/issues/3", title: "Bug" },
    "",
    "gitea",
  );

// The Gitea CLI is module state other files share: set it, don't inherit it.
beforeEach(() => noteGiteaCli("gt"));
afterEach(() => noteGiteaCli("gt"));

describe("briefs on a Gitea project with gt", () => {
  it("name gt's commands and never gh", () => {
    const prompt = agentPrompt(session as never, { kind: "github", github: { forge: "gitea" } });
    expect(prompt).toContain("Gitea projects:");
    expect(prompt).toContain("`gt` CLI");
    expect(issue()).toContain("Resolve Gitea issue #3");
    expect(issue()).toContain("gt issue view 3 --comments");
    const review = reviewerPrompt(item, "", null, null, true, undefined, "gitea");
    expect(review).toContain("gt pr diff 7");
    expect(reverted()).toContain("gt run list --commit abcdef1234");
    const [feedback] = prFeedbackFor(failedEvent, [], "gitea");
    expect(feedback?.text).toContain("gt run logs <run-id> --failed");
    for (const text of [prompt, issue(), review, reverted(), feedback?.text ?? ""]) {
      expect(text).not.toMatch(GH);
    }
  });

  it("keep gh for GitHub projects", () => {
    expect(agentPrompt(session as never, { kind: "github" })).toContain("use the `gh` CLI");
    expect(reviewerPrompt(item, "", null, null, true)).toContain("gh pr diff 7");
    expect(prFeedbackFor(failedEvent)[0]?.text).toContain("gh run view");
  });
});

describe("briefs on a Gitea project with only tea", () => {
  it("name tea's commands", () => {
    noteGiteaCli("tea");
    const prompt = agentPrompt(session as never, { kind: "github", github: { forge: "gitea" } });
    expect(prompt).toContain("`tea` CLI");
    expect(issue()).toContain("tea issues 3 --comments");
    expect(reviewerPrompt(item, "", null, null, true, undefined, "gitea")).toContain(
      "git fetch origin pull/7/head",
    );
    expect(reverted()).toContain("tea actions runs");
    expect(prFeedbackFor(failedEvent, [], "gitea")[0]?.text).toContain("tea actions runs");
  });
});
