import type { GitHubRepo, Session } from "@codeden/contracts";
import type { AttachEvidenceInput, AttachEvidenceResult } from "./attach";
import {
  type EvidenceFile,
  evidenceComment,
  evidenceFileNames,
  type PublishedEvidence,
} from "./evidence";
import type { Forge } from "./forge";
import { CODEDEN_COMMENT_MARKER, commentOnIssue } from "./issues";

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

/**
 * `attach_evidence` on a host without an evidence branch (Gitea): post the evidence comment,
 * upload each file as an attachment of that comment, then rewrite the comment so images show
 * inline and other files are linked, as on GitHub. A file the host refuses is named in the
 * comment and the result with the host's reason; the summary and test output are posted anyway.
 */
export async function attachToComment(
  forge: Forge,
  repo: GitHubRepo,
  session: Session,
  target: AttachEvidenceResult["target"],
  files: EvidenceFile[],
  input: AttachEvidenceInput,
): Promise<AttachEvidenceResult> {
  const sessionLabel = session.title
    ? `CodeDen session ${session.title} (\`${session.id}\`)`
    : `CodeDen session \`${session.id}\``;
  const text = { summary: input.summary, testOutput: input.testOutput, sessionLabel };
  const comment = await commentOnIssue(
    { forge },
    repo,
    target.number,
    evidenceComment({ files: [], ...text }),
  );
  if (files.length === 0) return { target, commentUrl: comment.url, commit: null, files: [] };
  const names = evidenceFileNames(files.map((f) => f.name));
  const published: PublishedEvidence[] = [];
  const refused: Array<{ name: string; reason: string }> = [];
  for (const [i, file] of files.entries()) {
    const name = names[i] as string;
    const res = await forge.attachToComment?.(repo, comment.id, { name, bytes: file.bytes });
    if (res && "url" in res) {
      published.push({
        name,
        path: name,
        url: res.url,
        isImage: IMAGE.test(name),
        caption: file.caption,
      });
    } else {
      refused.push({ name, reason: res?.refused ?? "not uploaded" });
    }
  }
  const body = evidenceComment({ files: published, ...text });
  const notAttached = refused.length
    ? `\n\n**Not attached:**\n${refused.map((r) => `- ${r.name}: ${r.reason}`).join("\n")}`
    : "";
  // `commentOnIssue` added CodeDen's marker; the edited body keeps it.
  await forge.editComment?.(repo, comment.id, `${body}${notAttached}\n\n${CODEDEN_COMMENT_MARKER}`);
  return {
    target,
    commentUrl: comment.url,
    commit: null,
    files: published.map((f) => ({ name: f.name, url: f.url })),
    ...(refused.length ? { refused } : {}),
  };
}
