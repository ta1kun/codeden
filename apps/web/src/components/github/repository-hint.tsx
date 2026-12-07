import type { Project, SetupCheck } from "@codeden/contracts";
import { Link } from "@tanstack/react-router";
import { GitPullRequest } from "lucide-react";
import { useProjectForge } from "@/components/project/project-forge";
import { Button } from "@/components/ui/button";
import { useSetupStatus } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { GithubUnavailable } from "./github-bits";
import { CheckRemoteButton } from "./remote-check";

/**
 * The server a Gitea CLI login needs for `origin`: its scheme, host and port, plus any
 * sub-path before `owner/repo`. ssh remotes carry no web URL, so they get `https://<host>`.
 */
export function loginServerOf(remoteUrl: string): string | null {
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
 * The Gitea CLI the setup check found (its executable's name): `gt` (gitea-cli) or `tea`. `gt`
 * when none is installed, since that is the one to install.
 */
export function giteaCliOf(check: Pick<SetupCheck, "installed" | "executablePath"> | undefined) {
  const name = check?.installed
    ? (check.executablePath ?? "")
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.exe$/i, "")
    : null;
  return name === "tea" ? ("tea" as const) : ("gt" as const);
}

/** The commands that log the Gitea CLI in to `serverUrl`. */
export function giteaLoginCommands(cli: "gt" | "tea", serverUrl: string): string[] {
  return cli === "tea"
    ? [`tea login add --url ${serverUrl}`]
    : [
        `gt auth login --host ${serverUrl} --oauth`,
        `gt auth login --host ${serverUrl} --with-token < token-file`,
      ];
}

/**
 * A local-only project's Repository tab and panel (§9 Forges). When `origin` isn't on GitHub it
 * says what to do instead of "no GitHub remote": a server the user's Gitea CLI login knows gets a
 * "Use Gitea / Forgejo" button (the user's click saves it, as in Settings); any other server gets
 * the login command for it (`gt`, or `tea` when that is the one installed), and whether a Gitea
 * CLI is installed. No origin, or a GitHub one, keeps the local-only placeholder.
 */
export function LocalRepositoryHint({
  project,
  className,
}: {
  project: Project;
  className?: string;
}) {
  const { info, save } = useProjectForge(project);
  const gitea = useSetupStatus({ staleTime: 60_000 }).data?.checks.find((c) => c.id === "tea");
  const cli = giteaCliOf(gitea);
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
  const loginUrl = loginServerOf(remoteUrl);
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
            You're logged in there with the Gitea CLI ({cli}). Use it as a Gitea or Forgejo server
            to get its issues, pull requests and checks here.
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
          {loginUrl &&
            giteaLoginCommands(cli, loginUrl).map((command) => (
              <code key={command} className="rounded bg-muted px-2 py-1 font-mono text-xs">
                {command}
              </code>
            ))}
          {cli === "gt" && (
            <p className="max-w-sm text-2xs text-muted-foreground">
              The first opens your browser; the second reads an access token you created in your
              Gitea user settings, under Applications.
            </p>
          )}
          {gitea && !gitea.installed && (
            <p className="max-w-sm text-xs text-status-waiting" data-testid="gitea-cli-missing">
              The Gitea CLI isn't installed on this machine: install gitea-cli (command gt).
              {gitea.fix ? ` ${gitea.fix.command}` : ""}
            </p>
          )}
          {check}
        </>
      )}
      {settings}
    </div>
  );
}
