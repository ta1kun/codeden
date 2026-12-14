import { Play } from "lucide-react";
import { useContext, useRef, useState } from "react";
import {
  CodeBlock,
  CodeBlockCopyButton,
  CodeBlockDownloadButton,
  type CustomRendererProps,
  StreamdownContext,
} from "streamdown";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  runInTerminal,
  SHELL_LANGUAGES,
  shellCommand,
  TerminalRunContext,
} from "@/lib/terminal-run";

/**
 * Streamdown only hands blocks with a language to custom renderers, so `rehypeUntaggedCode`
 * gives blocks without one this stand-in, and `ShellCodeBlock` shows them as untagged again.
 */
const UNTAGGED = "codeden-untagged";

/** Fork: Streamdown's custom renderers for `MarkdownRenderer`, so shell blocks get Run. */
export const shellRenderers = [
  { language: [...SHELL_LANGUAGES, UNTAGGED], component: ShellCodeBlock },
];

type HastNode = { tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] };

/** Fork: rehype step that tags fenced code blocks without a language as `UNTAGGED`. */
export function rehypeUntaggedCode() {
  const walk = (node: HastNode) => {
    for (const child of node.children ?? []) {
      if (node.tagName === "pre" && child.tagName === "code") {
        const className = child.properties?.className;
        const classes = Array.isArray(className) ? className.map(String) : [];
        if (!classes.some((c) => c.startsWith("language-"))) {
          child.properties = {
            ...child.properties,
            className: [...classes, `language-${UNTAGGED}`],
          };
        }
      }
      walk(child);
    }
  };
  return walk;
}

/**
 * A shell code block: Streamdown's own block and buttons, plus Run, which types the command into
 * the bottom terminal. Shown only where that terminal exists.
 */
export function ShellCodeBlock({ code, isIncomplete, language: tag, meta }: CustomRendererProps) {
  const language = tag === UNTAGGED ? "" : tag;
  const { controls, lineNumbers } = useContext(StreamdownContext);
  const canRun = useContext(TerminalRunContext);
  const [confirming, setConfirming] = useState(false);
  const confirmed = useRef(false);
  const showControls =
    controls !== false && (typeof controls !== "object" || controls.code !== false);
  const command = canRun ? shellCommand(language, code) : null;
  const lines = command ? command.split("\n").filter((l) => l.trim()).length : 0;
  const startLine = Number(meta?.match(/startLine=(\d+)/)?.[1]) || undefined;

  return (
    <CodeBlock
      code={code}
      language={language}
      isIncomplete={isIncomplete}
      lineNumbers={lineNumbers !== false && !/\bnoLineNumbers\b/.test(meta ?? "")}
      startLine={startLine}
    >
      {showControls && (
        <>
          <CodeBlockDownloadButton code={code} language={language} />
          <CodeBlockCopyButton />
          {command && (
            <>
              <button
                type="button"
                className="cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                title="Run in terminal"
                aria-label="Run in terminal"
                disabled={isIncomplete}
                onClick={() => (lines > 1 ? setConfirming(true) : runInTerminal(command))}
              >
                <Play aria-hidden="true" size={14} />
              </button>
              <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent
                  onCloseAutoFocus={(e) => {
                    // Run once the dialog has let go of focus, so the terminal keeps it.
                    if (!confirmed.current) return;
                    confirmed.current = false;
                    e.preventDefault();
                    runInTerminal(command);
                  }}
                >
                  <AlertDialogHeader>
                    <AlertDialogTitle>Run {lines} lines in the terminal?</AlertDialogTitle>
                    <AlertDialogDescription>
                      They run one after another in the terminal at the bottom.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        confirmed.current = true;
                      }}
                    >
                      Run
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
        </>
      )}
    </CodeBlock>
  );
}
