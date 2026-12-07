import type { Project } from "@codeden/contracts";

/**
 * A project's repository host for wording and links (§9 Forges): GitHub, or the Gitea server the
 * user picked. Null for local-only projects. Its URLs follow each host's web paths.
 */
export interface ForgeHost {
  /** "GitHub" or "Gitea". */
  name: "GitHub" | "Gitea";
  /** The repository's web page. */
  repoUrl: string;
  issueUrl(number: number): string;
  prUrl(number: number): string;
  commitUrl(sha: string): string;
  branchUrl(branch: string): string;
}

export function forgeHost(
  project: Pick<Project, "kind"> & Partial<Pick<Extract<Project, { kind: "github" }>, "github">>,
): ForgeHost | null {
  if (project.kind !== "github" || !project.github) return null;
  const { owner, repo, forge, serverUrl } = project.github;
  const gitea = forge === "gitea" && Boolean(serverUrl);
  const repoUrl = gitea
    ? `${(serverUrl as string).replace(/\/+$/, "")}/${owner}/${repo}`
    : `https://github.com/${owner}/${repo}`;
  const branch = (b: string) => b.split("/").map(encodeURIComponent).join("/");
  return {
    name: gitea ? "Gitea" : "GitHub",
    repoUrl,
    issueUrl: (n) => `${repoUrl}/issues/${n}`,
    prUrl: (n) => `${repoUrl}/${gitea ? "pulls" : "pull"}/${n}`,
    commitUrl: (sha) => `${repoUrl}/commit/${sha}`,
    branchUrl: (b) => `${repoUrl}/${gitea ? "src/branch" : "tree"}/${branch(b)}`,
  };
}

/** The host's name for a project, or "GitHub" when it has none (wording that names one). */
export function hostName(project: Parameters<typeof forgeHost>[0] | null | undefined): string {
  return (project && forgeHost(project)?.name) ?? "GitHub";
}

/** The host of an issue or PR link from the forge: GitHub for github.com, else Gitea. */
export function hostOfUrl(url: string): "GitHub" | "Gitea" {
  return /^https:\/\/github\.com\//i.test(url) ? "GitHub" : "Gitea";
}

/** Where a clone comes from in the Add a project dialog: GitHub, or a logged-in Gitea server. */
export type CloneHost = { kind: "github" } | { kind: "gitea"; server: string };

/**
 * The URL to clone for what the user typed, or null when it isn't a repository on `host`:
 * https and ssh URLs on that host, or `owner/repo` (expanded to an https URL there).
 */
export function cloneUrlFor(input: string, host: CloneHost): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value) || value.startsWith("-")) return null;
  if (/^[\w.-]+\/[\w.-]+$/.test(value)) {
    const base = host.kind === "gitea" ? host.server.replace(/\/+$/, "") : "https://github.com";
    return `${base}/${value.replace(/\.git$/i, "")}.git`;
  }
  if (host.kind === "github") {
    return /^(https:\/\/|git@)github\.com[:/].+\/.+$/.test(value) ? value : null;
  }
  let server: URL;
  try {
    server = new URL(host.server);
  } catch {
    return null;
  }
  const hostname = server.hostname.toLowerCase();
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      const base = server.pathname.replace(/\/+$/, "");
      const inside = url.pathname.startsWith(`${base}/`) || base === "";
      const parts = url.pathname.slice(base.length).split("/").filter(Boolean);
      return url.host.toLowerCase() === server.host.toLowerCase() && inside && parts.length === 2
        ? value
        : null;
    } catch {
      return null;
    }
  }
  const ssh = /^(?:ssh:\/\/)?(?:[^@/\s]+@)?([^:/\s]+)(?::\d+)?[:/](.+)$/.exec(value);
  if (!ssh?.[1] || !ssh[2]) return null;
  const segments = ssh[2].split("/").filter(Boolean);
  return ssh[1].toLowerCase() === hostname && segments.length >= 2 ? value : null;
}
