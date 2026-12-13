import { TerminalRunContext } from "@/lib/terminal-run";
import { useViewport } from "@/lib/viewport";
import { useLayoutStore } from "@/stores/layout";
import { AppShell } from "./app-shell";

/**
 * Fork: the app shell inside `TerminalRunContext`, so code blocks' Run buttons know the bottom
 * terminal drawer exists. Phones and focus mode don't show the drawer (same rule as `AppShell`).
 */
export function AppShellWithTerminalRun() {
  const viewport = useViewport();
  const focusMode = useLayoutStore((s) => s.focusMode);
  const focused = focusMode && !viewport.drawerNav;
  return (
    <TerminalRunContext value={!viewport.phone && !focused}>
      <AppShell />
    </TerminalRunContext>
  );
}
