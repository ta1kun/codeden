import type { GitHubRepo } from "@codeden/contracts";
import { ServiceError } from "../errors";
import type { GiteaClient } from "./client";

/**
 * Gitea labels by name. Gitea's issue APIs take label ids (older servers accept no names), so
 * names are looked up among the repository's labels, then its organization's.
 */

interface GiteaLabel {
  id: number;
  name: string;
}

const repoPath = (repo: GitHubRepo) =>
  `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;

/** Label ids by lower-cased name; a repository label wins over an organization's. */
export async function labelIds(
  client: GiteaClient,
  repo: GitHubRepo,
): Promise<Map<string, number>> {
  const own = await client.paginate<GiteaLabel>(`${repoPath(repo)}/labels`);
  let org: GiteaLabel[] = [];
  try {
    org = await client.paginate<GiteaLabel>(`/orgs/${encodeURIComponent(repo.owner)}/labels`);
  } catch (error) {
    // A user's repository has no organization labels.
    if (!(error instanceof ServiceError && error.code === "github_not_found")) throw error;
  }
  const out = new Map<string, number>();
  for (const label of [...own, ...org]) {
    const key = label.name.toLowerCase();
    if (!out.has(key)) out.set(key, label.id);
  }
  return out;
}

/** The ids of `names`, creating repository labels that don't exist yet (as GitHub does). */
export async function ensureLabelIds(
  client: GiteaClient,
  repo: GitHubRepo,
  names: string[],
): Promise<number[]> {
  const known = await labelIds(client, repo);
  const ids: number[] = [];
  for (const name of names) {
    let id = known.get(name.toLowerCase());
    if (id === undefined) {
      const created = await client.request<GiteaLabel>(`${repoPath(repo)}/labels`, {
        method: "POST",
        body: { name, color: "#ededed" },
      });
      id = created.id;
      known.set(name.toLowerCase(), id);
    }
    ids.push(id);
  }
  return ids;
}
