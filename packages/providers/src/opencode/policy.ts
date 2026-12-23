import type { ApprovalAction, AutonomyLevel } from "@codeden/contracts";
import { asksAtEveryLevel, mostSevere, risky, SAFE, touchesCodeden } from "../policy/assessment";
import { isInside, isSecretPath, resolveAgainst } from "../policy/paths";
import { touchesPersonalKey } from "../policy/personal-keys";
import { readOnlyCommandDenial } from "../policy/read-only";
import {
  classifyCommand,
  classifyFetch,
  classifyRead,
  classifyWrite,
  type RiskAssessment,
  type RiskContext,
} from "../policy/risk";
import { RunTimePaths } from "../policy/run-time-paths";
import { workdirRisk } from "../policy/workdir";
import { str } from "../util/text";
import type { OcPermissionRequest } from "./protocol";

/** What CodeDen does with one OpenCode permission request. */
export type PolicyDecision =
  | { kind: "allow" }
  | { kind: "deny"; message: string }
  | { kind: "ask"; action: ApprovalAction; reason: string };

/** A permission request plus the tool call it gates, when known. */
export interface PermissionCall {
  request: OcPermissionRequest;
  toolName?: string;
  toolInput?: Record<string, unknown>;
}

/** OpenCode's tools that write files (their permission action is `edit`). */
export const EDIT_TOOLS = new Set(["edit", "write", "patch"]);

const ALLOW: PolicyDecision = { kind: "allow" };

/**
 * CodeDen's approval policy for OpenCode (§11.2). The session's rules make every edit, shell
 * command, path outside the worktree and web fetch ask (`SESSION_PERMISSIONS`); this decides
 * each ask with the same classifier and levels as the other providers:
 * - read_only (or a read-only role) -> edits refused, commands only when read-only
 * - supervised -> every edit and command goes to the user, plus anything risky
 * - auto       -> only risky calls go to the user
 * - full       -> only writes outside the worktree go to the user
 * - unrestricted -> only what every level asks about goes to the user (CodeDen's credentials,
 *                   CLI logins, allow-lists); read-only refusals remain
 * Asks that come from the user's own OpenCode rules (subagents, skills, MCP tools, `.env`
 * reads) go to the user unless the classifier clears them. Child sessions (subagents) share
 * the parent's policy: their asks arrive on the same event stream and are decided here.
 */
export class OpenCodePolicy {
  private readonly sessionAllow = new Set<string>();
  private readonly runTimePaths = new RunTimePaths();

  constructor(
    private autonomy: AutonomyLevel,
    private readonly ctx: RiskContext,
    /** Read-only sessions (orchestrator, PMs). */
    private readonly readOnly = false,
  ) {}

  get level(): AutonomyLevel {
    return this.autonomy;
  }

  get isReadOnly(): boolean {
    return this.readOnly || this.autonomy === "read_only";
  }

  /**
   * Switch the level; it applies from the next permission request. Read-only forgets the
   * session's remembered approvals, so switching back later asks again.
   */
  setAutonomy(level: AutonomyLevel): void {
    this.autonomy = level;
    if (level === "read_only") this.sessionAllow.clear();
  }

  decide(call: PermissionCall): PolicyDecision {
    const { request } = call;
    // A remembered approval never overrides read-only.
    if (!this.isReadOnly && this.sessionAllow.has(this.key(call))) return ALLOW;
    switch (request.action) {
      case "shell":
        return this.shell(call);
      case "edit":
        return this.edit(request.resources);
      case "external_directory":
        // Writes there are decided by the `edit` ask that follows, which carries the diff.
        return this.gate(
          mostSevere(request.resources.map((resource) => this.folderRisk(dirOf(resource), call))),
        );
      case "webfetch":
        return this.gate(this.firstRisk(request.resources, classifyFetch));
      case "read":
        return this.gate(this.firstRisk(request.resources, classifyRead), undefined, true);
      default:
        // Subagents, skills and MCP tools name no path to judge: Unrestricted lets them run, as
        // Claude's and ACP agents' policies let unknown MCP tools run at Full.
        if (this.autonomy === "unrestricted" && !this.isReadOnly) return ALLOW;
        return {
          kind: "ask",
          action: "tool",
          reason: `OpenCode asks before ${request.action}`,
        };
    }
  }

  /** Remember an `allow_session` decision: commands (in their directory) and paths match exactly. */
  allowForSession(call: PermissionCall): void {
    this.sessionAllow.add(this.key(call));
  }

  private shell(call: PermissionCall): PolicyDecision {
    const command = commandOf(call);
    const dir = this.workdir(call);
    // The folder first (#613), so an ordinary risk Full allows can't hide a run outside the worktree.
    const risk = mostSevere([
      workdirRisk([command], dir, this.ctx),
      classifyCommand(command, { ...this.ctx, dir }),
    ]);
    if (this.isReadOnly) {
      if (touchesCodeden(risk)) return this.credentialsDenial();
      // Agent sessions at `read_only` may run the project's checks; read-only roles may not.
      const reason = readOnlyCommandDenial(command, { allowChecks: !this.readOnly });
      return reason ? { kind: "deny", message: `This session is read-only: ${reason}.` } : ALLOW;
    }
    const refusal = this.runTimePaths.refusal(this.autonomy, risk, this.key(call));
    if (refusal) return { kind: "deny", message: refusal };
    return this.gate(risk, "command");
  }

  /** Read-only sessions never touch CodeDen's own credential files. */
  private credentialsDenial(): PolicyDecision {
    return {
      kind: "deny",
      message: this.readOnly
        ? "This session is read-only: CodeDen's own home and credential files are off limits. Act through CodeDen tools instead."
        : "This session has read-only permissions: CodeDen's own home and credential files are off limits. Report what you found instead.",
    };
  }

