import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { useSettings } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { FolderBrowser } from "./folder-browser";

/** Where clones go when no Clone folder is set (the server's default). */
export const DEFAULT_CLONE_DIR = "~/codeden-projects";

/** The folder a clone of `cloneUrl` gets, named as the server names it; null when unknown. */
export function repoFolderName(cloneUrl: string | null): string | null {
  const last = cloneUrl
    ?.replace(/\/+$/, "")
    .split(/[/:]/)
    .at(-1)
    ?.replace(/\.git$/i, "");
  return last || null;
}

/** `<parent>/<name>` with the parent's own separator. */
function joinPath(parent: string, name: string): string {
  const sep = parent.includes("\\") ? "\\" : "/";
  return `${parent.replace(/[\\/]+$/, "")}${sep}${name}`;
}

/**
 * The "Clone into" line of Add project: `<parent>/<repo>`, where the parent starts at the Clone
 * folder setting. Change picks another parent (sent as `parentDir`); Save as default stores it
 * as the setting. `error` is the last clone failure, such as a target that isn't empty.
 */
export function CloneInto({
  cloneUrl,
  parent,
  onParentChange,
  error,
}: {
  cloneUrl: string | null;
  parent: string | null;
  onParentChange: (dir: string) => void;
  error?: string;
}) {
  const { settings, update } = useSettings();
  const [browsing, setBrowsing] = useState(false);
  const saved = settings.projects.cloneDir;
  const target = joinPath(parent ?? saved ?? DEFAULT_CLONE_DIR, repoFolderName(cloneUrl) ?? "…");
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="shrink-0 text-muted-foreground">Clone into</span>
        <span className="min-w-0 flex-1 break-all font-mono" data-testid="clone-target">
          {target}
        </span>
        <Button
          size="xs"
          variant="outline"
          aria-expanded={browsing}
          onClick={() => setBrowsing((b) => !b)}
        >
          <FolderOpen /> {browsing ? "Done" : "Change"}
        </Button>
      </div>
      {browsing && <FolderBrowser value={parent} onChange={onParentChange} />}
      {parent && parent !== saved && (
        <Button
          variant="link"
          size="xs"
          className="px-0"
          onClick={() => update({ projects: { cloneDir: parent } })}
        >
          Save as default
        </Button>
      )}
      {error && (
        <div role="alert" className="whitespace-pre-line break-words text-xs text-status-failed">
          {error}
        </div>
      )}
    </div>
  );
}
