import type {
  Project,
  ProjectDetection,
  ProjectForgeResponse,
  SetupStatus,
} from "@codeden/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LocalRepositoryHint, loginServerOf } from "@/components/github/repository-hint";
import { createMockClient } from "@/lib/api/mock";
import { projects as fixtureProjects } from "@/lib/api/mock/fixtures/world";
import { renderWithClient } from "./utils";

/**
 * A local-only project whose `origin` isn't on GitHub (§9 Forges): the Repository tab says how to
 * use it instead of "no GitHub remote", and only the user's click picks Gitea.
 */

const local = { ...fixtureProjects.find((p) => p.id === "p-notes"), kind: "local" } as Project;
const ORIGIN = "https://git.taikun.cc/admin/klaudy.git";
const gitea = {
  owner: "admin",
  repo: "klaudy",
  remoteUrl: ORIGIN,
  defaultBranch: "main",
  forge: "gitea" as const,
  serverUrl: "https://git.taikun.cc",
};
const detection = (patch: Partial<ProjectDetection>): ProjectDetection => ({
  isGitRepo: true,
  gitRoot: "/work/klaudy",
  remoteUrl: ORIGIN,
  github: null,
  defaultBranch: "main",
  currentBranch: "main",
  packageManager: null,
  suggestedSetupCommands: [],
  ...patch,
});

/** `cli`: the Gitea CLI the setup check found (null: none installed). */
function setup(detected: ProjectDetection | null, cli: "gt" | "tea" | null = "gt") {
  const client = createMockClient();
  const forge: ProjectForgeResponse = {
    current: "none",
    suggested: detected?.gitea ? "gitea" : "none",
    detected,
  };
  client.projectForge = vi.fn(async () => forge);
  client.setProjectForge = vi.fn(async () => ({ project: local, detected }));
  const status = {
    checks: [
      {
        id: "tea",
        installed: cli !== null,
        executablePath: cli ? `/usr/bin/${cli}` : null,
        fix: { kind: "install", command: "brew install gitea-cli" },
      },
    ],
  } as unknown as SetupStatus;
  client.getSetupStatus = vi.fn(async () => status);
  renderWithClient(<LocalRepositoryHint project={local} />, client, { withRouter: true });
  return client;
}

describe("LocalRepositoryHint", () => {
  it("offers Gitea when origin is on a server the CLI login knows, and saves on click", async () => {
    const client = setup(detection({ gitea }));
    expect(await screen.findByText("This repository is on https://git.taikun.cc")).toBeTruthy();
    expect(client.setProjectForge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use Gitea / Forgejo" }));
    await waitFor(() => expect(client.setProjectForge).toHaveBeenCalledWith(local.id, "gitea"));
    expect(screen.getByRole("link", { name: "Settings → Repository host" })).toBeTruthy();
  });

  it("gives gt's login commands, says the CLI is missing, and checks again", async () => {
    setup(detection({}), null);
    expect(
      await screen.findByText("gt auth login --host https://git.taikun.cc --oauth"),
    ).toBeTruthy();
    expect(
      screen.getByText("gt auth login --host https://git.taikun.cc --with-token < token-file"),
    ).toBeTruthy();
    expect(screen.getByTestId("gitea-cli-missing").textContent).toContain("gitea-cli");
    expect(screen.getByTestId("check-remote")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Gitea / Forgejo" })).toBeNull();
    expect(screen.getByRole("link", { name: "Settings → Repository host" })).toBeTruthy();
  });

  it("gives tea's command when tea is the CLI installed", async () => {
    setup(detection({}), "tea");
    expect(await screen.findByText("tea login add --url https://git.taikun.cc")).toBeTruthy();
    expect(screen.queryByText(/gt auth login/)).toBeNull();
    expect(screen.queryByTestId("gitea-cli-missing")).toBeNull();
  });

  it("keeps the local-only placeholder without an origin or with a GitHub one", async () => {
    setup(detection({ remoteUrl: null }));
    expect(await screen.findByText("Local-only project")).toBeTruthy();
    expect(screen.queryByTestId("repository-hint")).toBeNull();
  });

  it("builds the login URL from origin, sub-path and ssh included", () => {
    expect(loginServerOf("https://example.com:8443/git/acme/app.git")).toBe(
      "https://example.com:8443/git",
    );
    expect(loginServerOf("git@git.taikun.cc:admin/klaudy.git")).toBe("https://git.taikun.cc");
    expect(loginServerOf("ssh://git@git.taikun.cc:2222/admin/klaudy.git")).toBe(
      "https://git.taikun.cc",
    );
  });
});
