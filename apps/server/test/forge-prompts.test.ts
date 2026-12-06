import type { FactoryItem, RawEventEnvelope } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { agentPrompt } from "../src/mcp/prompt";
import { issueSessionPrompt } from "../src/services/automations/triage-prompts";
import { reviewerPrompt } from "../src/services/factory/prompts";
import { revertedPrompt } from "../src/services/factory/prompts-revert";
import { prFeedbackFor } from "../src/services/sessions/pr-feedback";

/**
 * What CodeDen tells agents to run follows the project's forge (§9 Forges): a Gitea project's
 * briefs name `tea` (and plain git), never `gh`; GitHub projects keep `gh`.
 */

const GH = /`gh\b|\bgh (pr|issue|run|api)\b/;

describe("briefs on a Gitea project", () => {
  it("the agent's system prompt names tea and the missing evidence branch", () => {
    const session = {
      role: "agent" as const,
      startedBy: { kind: "user" as const },
      worktreePath: "/wt",
      autonomy: "auto" as const,
    };
    const gitea = agentPrompt(session as never, { kind: "github", github: { forge: "gitea" } });
    expect(gitea).toContain("Gitea projects:");
    expect(gitea).toContain("`tea` CLI");
    expect(gitea).not.toMatch(GH);
    const github = agentPrompt(session as never, { kind: "github" });
    expect(github).toContain("use the `gh` CLI");
  });

  it("the issue, reviewer and revert briefs use tea and git", () => {
    const issue = issueSessionPrompt(
      { number: 3, url: "https://git.example.com/acme/app/issues/3", title: "Bug" },
      "",
      "gitea",
    );
    expect(issue).toContain("Resolve Gitea issue #3");
    expect(issue).toContain("tea issues 3 --comments");
    expect(issue).not.toMatch(GH);

    const item = {
      title: "Fix",
      type: "bug",
      pr: { number: 7, url: "u", state: "open", title: "Fix" },
      acceptanceCriteria: [],
    } as unknown as FactoryItem;
    const review = reviewerPrompt(item, "", null, null, true, undefined, "gitea");
    expect(review).toContain("git fetch origin pull/7/head");
    expect(review).not.toMatch(GH);
    expect(reviewerPrompt(item, "", null, null, true)).toContain("gh pr diff 7");

    const reverted = revertedPrompt({
      branch: "main",
      prNumber: 7,
      mergeSha: "abcdef1234",
      failed: ["ci"],
      revertPr: null,
      revertSha: null,
      forge: "gitea",
    });
    expect(reverted).toContain("tea actions runs");
    expect(reverted).not.toMatch(GH);
  });

  it("PR feedback points at tea", () => {
    const event = {
      type: "pr.checks_failed",
      payload: {
        pr: {
          number: 7,
          state: "open",
          headSha: "abc1234",
          mergeable: "mergeable",
          checks: {
            checks: [{ name: "ci", status: "completed", conclusion: "failure", url: null }],
          },
        },
      },
    } as unknown as RawEventEnvelope;
    const [gitea] = prFeedbackFor(event, [], "gitea");
    expect(gitea?.text).toContain("tea actions runs");
    expect(gitea?.text).not.toMatch(GH);
    expect(prFeedbackFor(event)[0]?.text).toContain("gh run view");
  });
});
