import type { AutonomyLevel } from "@codeden/contracts";
import { agentPermissionsWrite } from "./agent-permissions";
import type { RiskAssessment } from "./assessment";
import { codedenAccess, outsideGuards } from "./codeden-home";
import type { PathContext } from "./paths";
import { UNRESOLVED, unresolvedRisk } from "./variables";

/** A variable or substitution a path starts with: `$X/`, `${X}/`, `$(cmd)/`. */
const UNKNOWN_START = /^(?:\$[\w:]+|\$\{[^}]*\}|\$\(.*\)|`[^`]*`)(?=[\\/]+[^\\/])/s;

/** `${X:-/path}`, `${X-/path}`, `${X:=/path}`: the path it stands for when `X` isn't set. */
const DEFAULT = /\$\{\w+:?[-=]([^{}]*)\}/g;

/**
 * The verdict for a change to `target`, only known when the command runs. A guard it names all the
 * same (`~/.codex/$X`, `${X:-~/.codex}`, or `$X/.codex/auth.json`, read as if `$X` were the home)
 * wins, so it isn't `unresolved`.
 */
export function unresolvedChange(
  target: string,
  ctx: PathContext,
  reason = `Writes ${target}, ${UNRESOLVED}`,
): RiskAssessment {
  for (const path of [target, target.replace(UNKNOWN_START, "~"), target.replace(DEFAULT, "$1")]) {
    const permissions = agentPermissionsWrite(path, ctx);
    if (permissions) return permissions;
    if (codedenAccess(path, ctx)) {
      return { risky: true, action: "outside_worktree", reason, codeden: true };
    }
    const { unresolved, ...guard } = outsideGuards(path, ctx);
    if (!unresolved && (guard.codeden || guard.always)) {
      return { risky: true, action: "outside_worktree", reason, ...guard };
    }
  }
  return unresolvedRisk(reason);
}

/**
 * Commands that write or delete a path only known when they run, at Unrestricted (§11.2, #695).
 * The agent can nearly always write the path out, so the first such call is refused with a reason
 * that says so, instead of waiting for the user; the same call sent again asks the user. A changed
 * path that shows a guard asks right away (`unresolvedChange`); a `cd "$X/.codex"` doesn't. Only for providers that hand a refusal's reason to the agent: ACP has no field for it.
 */
export class RunTimePaths {
  private readonly refused = new Set<string>();

  /** Why this call is refused, the first time it is seen, or undefined. `key`: the exact call. */
  refusal(level: AutonomyLevel, risk: RiskAssessment, key: string): string | undefined {
    if (level !== "unrestricted" || !risk.risky || !risk.unresolved) return undefined;
    if (this.refused.has(key)) return undefined;
    this.refused.add(key);
    return `Not run: CodeDen can't tell which path this changes. ${risk.reason}. Run it again with the literal path in the command itself: one command per path instead of a loop variable, and look a value up first in a separate command if you need it.`;
  }
}
