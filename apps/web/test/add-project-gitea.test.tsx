import type {
  CreateProjectResponse,
  GiteaServersResponse,
  ProjectDetection,
} from "@codeden/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectSourcePicker } from "@/components/setup/add-project-dialog";
import { createMockClient } from "@/lib/api/mock";
import { projects as fixtureProjects } from "@/lib/api/mock/fixtures/world";
import { cloneUrlFor, forgeHost } from "@/lib/forge-host";
import { renderWithClient } from "./utils";

/**
 * The Add a project dialog with Gitea (§9 Forges): with a Gitea CLI login the clone card offers
 * the logged-in servers and a folder whose origin is on one is added on Gitea (the user's own
 * choice, which they can turn off); without one it looks as it always did.
 */

const SERVER = "https://git.taikun.cc";

vi.mock("@/lib/platform", async (original) => {
  const real = await original<typeof import("@/lib/platform")>();
  return {
    ...real,
    platform: {
      ...real.platform,
      capabilities: { ...real.platform.capabilities, folderPicker: true },
    },
  };
});
vi.mock("@/components/setup/native-folder-field", () => ({
  NativeFolderField: ({ onChange }: { onChange: (v: string) => void }) => (
    <button type="button" onClick={() => onChange("/work/klaudy")}>
      Pick folder
    </button>
  ),
}));

function setup(servers: GiteaServersResponse["servers"], detected?: Partial<ProjectDetection>) {
  const client = createMockClient();
  client.giteaServers = vi.fn(async () => ({
    cli: servers.length ? ("gt" as const) : null,
    servers,
  }));
  client.detectFolder = vi.fn(async () => ({
    isGitRepo: true,
    gitRoot: "/work/klaudy",
    remoteUrl: `${SERVER}/admin/klaudy.git`,
    github: null,
    defaultBranch: "main",
    currentBranch: "main",
    packageManager: null,
    suggestedSetupCommands: [],
    ...detected,
  }));
  const project = fixtureProjects[0];
  client.createProject = vi.fn(
    async () =>
      ({ project, detected: { ...(detected ?? {}) } }) as unknown as CreateProjectResponse,
  );
  renderWithClient(<ProjectSourcePicker onCreated={() => {}} />, client);
  return client;
}

