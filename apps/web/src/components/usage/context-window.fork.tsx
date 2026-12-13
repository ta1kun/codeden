import type { Session } from "@codeden/contracts";
import { useCompactSession } from "@/lib/compact-session";
import { CONTEXT_BAR, CONTEXT_TEXT, contextReading } from "@/lib/context-usage";
import { compact } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTranscriptsStore } from "@/stores/transcripts";
import { CompactNowButton } from "./context-chip";
import { SessionCostText } from "./session-cost";

/**
 * Fork: the details panel's "Context window" section (`workbench/details-panel.tsx` renders it
 * instead of its own). How full the context window is, as the provider last reported it in this
 * view, and the session's cost from the usage ledger. A figure that wasn't reported shows as "—"
 * (§12.6). The percentage and level come from the same helper as the header's context chip.
 */
export function ContextWindowWithLevel({ session }: { session: Session }) {
  const usage = useTranscriptsStore((s) => s.byId[session.id]?.usage ?? null);
  const action = useCompactSession(session);
  const ctx = contextReading(usage);
  const used = usage?.contextTokens;
  const size = usage?.contextWindow;
  const text = ctx
    ? `${ctx.percent}% · ${ctx.label}`
    : used === undefined && size === undefined
      ? "—"
      : `${used !== undefined ? compact(used) : "—"} / ${size ? compact(size) : "—"} tokens`;
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
          Context window
        </h3>
        <CompactNowButton action={action} className="-my-1" />
      </div>
      {ctx && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full", CONTEXT_BAR[ctx.level])}
            style={{ width: `${ctx.percent}%` }}
          />
        </div>
      )}
      <div className="flex justify-between gap-3 text-2xs text-muted-foreground tabular-nums">
        <span
          className={ctx ? CONTEXT_TEXT[ctx.level] : undefined}
          title={ctx ? undefined : "Not reported by the provider yet"}
        >
          {text}
        </span>
        <SessionCostText sessionId={session.id} />
      </div>
    </section>
  );
}
