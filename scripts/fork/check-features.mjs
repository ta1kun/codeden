#!/usr/bin/env node
// Checks that every fork-only feature in FORK.md is still wired in, so an upstream sync that
// drops one fails `pnpm test` instead of shipping without it.
//
//   node scripts/fork/check-features.mjs [root]    (root defaults to this checkout)
//
// One entry per feature section of FORK.md, same name. Each anchor is a file and a string that
// must be in it: the feature's own module, and the hook that wires it into an upstream file
// (the part a sync loses first). Prints OK/MISSING per feature; exits 1 if any is missing.
// When a sync moves a file, update the anchor and FORK.md in the same pull request.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** @type {{ name: string, anchors: [file: string, text: string][] }[]} */
export const FEATURES = [
  {
    name: "Gitea and Forgejo forge",
    anchors: [
      ["apps/server/src/services/github/forge.ts", "export interface Forge {"],
      ["apps/server/src/services/github/forge.ts", "export function forgeFor("],
      ["apps/server/src/services/gitea/forge.ts", "class GiteaForge implements Forge"],
      ["apps/server/src/services/gitea/wiring.ts", "new GiteaForges("],
      ["apps/server/src/services/container.ts", "giteaWiring(exec)"],
      ["apps/server/src/services/container.ts", "...gitea.projectDeps"],
      ["apps/server/src/services/container.ts", "giteaToken: gitea.giteaToken"],
      ["apps/server/src/routes/gitea.fork.ts", '.get("/gitea/servers"'],
      ["apps/server/src/routes/api.ts", '.route("/", giteaForkRoutes(s))'],
      ["apps/server/src/services/projects/project-service.ts", "withGiteaPick("],
      ["apps/server/src/services/projects/project-service.ts", "withGiteaCloneHint("],
      ["apps/server/src/services/projects/detect.ts", "giteaDetection("],
      ["apps/server/src/services/projects/reconcile.ts", "reconcileGitea("],
      ["apps/server/src/services/setup/checks.ts", "tea: checkTea"],
      ["apps/server/src/services/gitea/broker.ts", "export function sandboxRefusal("],
      ["apps/server/src/services/git-broker.ts", "return giteaCredential(runner, remoteUrl, repo"],
      ["apps/server/src/execution/sandboxes.ts", "sandboxRefusal(project)"],
      ["packages/contracts/src/entities/project.ts", 'z.enum(["github", "gitea"])'],
      ["packages/providers/src/policy/read-only.ts", 'if (name === "gt") return gtDenial(args)'],
      ["packages/providers/src/policy/read-only.ts", 'if (name === "tea") return teaDenial(args)'],
      ["packages/providers/src/policy/read-only-tea.ts", "export function teaDenial("],
      ["apps/web/src/lib/forge-host.ts", "export function cloneUrlFor("],
      ["apps/web/src/lib/api/client.ts", "CodeDenClient extends GiteaClientApi"],
      ["apps/web/src/components/setup/add-project-dialog.tsx", "client.giteaServers()"],
      ["apps/web/src/routes/project.tsx", "<ProjectForge project={project} />"],
      ["apps/web/src/components/project/project-header.tsx", "hostName(project)"],
      ["apps/server/src/services/factory/setup-state.ts", "connectionFor(projectId)"],
      ["apps/server/src/services/factory/setup-guide.ts", 'hostOf(project) === "Gitea"'],
      ["apps/server/src/services/factory/tutorial/facts.ts", 'hostOf(project) === "Gitea"'],
      ["apps/web/src/components/den/tutorial/questions.ts", "(this tutorial is GitHub only)"],
      ["apps/web/src/components/github/project-github.tsx", "<LocalRepositoryHint"],
      ["apps/web/src/components/workbench/github-panel.tsx", "<LocalRepositoryHint"],
      ["docs/fork/gitea.md", "## Design (§9 Forges)"],
      ["docs/github.md", "(fork/gitea.md)"],
    ],
  },
  {
    name: "Context meter chip",
    anchors: [
      ["apps/web/src/components/thread/thread-header.tsx", "<SessionContextChip"],
      ["apps/web/src/components/usage/context-chip.tsx", "export function SessionContextChip("],
      ["apps/web/src/lib/context-usage.ts", "export function contextReading("],
      ["apps/web/src/components/thread/thread-view.tsx", "<SessionContextChip"],
      ["apps/web/src/components/workbench/details-panel.tsx", "contextReading(usage)"],
      ["apps/server/src/services/sessions/snapshot.ts", "const usage = row.usage ?? null;"],
    ],
  },
  {
    name: "Alt+Enter inserts a newline",
    anchors: [
      [
        "apps/web/src/components/composer/composer-box.fork.ts",
        "export function insertNewlineOnAltEnter(",
      ],
      ["apps/web/src/components/composer/composer-box.tsx", "!e.shiftKey && !e.altKey"],
      ["apps/web/src/components/composer/composer.tsx", "insertNewlineOnAltEnter("],
      ["apps/web/src/components/orchestration/role-chat.tsx", "insertNewlineOnAltEnter("],
      ["apps/web/src/lib/shortcuts.ts", 'combo: "alt+enter"'],
    ],
  },
  {
    name: "Follow-up chips on one row",
    anchors: [
      ["apps/web/src/components/thread/followup-chips.tsx", "scroll-fade-x"],
      ["apps/web/src/components/thread/followup-chips.tsx", "wheelScrollsSideways"],
      ["apps/web/src/fork.css", "@utility scroll-fade-x"],
      ["apps/web/src/index.css", '@import "./fork.css";'],
      ["apps/web/src/lib/wheel-sideways.ts", "export function wheelToSideways("],
    ],
  },
  {
    name: "Run in terminal",
    anchors: [
      ["apps/web/src/lib/terminal-run.ts", "export const TerminalRunContext"],
      ["apps/web/src/components/shell/app-shell.fork.tsx", "<TerminalRunContext"],
      ["apps/web/src/router.tsx", '"@/components/shell/app-shell.fork"'],
      ["apps/web/src/components/thread/shell-code-block.tsx", "export function ShellCodeBlock("],
      ["apps/web/src/components/thread/markdown-renderer.tsx", "renderers: shellRenderers"],
      [
        "apps/web/src/components/workbench/terminal-view.tsx",
        "useTerminalRuns(termRef, runTarget)",
      ],
      ["apps/web/src/components/workbench/terminal-drawer.tsx", "runTarget={active === t}"],
    ],
  },
  {
    name: "New folder hardening",
    anchors: [
      ["apps/server/src/services/files/fs-browser.fork.ts", "accessSync(dir, constants.R_OK)"],
      ["apps/server/src/services/files/fs-browser.ts", "assertListable(parent);"],
      ["packages/contracts/src/api.ts", "charCodeAt(0) === 127"],
    ],
  },
  {
    name: "Clone folder",
    anchors: [
      ["packages/contracts/src/settings.ts", "cloneDir: z.string().min(1).nullable()"],
      ["apps/server/src/services/projects/clone-folder.ts", "export function checkCloneFolder("],
      ["apps/server/src/services/projects/project-service.ts", "cloneParent(source.parentDir"],
      ["apps/server/src/services/container.ts", "cloneDir: () => opts.settings.get()"],
      ["apps/server/src/routes/api.ts", "checkCloneFolder(cloneDir, s.paths.home)"],
      ["apps/web/src/components/setup/clone-into.tsx", "export function CloneInto("],
      ["apps/web/src/components/setup/add-project-dialog.tsx", "<CloneInto"],
      [
        "apps/web/src/components/settings/clone-folder.tsx",
        "export function CloneFolderSettingsSection(",
      ],
      ["apps/web/src/components/settings/sections-core.tsx", "<CloneFolderSettingsSection />"],
    ],
  },
  {
    name: "Agents may run Unrestricted per project",
    anchors: [
      ["packages/contracts/src/settings.ts", "agentsUnrestrictedProjects: z.array("],
      [
        "apps/server/src/services/sessions/permissions.ts",
        "agentsUnrestricted.includes(s.projectId)",
      ],
      [
        "apps/server/src/services/sessions/session-service.ts",
        "settings.autonomy.agentsUnrestrictedProjects,",
      ],
      ["apps/server/src/services/sessions/session-service.ts", "async lowerUnrestricted("],
      [
        "apps/server/src/services/sessions/reconfigure.ts",
        "allowedLevel(session.autonomy, session, agentsUnrestricted)",
      ],
      ["apps/server/src/services/sessions/launcher.ts", "this.deps.agentsUnrestricted?.()"],
      [
        "apps/server/src/services/container.ts",
        "agentsUnrestricted: () => opts.settings.get().autonomy.agentsUnrestrictedProjects",
      ],
      ["apps/server/src/routes/api.ts", ".lowerUnrestricted(turnedOff)"],
      ["apps/server/src/mcp/tools/orchestrator/projects.ts", "patch.autonomy === null &&"],
      [
        "apps/web/src/components/project/agents-unrestricted.tsx",
        "export function AgentsUnrestrictedRow(",
      ],
      [
        "apps/web/src/components/project/project-settings.tsx",
        "<AgentsUnrestrictedRow project={project} />",
      ],
      ["docs/security.md", "**Letting agents run Unrestricted in one project.**"],
    ],
  },
  {
    name: "Inline scripts don't ask about CodeDen's home",
    anchors: [
      ["packages/providers/src/policy/inline-code.ts", "const COMMENT = /^\\/?\\*+\\s/;"],
      ["packages/providers/src/policy/inline-code.ts", 'interpreter(bin) !== "python"'],
      ["packages/providers/src/policy/inline-code.ts", "export function inlineCodeFiles("],
      ["packages/providers/src/policy/codeden-home.ts", "export function besideWorktree("],
      ["packages/providers/src/policy/risk.ts", "besideWorktree(item, here)"],
    ],
  },
  {
    name: "Unrestricted asks about every guard",
    anchors: [
      ["packages/providers/src/policy/deletes.ts", "return mostSevere(found);"],
      ["packages/providers/src/policy/risk.ts", "return mostSevere([verdict, folder ?? SAFE]);"],
      ["packages/providers/src/policy/risk.ts", "of mounts(bin, args)"],
      ["packages/providers/src/policy/codeden-home.ts", "[target, ...braceAlternatives(target)]"],
      ["packages/providers/src/policy/copies.ts", "words: [dest], also }"],
      ["packages/providers/src/policy/codeden-command.ts", "linkTarget(bin, args, ctx)"],
      ["packages/providers/src/policy/variables.ts", "holdsSubstitution(rest, KNOWN_NAME)"],
      ["packages/providers/src/claude/permissions.ts", "this.runTimePaths.refusal("],
      ["packages/providers/src/opencode/policy.ts", "this.runTimePaths.refusal("],
    ],
  },
  {
    name: "SSH keys and AWS credentials ask at every level",
    anchors: [
      ["packages/providers/src/policy/personal-keys.ts", "export function personalKeyCommand("],
      ["packages/providers/src/policy/risk.ts", "personalKeyCommand(cmd, here)) ?? SAFE"],
      ["packages/providers/src/policy/risk.ts", "touchesPersonalKey(source, ctx)"],
      ["packages/providers/src/policy/targets.ts", "touchesPersonalKey(target, ctx)"],
      ["packages/providers/src/claude/tools.ts", "touchesPersonalKey(searched, ctx)"],
      ["packages/providers/src/opencode/policy.ts", "this.folderRisk(dirOf(resource), call)"],
      ["packages/providers/src/policy/shell.ts", "b.fromFile = true;"],
      ["docs/security.md", "**Reading your SSH keys and AWS credentials always asks.**"],
    ],
  },
  {
    name: "Agents edit with their file tool",
    anchors: [
      ["apps/server/src/services/orchestration/prompts.ts", "export const FILE_EDIT_RULE ="],
      ["apps/server/src/services/orchestration/prompts.ts", "FILE_EDIT_RULE}\n- Never start"],
      ["apps/server/src/mcp/prompt.ts", "import { CODEDEN_HOME_RULE, FILE_EDIT_RULE, rolePrompt }"],
      [
        "apps/server/src/services/factory/prompts.ts",
        "import { CODEDEN_HOME_RULE, FILE_EDIT_RULE }",
      ],
      [
        "apps/server/src/services/factory/prompts-scout.ts",
        "import { CODEDEN_HOME_RULE, FILE_EDIT_RULE }",
      ],
    ],
  },
  {
    name: "Esc stops the running turn",
    anchors: [
      ["apps/web/src/lib/shortcuts.ts", '{ id: "stopEsc", combo: "escape"'],
      ["apps/web/src/lib/shortcuts.ts", 'if (part === "escape") return "Esc";'],
      ["apps/web/src/components/composer/composer.tsx", 'const combo = shortcut("stopEsc").combo;'],
      [
        "apps/web/src/components/thread/thread-actions.tsx",
        'formatCombo(shortcut("stopEsc").combo)',
      ],
      [
        "apps/web/src/components/factory-view/scene/use-hover.ts",
        'document.addEventListener("keydown", onKey);',
      ],
    ],
  },
  {
    name: "Clean agent sessions",
    anchors: [
      ["packages/providers/src/claude/clean.ts", "disableAllHooks: true"],
      [
        "packages/providers/src/claude/adapter.ts",
        "await cleanSettings(resolveSettings, opts.cwd)",
      ],
      ["packages/providers/src/claude/session.ts", "cleanSettings: this.config.cleanSettings"],
      ["packages/providers/src/claude/options.ts", "...input.cleanSettings"],
      ["packages/contracts/src/settings.ts", "cleanSessions: z.record(z.string(), z.boolean())"],
      ["apps/server/src/services/sessions/launcher.ts", "{ cleanSession: true }"],
      ["apps/server/src/services/container.ts", "opts.settings.get().cleanSessions"],
      [
        "apps/web/src/components/project/project-settings.tsx",
        "<ProjectCleanSessionsRow project={project} />",
      ],
    ],
  },
  {
    name: "Phone notifications",
    anchors: [
      ["packages/contracts/src/settings.ts", "phone: PhoneNotificationSettings.prefault({})"],
      ["packages/contracts/src/api.ts", '"ntfy.token"'],
      ["apps/server/src/services/container.ts", "phoneNotifications: new PhoneNotifications({"],
      ["apps/server/src/server.ts", "services.phoneNotifications.start();"],
      ["apps/server/src/services/inbox-service.ts", "this.onReopened?.(item)"],
      ["packages/contracts/src/api.ts", '"gotify.token"'],
      ["apps/server/src/services/phone-notifications.ts", '"X-Gotify-Key"'],
      ["apps/server/src/routes/api.ts", '["server", "ntfy.token"]'],
      ["apps/server/src/routes/api.ts", '["gotifyServer", "gotify.token"]'],
      ["apps/server/src/routes/api.ts", '.route("/notifications/phone"'],
      ["apps/web/src/routes/settings.tsx", "<PhoneNotificationSection />"],
    ],
  },
  {
    name: "Projects get the height of the phone menu",
    anchors: [
      ["apps/web/src/components/shell/sidebar/sidebar.tsx", "{drawer && places}"],
      ["apps/web/src/components/shell/sidebar/sidebar.tsx", "<SidebarFooter compact={drawer} />"],
      ["apps/web/src/components/shell/sidebar/project-list.tsx", "useSensor(MouseDragSensor"],
    ],
  },
  {
    name: "The chat stays in view above a phone's keyboard",
    anchors: [
      ["apps/web/index.html", "interactive-widget=resizes-content"],
      [
        "apps/web/src/components/thread/transcript.tsx",
        "if (stick.current) virtualizer.scrollToEnd();",
      ],
      [
        "apps/web/src/components/composer/model-picker/trigger.tsx",
        "export const COMPOSER_TRIGGER_CLASS",
      ],
      [
        "apps/web/src/components/composer/session-options.tsx",
        "className={COMPOSER_TRIGGER_CLASS}",
      ],
      ["apps/web/src/components/composer/draft-options.tsx", "className={COMPOSER_TRIGGER_CLASS}"],
    ],
  },

  {
    name: "A project opens on its project manager",
    anchors: [
      ["apps/web/src/routes/project.tsx", 'return <Navigate to="/projects/$projectId/pm"'],
      ["apps/web/src/components/project/project-header.tsx", 'search: { tab: "sessions" }'],
      ["apps/web/src/lib/project-pages.ts", "export const projectHome = ("],
      ["apps/web/src/components/shell/sidebar/project-group.tsx", "{...projectHome(project)}"],
      ["apps/web/src/components/composer/composer-box.tsx", "focusToken === mountToken.current"],
    ],
  },
  {
    name: "Pull requests agents open themselves",
    anchors: [
      ["apps/server/src/services/github/sync.ts", "openingSession(this.deps.store, projectId"],
      ["apps/server/src/services/github/follow-up.ts", "endingPr(session, all, pr)"],
      ["apps/server/src/services/github/review-inbox.ts", "linkedLate(events"],
      ["apps/server/src/services/sessions/pr-feedback.ts", "linkedLate(events"],
      ["apps/server/src/services/orchestration/github-notices.ts", "linkedLate(events"],
      ["apps/server/src/services/inbox-service.ts", "opts.quiet || existing"],
      ["packages/providers/src/policy/pull-request-commands.ts", "asGhArgs(bin, words)"],
    ],
  },
];

/** Every feature with the anchors it is missing under `root` (empty when it is intact). */
export function checkFeatures(root) {
  return FEATURES.map(({ name, anchors }) => {
    const missing = [];
    for (const [file, text] of anchors) {
      let source;
      try {
        source = readFileSync(join(root, file), "utf8");
      } catch {
        missing.push(`${file}: file missing`);
        continue;
      }
      if (!source.includes(text)) missing.push(`${file}: no ${JSON.stringify(text)}`);
    }
    return { name, missing };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? fileURLToPath(new URL("../..", import.meta.url)));
  const results = checkFeatures(root);
  for (const { name, missing } of results) {
    console.log(`${missing.length ? "MISSING" : "OK     "} ${name}`);
    for (const line of missing) console.log(`        ${line}`);
  }
  if (results.some((r) => r.missing.length)) {
    console.log("\nA fork feature lost its anchor. See FORK.md: restore it, or update its anchor.");
    process.exit(1);
  }
}
