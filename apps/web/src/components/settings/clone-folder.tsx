import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { DEFAULT_CLONE_DIR } from "@/components/setup/clone-into";
import { FolderBrowser } from "@/components/setup/folder-browser";
import { Button } from "@/components/ui/button";
import { SettingRow, SettingsSection, useSettings } from "./settings-ui";

/** Settings → General → Projects: the Clone folder (`projects.cloneDir`). */
export function CloneFolderSettingsSection() {
  const { settings, update } = useSettings();
  const dir = settings.projects.cloneDir;
  // The folder being picked; null while the browser is closed.
  const [picked, setPicked] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const close = () => {
    setBrowsing(false);
    setPicked(null);
  };
  return (
    <SettingsSection title="Projects">
      <SettingRow
        stacked
        label="Clone folder"
        help="Add project clones a repository into a folder of its name in here."
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-all font-mono text-xs" data-testid="clone-folder">
            {dir ?? `${DEFAULT_CLONE_DIR} (default)`}
          </span>
          {dir && !browsing && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => update({ projects: { cloneDir: null } })}
            >
              Use default
            </Button>
          )}
          {!browsing && (
            <Button size="xs" variant="outline" onClick={() => setBrowsing(true)}>
              <FolderOpen /> Change
            </Button>
          )}
        </div>
        {browsing && (
          <div className="space-y-2">
            <FolderBrowser value={picked} onChange={setPicked} />
            <div className="flex justify-end gap-2">
              <Button size="xs" variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={!picked}
                onClick={() => {
                  update({ projects: { cloneDir: picked } });
                  close();
                }}
              >
                Use this folder
              </Button>
            </div>
          </div>
        )}
      </SettingRow>
    </SettingsSection>
  );
}
