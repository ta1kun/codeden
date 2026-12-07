import type { Project, ProjectForgeChoice } from "@codeden/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { SettingRow, SettingsSection } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useClient } from "@/lib/api";

const LABELS: Record<ProjectForgeChoice, string> = {
  github: "GitHub",
  gitea: "Gitea / Forgejo",
  none: "None (local only)",
};

/** What each host gives the project, and what it leaves out. */
function hostHelp(choice: ProjectForgeChoice, serverUrl: string | null): string {
  if (choice === "github") {
    return "Issues, pull requests, checks, evidence and the factories, with your gh login.";
  }
  if (choice === "gitea") {
    return `Issues, pull requests, checks (commit statuses) and the factories${
      serverUrl ? ` on ${serverUrl}` : ""
    }, with your Gitea CLI login (gt, or tea). Not on Gitea: Docker sandboxes, files and screenshots in evidence, webhooks.`;
  }
  return "Sessions, worktrees, diffs and automations only: no issues or pull requests.";
}

/**
 * Project page > Settings: the repository host (§9 Forges). GitHub, Gitea / Forgejo, or none.
 * Only the user picks it here; the folder's `origin` (and, for Gitea, a matching Gitea CLI login)
 * preselects the choice, which applies when saved. Shows whether the host is connected.
 */
/**
 * The project's repository host: what it uses, what its folder suggests (`info`), and the
 * user's save of a choice (`save`). Shared by the settings select and the local-only hint.
 */
export function useProjectForge(project: Project, onSaved?: () => void) {
  const client = useClient();
  const queryClient = useQueryClient();
  const current: ProjectForgeChoice =
    project.kind === "github" ? (project.github.forge ?? "github") : "none";
  const serverUrl = project.kind === "github" ? (project.github.serverUrl ?? null) : null;
  const info = useQuery({
    queryKey: ["project", project.id, "forge", current, serverUrl],
    queryFn: () => client.projectForge(project.id),
    retry: false,
    staleTime: 30_000,
  });
  const save = useMutation({
    mutationFn: (forge: ProjectForgeChoice) => client.setProjectForge(project.id, forge),
    onSuccess: (_res, forge) => {
      onSaved?.();
      toast.success(`${project.name} now uses ${LABELS[forge]}`);
      void queryClient.invalidateQueries({ queryKey: ["github"] });
      void queryClient.invalidateQueries({ queryKey: ["project", project.id, "forge"] });
    },
    onError: (e) => toast.error("Couldn't change the repository host", { description: e.message }),
  });
  return { current, serverUrl, info, save };
}

export function ProjectForge({ project }: { project: Project }) {
  const client = useClient();
  const [draft, setDraft] = useState<ProjectForgeChoice | null>(null);
  const { current, serverUrl, info, save } = useProjectForge(project, () => setDraft(null));
  const connection = useQuery({
    queryKey: ["github", "issues", project.id, "open"],
    queryFn: () => client.github.issues(project.id, "open"),
    enabled: current !== "none",
    retry: false,
  });
  // A Gitea origin with a matching Gitea CLI login preselects Gitea; it applies only once saved.
  const preselected =
    current === "none" && info.data?.suggested === "gitea" ? ("gitea" as const) : current;
  const value = draft ?? preselected;
  const suggestedServer = info.data?.detected?.gitea?.serverUrl ?? null;
  const state = connection.data?.connection;

  return (
    <SettingsSection
      title="Repository host"
      description="Where this project's issues and pull requests live. Only you change it."
    >
      <SettingRow
        label="Host"
        help={hostHelp(value, value === "gitea" ? (serverUrl ?? suggestedServer) : null)}
        stacked
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={value}
            onValueChange={(v) => setDraft(v as ProjectForgeChoice)}
            disabled={save.isPending}
          >
            <SelectTrigger className="h-8 w-auto min-w-44 text-[13px]" aria-label="Repository host">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(LABELS) as ProjectForgeChoice[]).map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {LABELS[choice]}
                  {info.data?.suggested === choice && choice !== current ? " (detected)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {value !== current && (
            <Button size="sm" onClick={() => save.mutate(value)} disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          )}
        </div>
        {current !== "none" && (
          <p className="text-2xs text-muted-foreground" data-testid="forge-connection">
            {connection.isPending
              ? "Checking the connection…"
              : state?.connected
                ? `Connected${state.login ? ` as @${state.login}` : ""}${
                    current === "gitea" && state.source ? ` with your ${state.source} login` : ""
                  }`
                : `Not connected: ${
                    state?.message ??
                    (current === "gitea"
                      ? "log in to this server with the Gitea CLI"
                      : "run gh auth login")
                  }`}
          </p>
        )}
      </SettingRow>
    </SettingsSection>
  );
}
