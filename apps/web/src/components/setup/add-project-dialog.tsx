import type { CreateProjectRequest, Snapshot } from "@codeden/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FolderOpen, GitBranch } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useClient } from "@/lib/api";
import { type CloneHost, cloneUrlFor } from "@/lib/forge-host";
import { platform } from "@/lib/platform";
import { snapshotKey } from "@/lib/queries";
import { withCreatedProject } from "@/lib/snapshot-reducer";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { CloneInto } from "./clone-into";
import { FolderBrowser } from "./folder-browser";
import { NativeFolderField } from "./native-folder-field";

/**
 * Pick a local folder (server-side picker) or clone a repository: from GitHub, or from a Gitea
 * server the user's Gitea CLI is logged in to. Shared by setup and the sidebar.
 */
export function ProjectSourcePicker({
  onCreated,
  submitLabel = "Add project",
}: {
  onCreated: (projectId: string) => void;
  submitLabel?: string;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<"folder" | "clone">("folder");
  const [folder, setFolder] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [cloneParent, setCloneParent] = useState<string | null>(null);
  // Gitea appears only when the user's Gitea CLI is logged in to a server.
  const servers = useQuery({
    queryKey: ["gitea", "servers"],
    queryFn: () => client.giteaServers(),
    retry: false,
    staleTime: 60_000,
  }).data?.servers;
  const [hostKey, setHostKey] = useState("github");
  const host: CloneHost =
    hostKey === "github" ? { kind: "github" } : { kind: "gitea", server: hostKey };
  const detected = useQuery({
    queryKey: ["projects", "detect", folder],
    queryFn: () => client.detectFolder(folder as string),
    enabled: source === "folder" && Boolean(folder) && Boolean(servers?.length),
    retry: false,
  }).data;
  const folderServer = detected?.gitea?.serverUrl ?? null;
  const [useGitea, setUseGitea] = useState(true);
  const create = useMutation({
    mutationFn: (input: CreateProjectRequest) => client.createProject(input),
    onSuccess: ({ project, detected }) => {
      // Known before its live event arrives, so the page `onCreated` opens never says "not found".
      queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? withCreatedProject(s, project) : s,
      );
      const gitea = project.kind === "github" && project.github.forge === "gitea";
      const facts = [
        detected.github ? `GitHub ${detected.github.owner}/${detected.github.repo}` : null,
        gitea && detected.gitea
          ? `Gitea ${detected.gitea.owner}/${detected.gitea.repo} on ${detected.gitea.serverUrl}`
          : null,
        detected.packageManager ? `Detected ${detected.packageManager}` : null,
        detected.suggestedSetupCommands.length
          ? `suggested setup: ${detected.suggestedSetupCommands.join(" && ")}`
          : null,
      ].filter(Boolean);
      toast.success(`Added ${project.name}`, {
        description: facts.length ? facts.join(" · ") : undefined,
      });
      onCreated(project.id);
    },
    // A failed clone shows its error under "Clone into" instead.
    onError: (e, input) =>
      input.source.type === "local" &&
      toast.error("Couldn't add the project", { description: e.message }),
  });
  const cloneUrl = cloneUrlFor(url, host);
  const valid = source === "folder" ? Boolean(folder) : cloneUrl !== null;
  const hasGitea = Boolean(servers?.length);
  const request = (): CreateProjectRequest =>
    source === "folder"
      ? {
          source: { type: "local", path: folder ?? "" },
          ...(folderServer && useGitea ? { forge: "gitea" as const } : {}),
        }
      : {
          source: {
            type: "clone",
            url: cloneUrl ?? url.trim(),
            ...(cloneParent ? { parentDir: cloneParent } : {}),
          },
          ...(host.kind === "gitea" ? { forge: "gitea" as const } : {}),
        };

  return (
    // In a height-capped dialog the sources scroll and the submit row stays in view.
    <div className="flex min-h-0 flex-col gap-4">
      <div className="-mx-1 min-h-0 space-y-4 overflow-y-auto px-1 py-px scroll-thin">
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              [
                "folder",
                FolderOpen,
                "Local folder",
                hasGitea
                  ? "Choose or create a folder; GitHub or Gitea features turn on with a remote on them."
                  : "Choose or create a folder; GitHub features turn on when it has a GitHub remote.",
              ],
              [
                "clone",
                GitBranch,
                hasGitea ? "Clone a repository" : "Clone from GitHub",
                "Paste a repository URL and CodeDen clones it.",
              ],
            ] as const
          ).map(([id, Icon, title, desc]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSource(id)}
              className={cn(
                // Phones: a compact one-line choice; the dialog's blurb already explains both.
                "flex items-center gap-2 rounded-xl border p-3 text-left transition-colors sm:block",
                source === id
                  ? "border-primary/50 bg-primary/[0.06]"
                  : "border-border hover:bg-accent/40",
              )}
            >
              <Icon
                className={cn(
                  "size-4 shrink-0 sm:mb-2",
                  source === id ? "text-primary" : "text-muted-foreground",
                )}
              />
              <div className="text-[13px] font-medium">{title}</div>
              <div className="mt-0.5 hidden text-2xs leading-snug text-muted-foreground sm:block">
                {desc}
              </div>
            </button>
          ))}
        </div>
        {source === "folder" ? (
          <>
            {platform.capabilities.folderPicker ? (
              <NativeFolderField value={folder} onChange={setFolder} />
            ) : (
              <FolderBrowser value={folder} onChange={setFolder} />
            )}
            {folderServer && (
              <div className="flex items-center gap-2.5 text-xs" data-testid="folder-on-gitea">
                <Switch
                  size="sm"
                  checked={useGitea}
                  aria-label="Use Gitea / Forgejo"
                  onCheckedChange={setUseGitea}
                />
                <span>
                  origin is on {folderServer}: use it as a Gitea / Forgejo server (issues, pull
                  requests and checks)
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="flex gap-2">
            {hasGitea && (
              <Select value={hostKey} onValueChange={setHostKey}>
                <SelectTrigger className="h-9 w-auto min-w-36 text-[13px]" aria-label="Host">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="github">GitHub</SelectItem>
                  {servers?.map((s) => (
                    <SelectItem key={s.url} value={s.url}>
                      Gitea · {s.url.replace(/^https?:\/\//, "")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={
                host.kind === "gitea"
                  ? `${host.server.replace(/\/+$/, "")}/owner/repo`
                  : "https://github.com/owner/repo"
              }
              aria-label="Repository URL"
              className="font-mono text-[13px]"
              autoFocus
            />
          </div>
        )}
        {source === "clone" && (
          <CloneInto
            cloneUrl={cloneUrl}
            parent={cloneParent}
            onParentChange={(dir) => {
              create.reset();
              setCloneParent(dir);
            }}
            error={create.variables?.source.type === "clone" ? create.error?.message : undefined}
          />
        )}
      </div>
      <div className="flex shrink-0 justify-end">
        <Button disabled={!valid || create.isPending} onClick={() => create.mutate(request())}>
          {create.isPending ? (source === "clone" ? "Cloning…" : "Adding…") : submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** The dialog's one-line description: Gitea is named only when a Gitea CLI login exists. */
function AddProjectBlurb() {
  const client = useClient();
  const hasGitea = Boolean(
    useQuery({
      queryKey: ["gitea", "servers"],
      queryFn: () => client.giteaServers(),
      retry: false,
      staleTime: 60_000,
    }).data?.servers.length,
  );
  return hasGitea
    ? "GitHub and Gitea repos get issues, PRs and evidence. Local folders work too."
    : "GitHub repos get issues, PRs and evidence. Local folders work too.";
}

export function AddProjectDialog() {
  const open = useUiStore((s) => s.addProjectOpen);
  const setOpen = useUiStore((s) => s.setAddProjectOpen);
  const navigate = useNavigate();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* dvh, not vh: on phones the browser's toolbar must not hide the Add button. */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>Add a project</DialogTitle>
          <DialogDescription>
            <AddProjectBlurb />
          </DialogDescription>
        </DialogHeader>
        <ProjectSourcePicker
          onCreated={(projectId) => {
            setOpen(false);
            // A new project's next step is a session: open its New session view.
            void navigate({ to: "/projects/$projectId/new", params: { projectId } });
          }}
        />
        <DialogFooter className="hidden" />
      </DialogContent>
    </Dialog>
  );
}
