import type { KeyboardEvent } from "react";

/**
 * Fork: Alt+Enter (Option+Enter on macOS) types a newline at the caret, replacing any selection,
 * as Shift+Enter does natively; browsers type nothing for it. `insertText` keeps native undo and
 * fires `input`, so the textarea's `onChange` syncs the draft. `isSendKey` (`composer-box.tsx`)
 * doesn't send on Alt+Enter; the composers' key handlers call this first.
 */
export function insertNewlineOnAltEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key !== "Enter" || !e.altKey || e.nativeEvent.isComposing) return;
  e.preventDefault();
  document.execCommand("insertText", false, "\n");
}