describe("the clone card", () => {
  it("reads as it always did without a Gitea login", async () => {
    const client = setup([]);
    await waitFor(() => expect(client.giteaServers).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Clone from GitHub"));
    expect(screen.getByPlaceholderText("https://github.com/owner/repo")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Host" })).toBeNull();
  });

  it("offers the logged-in server, and clones from it onto Gitea", async () => {
    const client = setup([{ url: SERVER, user: "admin" }]);
    fireEvent.click(await screen.findByText("Clone a repository"));
    const host = screen.getByRole("combobox", { name: "Host" });
    expect(host).toBeTruthy();
    fireEvent.click(host);
    fireEvent.click(await screen.findByRole("option", { name: "Gitea · git.taikun.cc" }));
    const input = screen.getByPlaceholderText(`${SERVER}/owner/repo`);
    fireEvent.change(input, { target: { value: "admin/klaudy" } });
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() =>
      expect(client.createProject).toHaveBeenCalledWith({
        source: { type: "clone", url: `${SERVER}/admin/klaudy.git` },
        forge: "gitea",
      }),
    );
  });

  it("lists one entry per logged-in server", async () => {
    setup([
      { url: SERVER, user: "admin" },
      { url: "https://code.example.org/git", user: "ana" },
    ]);
    fireEvent.click(await screen.findByText("Clone a repository"));
    fireEvent.click(screen.getByRole("combobox", { name: "Host" }));
    expect(await screen.findByRole("option", { name: "Gitea · git.taikun.cc" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Gitea · code.example.org/git" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "GitHub" })).toBeTruthy();
  });
});

describe("the local folder", () => {
  it("adds a folder whose origin is on a logged-in server on Gitea, unless turned off", async () => {
    const client = setup([{ url: SERVER, user: "admin" }], {
      gitea: {
        owner: "admin",
        repo: "klaudy",
        remoteUrl: `${SERVER}/admin/klaudy.git`,
        defaultBranch: "main",
        forge: "gitea",
        serverUrl: SERVER,
      },
    });
    fireEvent.click(await screen.findByText("Pick folder"));
    expect((await screen.findByTestId("folder-on-gitea")).textContent).toContain(SERVER);
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() =>
      expect(client.createProject).toHaveBeenLastCalledWith({
        source: { type: "local", path: "/work/klaudy" },
        forge: "gitea",
      }),
    );
    fireEvent.click(screen.getByRole("switch", { name: "Use Gitea / Forgejo" }));
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() =>
      expect(client.createProject).toHaveBeenLastCalledWith({
        source: { type: "local", path: "/work/klaudy" },
      }),
    );
  });

  it("says nothing about Gitea without a login", async () => {
    const client = setup([]);
    fireEvent.click(await screen.findByText("Pick folder"));
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() =>
      expect(client.createProject).toHaveBeenCalledWith({
        source: { type: "local", path: "/work/klaudy" },
      }),
    );
    expect(screen.queryByTestId("folder-on-gitea")).toBeNull();
    expect(client.detectFolder).not.toHaveBeenCalled();
  });
});

describe("cloneUrlFor", () => {
  const gitea = { kind: "gitea" as const, server: SERVER };
  it("accepts https, ssh and owner/repo on the chosen Gitea server only", () => {
    expect(cloneUrlFor(`${SERVER}/admin/klaudy.git`, gitea)).toBe(`${SERVER}/admin/klaudy.git`);
    expect(cloneUrlFor("git@git.taikun.cc:admin/klaudy.git", gitea)).toBe(
      "git@git.taikun.cc:admin/klaudy.git",
    );
    expect(cloneUrlFor("ssh://git@git.taikun.cc:2222/admin/klaudy.git", gitea)).not.toBeNull();
    expect(cloneUrlFor("admin/klaudy", gitea)).toBe(`${SERVER}/admin/klaudy.git`);
    for (const bad of [
      "https://github.com/admin/klaudy",
      "https://git.taikun.cc.evil.test/admin/klaudy",
      `${SERVER}/admin`,
      `${SERVER}/a/b/c`,
      "git@github.com:admin/klaudy.git",
      "--upload-pack=x",
      "",
    ]) {
      expect(cloneUrlFor(bad, gitea), bad).toBeNull();
    }
  });

  it("keeps GitHub's rules for GitHub, and honours a sub-path server", () => {
    expect(cloneUrlFor("https://github.com/acme/app", { kind: "github" })).not.toBeNull();
    expect(cloneUrlFor("acme/app", { kind: "github" })).toBe("https://github.com/acme/app.git");
    expect(cloneUrlFor(`${SERVER}/admin/klaudy`, { kind: "github" })).toBeNull();
    const sub = { kind: "gitea" as const, server: "https://example.org/git" };
    expect(cloneUrlFor("https://example.org/git/acme/app.git", sub)).not.toBeNull();
    expect(cloneUrlFor("https://example.org/acme/app.git", sub)).toBeNull();
  });
});

describe("forgeHost", () => {
  it("builds Gitea links on the project's server and GitHub links on github.com", () => {
    const gitea = forgeHost({
      kind: "github",
      github: {
        owner: "admin",
        repo: "klaudy",
        remoteUrl: "x",
        defaultBranch: "main",
        forge: "gitea",
        serverUrl: `${SERVER}/`,
      },
    });
    expect(gitea?.name).toBe("Gitea");
    expect(gitea?.issueUrl(3)).toBe(`${SERVER}/admin/klaudy/issues/3`);
    expect(gitea?.prUrl(5)).toBe(`${SERVER}/admin/klaudy/pulls/5`);
    expect(gitea?.commitUrl("abc")).toBe(`${SERVER}/admin/klaudy/commit/abc`);
    expect(gitea?.branchUrl("codeden/fix x")).toBe(
      `${SERVER}/admin/klaudy/src/branch/codeden/fix%20x`,
    );
    const github = forgeHost({
      kind: "github",
      github: { owner: "acme", repo: "app", remoteUrl: "x", defaultBranch: "main" },
    });
    expect(github?.prUrl(5)).toBe("https://github.com/acme/app/pull/5");
    expect(github?.branchUrl("main")).toBe("https://github.com/acme/app/tree/main");
    expect(forgeHost({ kind: "local" })).toBeNull();
  });
});
