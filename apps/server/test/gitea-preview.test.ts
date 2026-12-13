import type { Project } from "@codeden/contracts";
import { expect, it } from "vitest";
import { Checkout } from "../src/services/preview/checkout";

/**
 * The merged-app preview on a Gitea project (§9 Forges): `origin` must still name the project's
 * repository (any host or sub-path), then it is fetched with the project's own git credentials.
 */

const project = {
  id: "p1",
  kind: "github",
  path: "work",
  autonomyMode: "software_factory",
  archivedAt: null,
  remoteWarning: null,
  github: {
    owner: "acme",
    repo: "app",
    remoteUrl: "https://git.example.com/git/acme/app.git",
    defaultBranch: "main",
    forge: "gitea",
    serverUrl: "https://git.example.com/git",
  },
} as unknown as Project;

function checkout(origin: string) {
  const ops: string[] = [];
  const preview = new Checkout("home", async (_cmd, args) => {
    const op = args[4] ?? "";
    ops.push(op);
    return {
      stdout: op === "remote" ? origin : op === "rev-parse" ? "sha1" : "",
      stderr: "",
      code: 0,
      timedOut: false,
      notFound: false,
      path: null,
    };
  });
  return { preview, ops };
}

it.each(["https://git.example.com/git/acme/app.git", "git@git.example.com:acme/app.git"])(
  "fetches a Gitea origin that names the project's repository (%s)",
  async (origin) => {
    const { preview, ops } = checkout(origin);
    expect(await preview.fetch(project)).toMatchObject({ sha: "sha1", branch: "main" });
    expect(ops).toContain("fetch");
  },
);

it("refuses a Gitea origin that names another repository, before fetching", async () => {
  const { preview, ops } = checkout("https://git.example.com/git/acme/other.git");
  await expect(preview.fetch(project)).rejects.toThrow("no longer matches this Gitea repository");
  expect(ops).not.toContain("fetch");
});