  private edit(paths: readonly string[]): PolicyDecision {
    if (this.isReadOnly) {
      return {
        kind: "deny",
        message: this.readOnly
          ? "This session is read-only: it cannot edit files. Act through CodeDen tools instead."
          : "This session has read-only permissions: it cannot edit files, commit or push. Report what you found instead.",
      };
    }
    return this.gate(this.firstRisk(paths, classifyWrite), "file_change");
  }

  /**
   * The verdict on a folder outside the worktree. The one of the user's SSH keys or AWS credentials
   * also holds files anyone may read (`~/.ssh/config`), so there the call itself is judged; one that
   * reads a key, or that can't be told, keeps the folder's verdict.
   */
  private folderRisk(dir: string, call: PermissionCall): RiskAssessment {
    const risk = classifyRead(dir, this.ctx);
    if (!touchesPersonalKey(dir, this.ctx) || !this.sparesKeys(dir, call)) return risk;
    return isSecretPath(dir) ? risky("secrets", `Reads the secrets file ${dir}`) : SAFE;
  }

  /** True when `call`, which reaches the key folder `dir`, is known to read no key there. */
  private sparesKeys(dir: string, call: PermissionCall): boolean {
    const tool = call.toolName ?? "";
    if (tool === "write") return true;
    if (tool === "shell") {
      // Run in `dir`, which may be the shell's folder without the call naming it. A variable or a
      // substitution may name a key only when it runs (`for f in $(ls); do cat $f; done`).
      const command = str(call.toolInput, "command");
      if (!command || /[$`%]/.test(command)) return false;
      return !asksAtEveryLevel(classifyCommand(command, { ...this.ctx, dir }));
    }
    // An edit that finds no match shows the file's lines, and a patch may move the file elsewhere.
    const file =
      tool === "patch"
        ? str(call.request.metadata, "filepath")
        : tool === "read" || tool === "edit"
          ? str(call.toolInput, "path")
          : undefined;
    if (!file) return false;
    const inside = isInside(
      resolveAgainst(file, this.ctx),
      resolveAgainst(dir, this.ctx),
      this.ctx,
    );
    return inside && !asksAtEveryLevel(classifyRead(file, this.ctx));
  }

  /** The verdict for every target: CodeDen's own credentials first, then the first risky one. */
  private firstRisk(
    targets: readonly string[],
    classify: (target: string, ctx: RiskContext) => RiskAssessment,
  ): RiskAssessment {
    return mostSevere(targets.map((target) => classify(target, this.ctx)));
  }

  /**
   * The level's gate (the same as Claude's): edits and commands (`supervisedAction`) always
   * ask in supervised mode; `alwaysRisky` asks for flagged calls even at full autonomy
   * (secrets reads). CodeDen's own credential files ask at every level and are refused for
   * read-only sessions.
   */
  private gate(
    risk: RiskAssessment,
    supervisedAction?: ApprovalAction,
    alwaysRisky = false,
  ): PolicyDecision {
    const codeden = touchesCodeden(risk);
    if (codeden && this.isReadOnly) return this.credentialsDenial();
    if (this.autonomy === "supervised") {
      if (risk.risky) return { kind: "ask", action: risk.action, reason: risk.reason };
      if (supervisedAction) {
        return {
          kind: "ask",
          action: supervisedAction,
          reason: "Supervised mode: every edit and command needs approval",
        };
      }
      return ALLOW;
    }
    if (!risk.risky) return ALLOW;
    // Unrestricted skips every approval but what every level asks about.
    if (this.autonomy === "unrestricted" && !asksAtEveryLevel(risk)) return ALLOW;
    const always = alwaysRisky || asksAtEveryLevel(risk);
    if (this.autonomy === "full" && risk.action !== "outside_worktree" && !always) return ALLOW;
    return { kind: "ask", action: risk.action, reason: risk.reason };
  }

  /**
   * What an approval for the session covers: a command in its working directory (the same
   * relative path elsewhere is another file), or the exact paths. A folder every level guards is
   * covered for the same input only: approving one file there says nothing of the others.
   */
  private key(call: PermissionCall): string {
    const { action, resources } = call.request;
    if (action === "shell") return `shell:${this.workdir(call)}\n${commandOf(call)}`;
    const key = `${action}:${[...resources].sort().join("\n")}`;
    const guarded =
      action === "external_directory" &&
      asksAtEveryLevel(this.firstRisk(resources.map(dirOf), classifyRead));
    if (!guarded) return key;
    const { id, metadata } = call.request;
    // The mapper gives an unfinished call an empty input, which names nothing: only this request.
    const known = Object.keys(call.toolInput ?? {}).length > 0;
    return `${key}\n${call.toolName}\n${known ? JSON.stringify([call.toolInput, metadata]) : id}`;
  }

  /** Where a shell call runs: its `workdir`, else the worktree. */
  private workdir(call: PermissionCall): string {
    const workdir = str(call.toolInput, "workdir");
    return workdir ? resolveAgainst(workdir, this.ctx) : this.ctx.cwd;
  }
}

/** The command an OpenCode `shell` ask is about: the tool input, else its parsed parts. */
export function commandOf(call: PermissionCall): string {
  return str(call.toolInput, "command") ?? call.request.resources.join(" && ");
}

/** `C:/work/other/*` -> `C:/work/other`. */
function dirOf(resource: string): string {
  return resource.replace(/[\\/]\*$/, "");
}
