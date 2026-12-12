import { createContext } from "react";
import { useLayoutStore } from "@/stores/layout";

/** Code fence languages that get a Run button. */
export const SHELL_LANGUAGES = ["bash", "sh", "shell", "zsh", "console", "terminal"];

const PROMPT = /^\s*\$ /;

/**
 * The text a shell code block sends to the terminal, or null when the block isn't a shell block
 * or has nothing to run. A block written as a session (`$ cmd` lines between output lines) sends
 * only its prompted lines, without the prompt.
 */
export function shellCommand(language: string, code: string): string | null {
  if (!SHELL_LANGUAGES.includes(language)) return null;
  const lines = code.trimEnd().split(/\r?\n/);
  const prompted = lines.filter((l) => PROMPT.test(l));
  const text = (prompted.length > 0 ? prompted.map((l) => l.replace(PROMPT, "")) : lines).join(
    "\n",
  );
  return text.trim() ? text : null;
}

/** True where the bottom terminal drawer exists: inside the app shell, off phones. */
export const TerminalRunContext = createContext(false);

type RunListener = (text: string) => void;
let listener: RunListener | null = null;
let pending: string | null = null;

/**
 * Open the terminal drawer and type `text` plus Enter into its active terminal. Only ever called
 * from a user's click. The text waits here while the drawer (and its terminal) mounts.
 */
export function runInTerminal(text: string): void {
  useLayoutStore.getState().toggleDrawer(true);
  if (listener) listener(text);
  else pending = text;
}

/** The drawer's active terminal receives what `runInTerminal` sends. */
export function onTerminalRun(l: RunListener): () => void {
  listener = l;
  // After the mount settles: a terminal mounted and dropped at once (Strict Mode) would lose it.
  queueMicrotask(() => {
    if (listener !== l || pending === null) return;
    const text = pending;
    pending = null;
    l(text);
  });
  return () => {
    if (listener === l) listener = null;
  };
}
