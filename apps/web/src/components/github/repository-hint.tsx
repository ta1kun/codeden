import type { Project } from "@codeden/contracts";
import { Link } from "@tanstack/react-router";
import { GitPullRequest } from "lucide-react";
import { useProjectForge } from "@/components/project/project-forge";
import { Button } from "@/components/ui/button";
import { useSetupStatus } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { GithubUnavailable } from "./github-bits";
import { CheckRemoteButton } from "./remote-check";

/**
 * The server a `tea login add --url` needs for `origin`: its scheme, host and port, plus any
 * sub-path before `owner/repo`. ssh remotes carry no web URL, so they get `https://<host>`.
 */
export function teaLoginUrl(remoteUrl: string): string | null {
  const value = remoteUrl.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      const base = url.pathname.split("/").filter(Boolean).slice(0, -2);
      return `${url.protocol}//${url.host}${base.length ? `/${base.join("/")}` : ""}`;
    } catch {
      return null;
    }
  }
  const host = /^(?:ssh:\/\/)?(?:[^@/\s]+@)?([^:/\s]+)/i.exec(value)?.[1];
  return host ? `https://${host}` : null;
}

/**
 * A local-only project's Repository tab and panel (§9 Forges). When `origin` isn't on GitHub it
 * says what to do instead of "no GitHub remote": a server the user's `tea` login knows gets a
 * "Use Gitea / Forgejo" button (the user's click saves it, as in Settings); any other server gets
 * the `tea login add` command for it, and whether `tea` is installed. No origin, or a GitHub
 * one, keeps the local-only placeholder.
 */
export function LocalRepositoryHint({
  project,
  className,
}: {
  project: Project;
  className?: string;
}) {
  const { info, save } = useProjectForge(project);
  const tea = useSetupStatus({ staleTime: 60_000 }).data?.checks.find((c) => c.id === "tea");
  const detected = info.data?.detected;
  const check = <CheckRemoteButton projectId={project.id} />;
  const remoteUrl = detected?.remoteUrl ?? null;
  if (!remoteUrl || detected?.github) {
    return <GithubUnavailable localOnly className={className} action={check} />;
  }
  const settings = (
    <Link
      to="/projects/$projectId"
      params={{ projectId: project.id }}
      search={{ tab: "settings" }}
      className="text-xs underline underline-offset-2 hover:text-foreground"
    >
      Settings → Repository host
    </Link>
  );
  const server = detected?.gitea?.serverUrl ?? null;
  const loginUrl = teaLoginUrl(remoteUrl);
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-8 text-center",
        className,
      )}
      data-testid="repository-hint"
    >
      <GitPullRequest className="size-5 text-muted-foreground" />
      {server ? (
        <>
          <p className="text-sm font-medium">This repository is on {server}</p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            You're logged in there with tea. Use it as a Gitea or Forgejo server to get its issues,
            pull requests and checks here.
          </p>
          <Button size="sm" onClick={() => save.mutate("gitea")} disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Use Gitea / Forgejo"}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm font-medium">No repository host for this origin yet</p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            origin is <code className="font-mono">{remoteUrl}</code>, which isn't on GitHub. If it
            is a Gitea or Forgejo server, log in to it with the Gitea CLI, then check again:
          </p>
          {loginUrl && (
            <code className="rounded bg-muted px-2 py-1 font-mono text-xs">
              tea login add --url {loginUrl}
            </code>
          )}
          {tea && !tea.installed && (
            <p className="max-w-sm text-xs text-status-waiting" data-testid="tea-missing">
              The Gitea CLI (tea) isn't installed on this machine.
              {tea.fix ? ` ${tea.fix.command}` : ""}
            </p>
          )}
          {check}
        </>
      )}
      {settings}
    </div>
  );
}
