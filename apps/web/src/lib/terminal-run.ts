// Type only: the terminal library itself stays out of the entry chunk.
import type { Terminal } from "@xterm/xterm";
import { createContext, type RefObject, useEffect } from "react";
import { useLayoutStore } from "@/stores/layout";

/** Code fence languages that get a Run button. Blocks without a language (`""`) get one too. */
export const SHELL_LANGUAGES = ["bash", "sh", "shell", "zsh", "console", "terminal"];

const PROMPT = /^\s*\$ /;

/**
 * The text a shell code block sends to the terminal, or null when the block isn't a shell block
 * or has nothing to run. A block without a language counts as a shell block: chat replies often
 * write commands that way. A block written as a session (`$ cmd` lines between output lines)
 * sends only its prompted lines, without the prompt.
 */
export function shellCommand(language: string, code: string): string | null {
  if (language !== "" && !SHELL_LANGUAGES.includes(language)) return null;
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
function onTerminalRun(l: RunListener): () => void {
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

/** While `active` (the drawer's active tab), types what `runInTerminal` sends into `term`. */
export function useTerminalRuns(term: RefObject<Terminal | null>, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return onTerminalRun((text) => {
      const t = term.current;
      if (!t) return;
      // Typed as a paste (bracketed when the shell asks), then Enter.
      t.paste(text);
      t.input("\r");
      t.focus();
    });
  }, [term, active]);
}
