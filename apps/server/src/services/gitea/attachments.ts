import type { GitHubRepo } from "@codeden/contracts";
import { errorMessage, ServiceError } from "../errors";
import type { GiteaClient } from "./client";

/**
 * Evidence files on Gitea (§9 Forges): uploaded as attachments of the evidence comment itself
 * (`POST …/issues/comments/{id}/assets`), so they follow the repository's permissions and need
 * no branch. A file the server refuses (attachments turned off, a type it doesn't allow, too
 * large) comes back with the server's reason, never as a failed step.
 */

const path = (repo: GitHubRepo, rest: string) =>
  `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}${rest}`;

export async function attachToComment(
  client: GiteaClient,
  repo: GitHubRepo,
  commentId: number,
  file: { name: string; bytes: Buffer },
): Promise<{ url: string } | { refused: string }> {
  const form = new FormData();
  form.append("attachment", new Blob([new Uint8Array(file.bytes)]), file.name);
  try {
    const res = await client.request<{ browser_download_url?: string } | null>(
      path(repo, `/issues/comments/${commentId}/assets`),
      { method: "POST", query: { name: file.name }, form },
    );
    const url = res?.browser_download_url;
    return url ? { url } : { refused: "the server returned no link for it" };
  } catch (error) {
    if (!(error instanceof ServiceError)) return { refused: errorMessage(error) };
    // Not connected or rate limited: the comment can't be finished either, so it surfaces.
    if (error.code === "github_not_connected" || error.code === "github_rate_limited") throw error;
    return { refused: refusalReason(error) };
  }
}

/** Gitea's answer in a few words, for the comment and the tool's result. */
function refusalReason(error: ServiceError): string {
  const message = error.message.replace(/^Gitea:\s*/, "");
  if (error.status === 413) return "too large for the server";
  if (error.code === "github_not_found") return "attachments are turned off on the server";
  return message || `refused (HTTP ${error.status})`;
}

export async function editComment(
  client: GiteaClient,
  repo: GitHubRepo,
  commentId: number,
  body: string,
): Promise<void> {
  await client.request(path(repo, `/issues/comments/${commentId}`), {
    method: "PATCH",
    body: { body },
  });
}
