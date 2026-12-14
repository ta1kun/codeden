import type { ProjectDetection } from "@codeden/contracts";

// Fork (Gitea and Forgejo forge): the Gitea part of `detectProject` (detect.ts), which spreads
// `giteaDetection` into its result.

/** Finds the user's Gitea server (a Gitea CLI login) behind a remote URL (`GiteaForges.match`). */
export type GiteaMatcher = (
  remoteUrl: string,
) => Promise<{ owner: string; repo: string; serverUrl: string } | null>;

/**
 * The Gitea coordinates an `origin` on one of the user's Gitea servers suggests (`gitea`), or
 * nothing: without a matcher, without a remote, or for a GitHub remote (pass `remoteUrl` null).
 */
export async function giteaDetection(
  gitea: GiteaMatcher | undefined,
  remoteUrl: string | null,
  defaultBranch: string | null,
): Promise<Pick<ProjectDetection, "gitea">> {
  const found = remoteUrl && gitea ? await gitea(remoteUrl).catch(() => null) : null;
  if (!found || !remoteUrl) return {};
  return {
    gitea: {
      owner: found.owner,
      repo: found.repo,
      remoteUrl,
      defaultBranch: defaultBranch ?? "main",
      forge: "gitea",
      serverUrl: found.serverUrl,
    },
  };
}
