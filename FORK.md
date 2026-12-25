# FORK.md: what this fork carries on top of upstream

`ta1kun/codeden` is upstream `leonvanzyl/codeden` plus the features below. Upstream releases are
merged in regularly. A sync can silently drop or break a fork feature, so this file records each
feature well enough to find it, check it and put it back. A bad sync must be easy to undo.

- `node scripts/fork/check-features.mjs` checks each feature's anchors (a file plus a key string
  in it) and exits 1 if one is missing. `pnpm test` runs it
  (`scripts/fork/check-features.test.mjs`), so CI fails when a sync drops a feature.
- The checker has one entry per `###` feature section below, under the same name. The test
  checks that they match.

Zero conflicts can't be guaranteed. When upstream rewrites a component the fork hooks into (as
#742 did to the workspace UI in 0.8.0), the hook has to be put back by hand. The goal is the
smallest possible touch surface, remembered resolutions (git rerere) and CI that catches anything
lost.

## Rules

1. **Fork features live in their own files** where possible. They hook into upstream files with the
   smallest possible edit: an import plus one call, prop or wrapper. See the isolation plan below.
2. **Every fork feature has at least one test.** UI conveniences that AGENTS.md keeps out of unit
   tests (keys, layout) are covered by the anchor check in `scripts/fork/check-features.mjs`.
3. **Never squash fork PRs.** Merge them with `gh pr merge <n> -R ta1kun/codeden --merge`. A
   merge commit keeps the feature revertable (`git revert -m 1`) and re-applicable
   (`git cherry-pick -m 1`). A squash also loses the upstream history inside a sync PR.
4. **No fork-only database migrations.** `apps/server/drizzle/` only ever holds upstream's
   migrations, so rolling back a sync never leaves a migration chain only the fork knows. None of
   the features below adds one.
5. **Upstream PRs the fork carries stay byte-identical to the upstream PR.** That way, when
   upstream merges one, both sides made the same change and the sync merges cleanly. Don't refactor
   or isolate them. Once upstream merges one, drop its section here and its checker entry.
6. **Every feature PR updates this file and the checker in the same PR**, and so does every sync
   that moves a path. Keep the SHAs from `git log --merges --first-parent fork/main`.

## Sync procedure

Run these from a clone with both remotes: `origin` is upstream `leonvanzyl/codeden` and `fork` is
`ta1kun/codeden`. `V` is the upstream version being merged.

### Once per clone: remember conflict resolutions

```sh
git config rerere.enabled true && git config rerere.autoupdate true
```

This writes to the repository's own config (`.git/config`), not `~/.gitconfig`. Worktrees share
the common git directory, so every later sync in any worktree reuses resolutions already made. It
is set in the clone CodeDen works in (2026-12-13).

- Git records a resolution when the resolved merge is committed and replays it when the same
  conflict comes back: redoing a sync, re-applying a reverted sync, or a hunk upstream didn't touch
  again. If upstream rewrites the hunk, there is nothing to replay.
- With `autoupdate`, replayed files are staged. Review them with `git diff --cached` before
  committing. `git rerere forget <path>` drops a bad resolution.
- Records live in `.git/rr-cache`. They are not pushed, so a fresh clone starts empty. `git gc`
  prunes resolved records after 60 days. To keep them longer:
  `git config gc.rerereResolved 180`.

### Before a sync

```sh
V=0.8.0
git fetch origin --tags && git fetch fork
# Rollback point: tag the current fork main and push the tag.
git tag fork-pre-sync-$V fork/main
git push fork fork-pre-sync-$V
# Does the release change the database? Non-empty output means a migration: the backup below is required.
git diff --name-only fork/main v$V -- apps/server/drizzle/
```

**Back up CodeDen's data before the first start of the synced build.** A migration runs on that
start, and an older build can't be trusted with the migrated database.

1. Stop CodeDen: run `codeden stop`, or quit the desktop app.
2. Copy the whole data directory. That is `~/.codeden`, or the folder `--home` / `CODEDEN_HOME`
   names (layout in `docs/reference.md`). For example: `cp -a ~/.codeden ~/.codeden-pre-$V`. It
   holds:
   - `codeden.db` with its `-wal` and `-shm` files (the event log and projections). Copy them
     together, with CodeDen stopped.
   - `settings.json`.
   - `runner/` (the runner's event journal).
   - `wt/` (agent worktrees).
3. From 0.8.0 on, `docs/workspace-lifecycle.md` also says: back up the CodeDen home **and the
   repositories** before upgrading. Retention may release worktrees on the first start, and
   *Save and release* keeps its recovery refs (`refs/codeden/recovery/`) in each project's
   **common Git directory**. So back that up with the database (for example,
   `git clone --mirror <project> <backup>` or copy its `.git`).

### Merge

```sh
git switch -c codeden/sync-upstream-$V fork/main
git merge --no-ff v$V            # or origin/main at the release commit
# Resolve conflicts (rerere replays the ones it knows). Keep both sides' behaviour.
node scripts/fork/check-features.mjs
pnpm typecheck && pnpm lint && pnpm test
```

Then in the same PR:

- Update this file and the checker: paths, anchors, SHAs and the footprint numbers. Regenerate
  them with the commands under "Footprint audit".
- If upstream merged a PR the fork carries (see "Carried upstream PRs"), drop its section and
  its checker entry. Also delete its `changes/` fragment, because upstream's release already
  lists it. The fork merged the PR branch and upstream released a squash, so git keeps the fork's copy.
  Leftovers right now are `changes/` fragments of upstream PRs released in 0.7.16–0.7.20:
  `652-turn-providers-off`, `653-turn-timestamps`, `657-queue-stall`, `673-stale-triage-inbox`,
  `688-opencode-reasoning-effort`, `clone-reuse-existing-checkout`, `diff-panel-large-diffs`,
  `factory-held-issues-name-how-each-is-held`, `factory-merge-checks-drop-a-closed-pull-request`,
  `github-sync-*` (3) and `gpt-6.2-prices`, `triage-already-running`.
- Open the PR in the fork (base `main`). The user merges it with `--merge`.

### Restore one lost feature

```sh
git switch -c codeden/restore-<feature> fork/main
git cherry-pick -m 1 <merge sha>      # each of the feature's PR merges, oldest first (SHAs below)
# Resolve conflicts, then:
node scripts/fork/check-features.mjs && pnpm typecheck && pnpm lint && pnpm test
# PR in the fork, merged with --merge.
```

- `-m 1` applies everything the PR brought, relative to the main it was merged into. A part that
  is still there comes out empty or conflicts trivially.
- To restore one commit of a multi-part PR (such as #18), cherry-pick that commit without `-m`.
- Re-merging the feature's original branch does **nothing** if the feature was lost in a sync's
  conflict resolution. Its commits are already in main's history, so git reports "Already up to
  date". It only works after the feature's merge was reverted, and then you revert the revert
  instead.

### Roll back a whole sync

```sh
git switch -c codeden/revert-sync-$V fork/main
git revert -m 1 <sync merge sha>      # the "Merge pull request #N … sync-upstream-$V" commit
pnpm typecheck && pnpm lint && pnpm test
git diff fork-pre-sync-$V HEAD --stat # should show only changes merged after the sync
# PR in the fork, merged with --merge. Never force-push main and never reset it to the tag.
```

- **If the release had a database migration** (the `apps/server/drizzle/` check above): stop
  CodeDen, move the current data directory aside, put the backup from "Before a sync" back in its
  place, then start the reverted build. Data written since the upgrade (new sessions, events) is
  lost. Restore project repositories from their backup only if retention released something you
  need.
- **To sync that version again later,** first revert the revert (`git revert <revert sha>`).
  Otherwise git treats upstream's commits as already merged, and they never come back.

### Sync history

| Fork PR | Upstream | Merge commit on fork `main` |
|---|---|---|
| #5 (with Gitea work) | v0.7.14 | `2fbeb0df752c38d1294f813e25f6b9755bdbcf2d` |
| #10 | v0.7.16 | `e62d8db50520269d45ab5b4f02f74b74d304e41e` |
| #11 | v0.7.18 | `57ea73bec3890708f0d38a2688eec15a4f643e86` |
| #15 | v0.7.19 | `5b7a4952aba6297a6dd707d528c750c1b71aadeb` |
| #17 | v0.7.20 | `d4c2eb253fbc5653bf0ade6f373bc8b343fe3eb5` |
| #19 | v0.8.0, v0.10.0, v0.13.2 | `7b8497ec9e04cd6c10cedd4e8b88a3d883662cbf` |
| #23 | v0.13.3 (rollback tag `fork-pre-sync-0.13.3`) | `9c4212984450c77c8d69fa2db278e632d13992d1` |
| #25 | v0.13.4 (rollback tag `fork-pre-sync-0.13.4`) | see `git log --merges --first-parent fork/main` ("Merge pull request #25") |
| #39 | v0.14.0 and v0.14.1 (rollback tag `fork-pre-sync-0.14.0`, at `a426cdda`) | `16557cc8d91c7691de301f025629f87fa401f285` |
| #41 | v0.15.0 (rollback tag `fork-pre-sync-0.15.0`, at `594fd24e`) | the PR's merge commit (fill in at the next sync) |

#### v0.15.0 (2026-12-25)

- **What it brings:** one feature (#792): setup and Settings ask who does what, the builder's agent
  reviews its own change in a fresh session when Reviewers is on Automatic, and a failing reviewer is
  no longer restarted over and over.
- **No migration**, and nothing in `packages/providers/src/policy/`. The new choices
  (`factory.docs`, `reviewer` and `scout` in `settings.json`) default to Automatic.
- **One conflict**, the imports of `services/factory/loop.ts`: the fork's `hostOf` next to upstream's
  `builderFor`. The other 14 files both sides changed merged by themselves and were read.
- **Changes by itself on upgrade:** a reviewer on Automatic moves from a second provider to the
  builder's agent. A reviewer or scout with a chosen provider but no model or effort of its own runs
  at that provider's default, no longer at the one chosen for coding agents.
- **Fork fix in the same PR:** the tutorial's offer says that it is GitHub only, as
  `docs/fork/gitea.md` already claimed.

#### v0.14.1 (2026-12-25, same PR)

Merged on top of v0.14.0 without a conflict, and no fork line changed: one feature (#791, the Den's
guide, the tutorial and the Exposure world), no migrations, nothing in the providers or the
permissions. Two Gitea follow-ups of the v0.14.0 review came with it: the first commit of an empty
repository in guided setup, and a project's own links in the Den.

#### v0.14.0 (2026-12-25)

- **Migrations: five, all additive** (three new tables, `factory_requests`, `tutorials` and
  `factory_repositories`; two indexes; one nullable column, `usage_ledger.uncosted`). The fork adds
  none. A database migrated by v0.14.0 opens with v0.13.4's migrations folder, but running the whole
  0.13.4 app on one wasn't tried, and the event log then holds three event types 0.13.4 doesn't know
  (`factory.request.recorded`, `factory.repository.updated`, `tutorial.updated`). Going back means
  the backup.
- **How conflict-prone each feature was**, and what would make the next sync easier (not done here):

| Feature | Conflicts | A small change that would help |
|---|---|---|
| Gitea and Forgejo forge | 10 files: `container.ts`, `exec.ts`, `factory-service.ts`, `factory/sessions.ts`, `factory-panel.tsx`, `pipeline-diagram.tsx`, `pr-files.tsx`, `project-header.tsx`, `routes/project.tsx`, `DESIGN.md`/`security.md` context. New GitHub-only code also needed five guards that no conflict pointed at | Drop the purely cosmetic "GitHub" rewordings (`meta.ts`, `pipeline-diagram.tsx`), or send them upstream as one wording PR (isolation plan, item 4) |
| Context meter chip | `thread-header.tsx`, `details-panel.tsx` (against its own PR branch) | None left: the fork now has the PR's version, `context-window.fork.tsx` is gone |
| Follow-up chips on one row | `followup-chips.tsx`: the wrapper re-indents the list | A fork `ChipRow` wrapper (isolation plan, item 14); upstream has touched the file now |
| Run in terminal | `router.tsx`, one import line | None |
| Clone folder | none of its own (`container.ts` shares lines with Gitea) | None |
| Agents may run Unrestricted per project | `container.ts`, `security.md` | None: goes away when #766 merges |
| Clean agent sessions | `container.ts`, `adapter.ts`, `session.ts` | None: goes away when #783 merges |
| Phone notifications | `routes/settings.tsx` | None: goes away when #782 merges |
| Esc stops the running turn | `thread-header.tsx`: the Stop button moved to `thread-actions.tsx` | None: goes away when #779 merges |
| Unrestricted asks about every guard, SSH keys and AWS credentials | `DESIGN.md`, `security.md` only; no policy code | None |
| Alt+Enter, New folder hardening, Inline scripts, Agents edit with their file tool | none | None |

### Carried upstream PRs

Open upstream PRs the fork carries byte-identical (rule 5). Each also has a feature section below.

| Fork feature | Upstream PR | Fork merge it came in |
|---|---|---|
| [Context meter chip](#context-meter-chip) | #778, from `ta1kun:codeden/send-the-context-meter-chip-093e` at `2f045a46` | fork #8, #9; the PR's version since the v0.14.0 sync |
| [Agents may run Unrestricted per project](#agents-may-run-unrestricted-per-project) | #766 (issue #765), from `ta1kun:codeden/agents-unrestricted-switch` at `b02c36cf` | fork #28, updated in the v0.14.0 sync |
| [Inline scripts don't ask about CodeDen's home](#inline-scripts-dont-ask-about-codedens-home) | #764 (issue #763), from `ta1kun:codeden/upstream-inline-script-false-positives` at `cce28fb2` | fork #27 `94540e05` (first commit), fork #29 `d8ec3e39`, fork #30 `63f4ada5` (the bracket fix) |
| Run-time paths, part of [Unrestricted asks about every guard](#unrestricted-asks-about-every-guard) | #787 (issue #786), open, from `ta1kun:codeden/run-time-paths` at `6a9b10ca`: only the refusal of paths known when the command runs. Not merged as a branch: the fork has the same behaviour from `codeden/unrestricted-guards` | fork #37 `65747cae` |
| [Agents edit with their file tool](#agents-edit-with-their-file-tool) | #775 (issue #774), from `ta1kun:codeden/built-in-agent-rule-edit-with-d0c5` at `8772daf3` | fork #31 `7726f39b2f703f93bfc916f2f3f0482bb866ec48` |
| [Esc stops the running turn](#esc-stops-the-running-turn) | #779 (issue #777), from `ta1kun:codeden/esc-stops-the-running-turn-bdb7` at `e888b536` | fork #33 `1316af48`, updated in the v0.14.0 sync |
| [Phone notifications](#phone-notifications) | #782 (issue #780), from `ta1kun:codeden/phone-notifications-via-ntfy-when-06fb` at `84c0b800` | fork #34 `b9f9eb6c`, Gotify: fork #36 `0c6aa184`, updated in the v0.14.0 sync |
| [Clean agent sessions](#clean-agent-sessions) | #783 (issue #781), from `ta1kun:codeden/clean-agent-sessions-no-personal-1e62` at `8e2e34f1` | fork #35 `22447d8e`, updated in the v0.14.0 sync |
| [A project opens on its project manager](#a-project-opens-on-its-project-manager) | #794 (issue #793), from `ta1kun:codeden/project-opens-on-pm` at `e56b5d2a` | fork #40 `594fd24e` |

### Carried upstream PRs that upstream now ships

v0.13.3 (2026-12-17) released four PRs the fork carried and v0.13.4 (2026-12-18) released the
fifth, so their sections and checker entries are gone. Their files are upstream's version now, and
their `changes/` fragments were deleted.

| Former fork feature | Upstream PR | Fork merge it came in |
|---|---|---|
| Unrestricted permission level (v0.13.4, with #762) | #696 | `8eb03ff3acdb1c629176b9e5c6a82ea4890180fa` (#696 at `f3bb9099`, in #24 `420180d2`; replaced `4c32d714`) |
| Batched runner events | #668 | `21cb6e5a9b410376f0e4ce952a13a6b821528ed3` |
| New folder in the folder picker | #728 | `847605095aac58a3075634d7db21b98d0afc8613` (#18) |
| Add project dialog on a phone | #739 | `847605095aac58a3075634d7db21b98d0afc8613` (#18) |
| Photos and Files when attaching on touch | #740 | `847605095aac58a3075634d7db21b98d0afc8613` (#18) |

v0.14.0, v0.14.1 and v0.15.0 (2026-12-25) shipped none of the carried PRs and replaced no fork
feature.

Upstream's #728 lacks two checks of the fork's hardening (`86837ab3`), which stay as
[New folder hardening](#new-folder-hardening).

## Features

Each footprint table lists the **upstream-owned** files the feature edits: lines added and removed
in `git diff v0.13.2...fork/main`, and how many upstream commits touched the file in the 60 days
before v0.13.2. A file is **hot** when upstream touched it 10 or more times: that is where syncs
conflict. Shared files count in full for each feature that edits them. **Before** is fork `main`
`b055c888` (2026-12-14, Clone folder included), **after** is the isolation PR
(`codeden/fork-isolation` with that `main` merged in, 2026-12-14). Both are measured against
upstream v0.13.2.

**Base now: upstream v0.15.0** (2026-12-25). The per-feature tables stay as measured against the
version they name (v0.13.2 to v0.14.1); the totals against v0.15.0 are in "Footprint audit".
`git diff --stat v0.15.0 fork/main -- <file>` gives a file's fork lines now.

### Gitea and Forgejo forge

Projects whose repository lives on a Gitea or Forgejo server get issues, PRs, checks, evidence,
the factories and Docker sandboxes, through the user's `gt` (gitea-cli) or `tea` login.

| Fork PR | What | Merge commit |
|---|---|---|
| #2 | Forge seam, `services/gitea/`, `tea` | `c3717f58ccfd786f7461e66fd8c9f25dca02462e` |
| #3 | Repository-host hint for a non-GitHub origin | `bccc05a5434f46f340d81e055e598cc85634f965` |
| #4 | `gt` (gitea-cli), with `tea` as fallback | `ca23e8027cc18b0d32a68f4ba5796d7d977145af` |
| #5 | Host Select in Add project, Gitea wherever a project meets its host (**also carries the upstream v0.7.14 merge**) | `2fbeb0df752c38d1294f813e25f6b9755bdbcf2d` |
| #6 | Evidence files, automatic revert, host-aware factory notes | `3602fb9970454be2b493c3ea59ac2b21fd9a5d73` |
| #7 | Docker sandboxes for Gitea projects | `1b5adb07792fe6c4b455ca23e97d2a80f6dcabca` |

Upstream issue: leonvanzyl/codeden#682 (open). The upstream-clean version, fork PR #1, was closed.

**Key files and symbols**

- Seam (server): `Forge` and `forgeFor()` in `apps/server/src/services/github/forge.ts`. The GitHub
  side is in `forge-github.ts` and `forge-github-factory.ts`, CLI hints in `forge-cli.ts`.
- Gitea (server): `apps/server/src/services/gitea/`, with `GiteaForge`, `GiteaForges`, `GiteaAuth`
  (`gt.ts`, `tea.ts`, `cli.ts`), `remote.ts`, `revert.ts` and `attachments.ts`. Wired by
  `giteaWiring(exec)` in `services/gitea/wiring.ts`: `services/container.ts` calls it once and
  spreads its parts (`...gitea.projectDeps`, `giteaToken: gitea.giteaToken`, `gitea.forges`), and
  `projectForgeOf()` gives the factory its `forgeOf` (in `container.ts` and `factory-service.ts`).
- Projects: `services/projects/forge-choice.ts` and `gitea-projects.ts` (`GiteaProjectDeps`,
  `withGiteaPick`, `withGiteaCloneHint`, `detectFolder`, `setProjectForge`, `projectForgeInfo`),
  `detect-gitea.fork.ts` (`giteaDetection`) and `reconcile-gitea.fork.ts` (`reconcileGitea`,
  `giteaRemoteHint`). `project-service.ts`, `detect.ts` and `reconcile.ts` keep one call each. The
  routes (`POST /api/projects/detect`, `GET`/`PUT /api/projects/:id/forge`, `GET
  /api/gitea/servers`, and a middleware on `POST /api/projects/:id/refresh` that reloads the Gitea
  logins) are in `routes/gitea.fork.ts` (`giteaForkRoutes`), mounted in `routes/api.ts` before
  `projectRoutes`.
- Sandboxes: `giteaCredential()`, `repoCloneUrl()` and `sandboxRefusal()` in
  `services/gitea/broker.ts`. `services/git-broker.ts` keeps the `credentialFor` hook and
  `execution/sandboxes.ts` imports `sandboxRefusal`.
- Setup: `services/setup/check-tea.ts` (`tea: checkTea` in `checks.ts`).
- Contracts: `Forge` (`z.enum(["github", "gitea"])`) in `packages/contracts/src/entities/project.ts`.
  The Gitea request and response schemas are in `packages/contracts/src/gitea-api.ts`
  (`export * from "./gitea-api"` in `index.ts`).
- Risk policy: `gtDenial` in `packages/providers/src/policy/read-only-gt.ts` and `teaDenial` in
  `read-only-tea.ts`, both dispatched in `read-only.ts`. Logins are listed in `provider-logins.ts`
  and `login-names.ts`.
- Web: `lib/forge-host.ts` (`cloneUrlFor`, `hostName`), `ProjectForge` (in
  `components/project/project-forge.tsx`, used in `routes/project.tsx`), `LocalRepositoryHint`
  (in `components/github/repository-hint.tsx`, used in `project-github.tsx` and `github-panel.tsx`)
  and the host Select in `components/setup/add-project-dialog.tsx` (`client.giteaServers()`). The
  client calls are in `lib/api/gitea-api.fork.ts` (`GiteaClientApi`, which `CodeDenClient` extends;
  `...httpGiteaApi(http)` in `http-client.ts`) and `lib/api/mock/gitea.fork.ts` (`mockGiteaApi`).
- Guided setup and the Den (v0.14.0): `hostOf(project)` in `services/factory/setup-state.ts` (reads
  the project's own server's sign-in, and asks for the first commit of an empty repository),
  `setup-guide.ts` (never asks github.com about a Gitea repository, and creates none for one),
  `setup-mode.ts`, `tutorial/facts.ts` (the tutorial is GitHub only) and its offer's text in
  `apps/web/src/components/den/tutorial/questions.ts` (+2/-1), `GITEA_LOGIN` and
  `giteaCommit` in `mcp/tools/factory-setup/index.ts`, the Gitea paragraph of
  `services/orchestration/factory-guide.ts`, `hostOfUrl` in
  `apps/web/src/components/den/live/needs.ts`, and `isOwnRepository` in `den/model/links.ts` (a
  link opens without asking only on the exact origin and repository path of the project's own
  issues and pull requests). CodeDen never pushes to Gitea in guided setup, and doesn't check that
  the person did: after the local commit the status goes on to the mode. The project's tab label is in
  `components/project/project-header.tsx`.
- Docs: `docs/fork/gitea.md` (user guide, what is GitHub only, design, remote runners), linked from
  `docs/github.md`.

**Tests**

- `apps/server/test/`: `gitea-forge`, `gitea-remote`, `gitea-cli`, `gitea-evidence`,
  `gitea-revert`, `forge-choice`, `forge-prompts`, `git-broker-gitea`, `project-create-gitea`,
  `project-docker-gitea`, `factory-gitea-notes`, `gitea-preview` (all `.test.ts`),
  `gitea-routes.fork.test.ts` and `factory-setup-gitea.fork.test.ts`.
- `apps/web/test/den-links.fork.test.ts`.
  They use the fake server `support/fake-gitea.ts`.
- `packages/contracts/test/gitea-api.fork.test.ts`.
- `packages/providers/test/gt-policy.test.ts` and `tea-policy.test.ts`.
- `apps/web/test/add-project-gitea.test.tsx` and `repository-hint.test.tsx`.

**Check by hand**

1. With `gt auth status` (or `tea login list`) showing your server, open **Add project → Clone**.
   The host Select lists GitHub and your Gitea server.
2. On a project whose origin is on that server, **Settings → Repository host** shows **Gitea /
   Forgejo**, and the project tab reads **Gitea** with its issues and PRs.

**Footprint:** 103 upstream files, +1794/-801 before; **98 files, +1125/-777 after** (shared
files counted in full). What is left is mostly the forge seam and the wording (see "What can't
shrink" in the isolation plan).

| Upstream file | Before | After | Upstream commits, 60 days |
|---|---|---|---|
| `apps/web/src/components/setup/add-project-dialog.tsx` (shared with Clone folder; #739 is upstream since v0.13.3) | +187/-70 | +187/-70; +140/-30 against v0.13.3 | 4 |
| `apps/server/src/services/factory/github-port.ts` | +72/-160 | +72/-160 | 17 **hot** |
| `apps/server/src/services/factory/github-port-prs.ts` | +42/-56 | +42/-56 | 7 |
| `packages/providers/src/policy/read-only-tools.ts` | +131/-0 | 0 | 3 |
| `apps/server/src/services/github/github-service.ts` | +64/-73 | +64/-73 | 10 **hot** |
| `apps/server/src/services/github/issues.ts` | +32/-89 | +32/-89 | 4 |
| `apps/server/src/services/git-broker.ts` | +100/-8 | +21/-6 | 1 |
| `packages/contracts/test/projects-api.test.ts` | +108/-0 | +31/-0 (New folder only); 0 against v0.13.3 | 1 |
| `apps/server/src/services/projects/project-service.ts` (shared with Clone folder) | +95/-15 | +23/-16 | 12 **hot** |
| `apps/server/src/services/projects/reconcile.ts` | +70/-6 | +8/-1 | 2 |
| `apps/server/src/services/github/sync.ts` | +22/-51 | +22/-51 | 7 |
| `apps/server/src/services/github/pull-requests.ts` | +24/-44 | +25/-44 | 7 |
| `packages/contracts/src/api.ts` (shared with Clone folder, New folder hardening) | +59/-1 | +34/-1 (New folder +25, Clone folder +3/-1); +10/-2 against v0.13.3 (Gitea +6, Clone folder +3/-1, hardening +1/-1) | 37 **hot** |
| `packages/contracts/src/index.ts` | 0 | +1/-0 | 57 **hot** |
| `apps/web/src/lib/api/mock/projects.ts` | +54/-1 | +1/-1 | 9 |
| `apps/web/src/lib/api/mock/index.ts` | 0 | +2/-0 | 30 **hot** |
| `packages/contracts/src/entities/project.ts` | +36/-1 | +36/-1 | 12 **hot** |
| `packages/contracts/src/projects-api.ts` | +35/-0 | 0 | 4 |
| `apps/server/src/services/github/pr-files.ts` | +22/-11 | +22/-11 | 4 |
| `docs/DESIGN.md` | +24/-9 | +9/-2 (Unrestricted only); 0 against v0.13.4 | 252 **hot** |
| `docs/github.md` | +31/-0 | +2/-0 | 8 |
| `apps/server/src/mcp/prompt.ts` | +24/-4 | +24/-4; +22/-4 against v0.13.4 | 10 **hot** |
| `apps/server/src/services/automations/triage.ts` | +19/-8 | +19/-8 | 10 **hot** |
| `apps/server/src/services/sessions/pr-feedback.ts` | +23/-4 | +23/-4 | 3 |
| `apps/server/src/services/github/attach.ts` | +18/-6 | +18/-6 | 6 |
| `apps/server/src/services/container.ts` (shared with Clone folder) | +23/-3 | +12/-1 | 64 **hot** |
| `apps/server/src/services/projects/detect.ts` | +22/-2 | +3/-1 | 4 |
| `apps/server/src/services/factory/queue.ts` | +14/-9 | +14/-9 | 9 |
| `apps/server/src/services/github/projection.ts` | +14/-8 | +14/-8 | 3 |
| `apps/server/src/services/factory/prompts.ts` | +13/-4 | +13/-4 | 26 **hot** |
| `apps/server/src/services/factory/sessions.ts` | +16/-1 | +16/-1 | 40 **hot** |
| `apps/web/src/lib/api/client.ts` | +16/-0 | +5/-1; +2/-1 against v0.13.3 | 46 **hot** |
| `apps/web/src/routes/project.tsx` | +12/-3 | +12/-3 | 17 **hot** |
| `apps/web/src/components/factory/meta.ts` | +7/-7 | +7/-7 | 15 **hot** |
| `apps/server/src/db/rows.ts` | +11/-2 | +11/-2 | 24 **hot** |
| `apps/web/src/lib/api/http-client.ts` | +12/-0 | +5/-0; +2/-0 against v0.13.3 | 41 **hot** |
| `apps/server/src/services/factory/merge.ts` | +5/-4 | +5/-4 | 14 **hot** |
| `docs/remote-runners.md` | +6/-3 | 0 | 12 **hot** |
| `apps/server/src/routes/api.ts` (shared with Clone folder) | +11/-1 | +5/-0 | 31 **hot** |
| `apps/server/src/services/factory/context.ts` | +9/-0 | +9/-0 | 18 **hot** |
| `apps/web/src/components/factory/factory-panel.tsx` | +3/-2 | +3/-2 | 21 **hot** |

<details><summary>About 60 more upstream files with fewer than 20 changed lines (mostly "GitHub" → "GitHub or Gitea" wording and host-aware links)</summary>

Changed by the isolation: `routes/projects.ts` +18/-1 → 0, `routes/github.ts` +12/-0 → 0,
`README.md` +2/-2 → 0, `docs/troubleshooting.md` +1/-0 → 0, `services/factory/factory-service.ts`
+4/-0 → +2/-0, `execution/sandboxes.ts` +18/-8 → +18/-7, `policy/read-only.ts` +7/-2 → +7/-1.

Hot ones (figures from v0.8.0): `services/factory/loop.ts` +2/-1 (36),
`services/factory/status.ts` +1/-1 (24), `services/factory/checks.ts` +1/-1 (14),
`mcp/tools/pm/sessions.ts` +3/-1 (11), `components/factory/limits-editor.tsx` +2/-2 (20),
`test/support/factory-env.ts` +3/-0 (17) and `components/setup/checklist.tsx` +1/-0 (11).

Others (under 10 commits): `factory/github-port-revert.ts` +8/-11,
`project/project-execution.tsx` +15/-3, `workbench/github-panel.tsx`
+6/-9, `github/remote-check.tsx` +10/-4, `policy/provider-logins.ts` +14/-0, `services/exec.ts`
+10/-3, `github/pr-files.tsx` +7/-6, `github/github-bits.tsx` +9/-3,
`automations/triage-prompts.ts` +7/-4, `policy/login-names.ts` +10/-0, `setup/check-base.ts`
+10/-0, `factory/github-port-comments.ts` +5/-5, `github/project-github.tsx` +7/-3,
`factory/hold.ts` +2/-5, `pm/github.ts` +4/-3, `pm/issue-trust.ts`
+4/-3, `github/follow-up.ts` +4/-3, `factory/failures.ts` +4/-3, `github/attach-evidence.ts`
+5/-2, `contracts/src/github.ts` +5/-2, `factory/prompts-revert.ts` +6/-1,
`sessions/clone-workspace.ts` +5/-1, `factory/closed-issues.ts` +3/-2, `factory/intake.ts` +3/-2,
`factory/controls.ts` +4/-1, `github/client.ts` +5/-0, `factory/autonomy-dialog.tsx` +2/-2,
`policy/read-only-options.ts` +3/-1, `factory/lessons.ts` +3/-1, `sessions/setup-gate.ts` +2/-1,
`github/pr-details.tsx` +2/-1, `setup/checks.ts` +2/-0, `factory/revert.ts` +1/-0,
`setup/setup-service.ts` +1/-0. These files have one line each: `factory/classify.ts`,
`factory/comment-trust.ts`, `github/comment-on-issue.ts`, `shared/helpers.ts`, `factory/scout.ts`,
`automations/templates-gallery.tsx`, `automations/trigger-editor.tsx`, `contracts/src/execution.ts`,
`github/create-pull-request.ts`, `cards/notice-cards.tsx`, `lib/factory.ts`,
`factory/pipeline-diagram.tsx` and `inbox/inbox-actions.tsx`.

</details>

### Context meter chip

A **Context N%** chip in every chat's header shows how full the model's context is. Clicking it
opens the figures and **Compact now**.

Sent upstream as leonvanzyl/codeden#778; drop this section and its files when that merges.

| Fork PR | What | Merge commit |
|---|---|---|
| #8 | Chip in the header, shared helper | `e0a5f97fa97ebebb55b6f3c72a8646cf6efec6ad` |
| #9 | Shows the last figure as soon as a chat opens (snapshot carries usage) | `d96bdedb51a7fa99c1245300e430e9c0e984d92e` |

- **Key files:** `SessionContextChip` and `CompactNowButton` (in
  `apps/web/src/components/usage/context-chip.tsx`) and `contextReading()` (in
  `apps/web/src/lib/context-usage.ts`). The chip is used in `thread/thread-header.tsx` and, for the
  PM and orchestrator pages' own headers, `thread/thread-view.tsx`. The snapshot's `usage` is set in
  `services/sessions/snapshot.ts` and declared as `SessionSnapshot.usage` in
  `packages/contracts/src/ws.ts`. The details panel's `ContextWindow` (`workbench/details-panel.tsx`)
  shows the same percent and colour.
- **Branch:** since the v0.14.0 sync the fork has the upstream PR's version (`2f045a46`), so its own
  `usage/context-window.fork.tsx` is gone. If #778 changes in review, merge the branch again.
- **Tests:** `apps/web/test/context-usage.test.ts`.
- **Check by hand:** open a chat that has finished a turn. **Context N%** sits next to the cost
  chip, and clicking it shows `N K / M K tokens` and **Compact now**. On a phone the header has no
  room for it: the figure is in the **Details** panel.

**Footprint:** 8 upstream files, +46/-35 before; 7 files, +22/-1 after.

| Upstream file | Before | After | Upstream commits, 60 days |
|---|---|---|---|
| `apps/web/src/components/workbench/details-panel.tsx` | +22/-35 | +3/-1 | 11 **hot** |
| `packages/contracts/src/ws.ts` | +7/-0 | +7/-0 | 8 |
| `packages/contracts/test/api.test.ts` | +5/-0 | 0 | 22 **hot** |
| `apps/web/src/components/usage/session-cost.tsx` | +4/-0 | +4/-0 | 3 |
| `apps/server/src/services/sessions/snapshot.ts` | +3/-0 | +3/-0 | 1 |
| `apps/web/src/components/thread/thread-header.tsx` | +2/-0 | +2/-0 | 21 **hot** |
| `docs/orchestration.md` | +2/-0 | +2/-0 | 21 **hot** |
| `apps/web/src/lib/transcript/reducer.ts` | +1/-0 | +1/-0 | 7 |

### Alt+Enter inserts a newline

In every composer, Alt+Enter (Option+Enter on macOS) inserts a newline like Shift+Enter. Enter
still sends.

- **PR:** fork #12, `b908ee716709be1afcfeb6f8d4cd474e8f96cb02`.
- **Key files:** `insertNewlineOnAltEnter()` (in
  `apps/web/src/components/composer/composer-box.fork.ts`) and the Alt check in `isSendKey` (in
  `composer-box.tsx`). The helper is called in `composer/composer.tsx` and
  `orchestration/role-chat.tsx`. The shortcut row is `combo: "alt+enter"` in `lib/shortcuts.ts`.
- **Tests:** the anchor check in `scripts/fork/check-features.test.mjs` (keyboard conveniences get
  no unit test, per AGENTS.md).
- **Check by hand:** in any composer, type `a`, press Alt+Enter, type `b`. That gives two lines and
  nothing is sent. Enter then sends both lines.

| Upstream file | Before | After | Upstream commits, 60 days |
|---|---|---|---|
| `apps/web/src/components/composer/composer-box.tsx` (Photos, #740, is upstream since v0.13.3) | +66/-17 (Alt+Enter +16/-2) | +52/-17 (Alt+Enter +2/-2); +2/-2 against v0.13.4 (#729 edited the file, not these lines) | 9 |
| `apps/web/src/components/composer/composer.tsx` | +2/-0 | +2/-0 | 16 **hot** |
| `apps/web/src/components/orchestration/role-chat.tsx` | +2/-0 | +2/-0 | 6 |
| `apps/web/src/lib/shortcuts.ts` | +2/-0 | +2/-0 | 6 |
| `docs/workbench.md` | +1/-1 | +1/-1 | 32 **hot** |

### Follow-up chips on one row

The follow-up suggestion chips stay on one row that scrolls sideways, with an edge fade, and the
mouse wheel scrolls it.

| Fork PR | What | Merge commit |
|---|---|---|
| #13 | One scrolling row, `scroll-fade-x` | `dedefe39de693e529563be50c5eff144cb827331` |
| #14 | Mouse wheel scrolls the row | `1a795e1a028bbc92c43e423b3f4eb7fd87a9b7ef` |

- **Key files:** `FollowupChips` (in `apps/web/src/components/thread/followup-chips.tsx`), the
  `@utility scroll-fade-x` utility (in `apps/web/src/fork.css`, imported by `index.css` with
  `@import "./fork.css";`) and `wheelToSideways()` and `wheelScrollsSideways` (in
  `apps/web/src/lib/wheel-sideways.ts`).
- **Tests:** `apps/web/test/wheel-sideways.test.ts`.
- **Check by hand:** with the window under 500 px wide and a reply that has several follow-ups,
  the chips sit in one row, and the mouse wheel over them scrolls the row sideways.

| Upstream file | Before | After | Upstream commits, 60 days |
|---|---|---|---|
| `apps/web/src/components/thread/followup-chips.tsx` | +67/-60 | +67/-60 | 2 |
| `apps/web/src/index.css` | +41/-0 | +1/-0 | 10 **hot** |

### Run in terminal

Shell code blocks in chat (`bash`, `sh`, `shell`, `zsh`, `console`, `terminal`) and code blocks
with no language at all get a **Run in terminal** button. It types the command into the bottom
terminal drawer and runs it (a multi-line command asks first). Blocks tagged with any other
language (`text`, `log`, `ts`…) get no button, and neither do phones or focus mode.

- **PR:** fork #16, `0db2feec181ff705e1a1be124c5099928e8cc50e`. Untagged blocks: the isolation PR.
- **Key files:** `shellCommand()`, `runInTerminal()`, `useTerminalRuns()` and `TerminalRunContext`
  (in `apps/web/src/lib/terminal-run.ts`) and `ShellCodeBlock`, `shellRenderers` and
  `rehypeUntaggedCode` (in `apps/web/src/components/thread/shell-code-block.tsx`, registered in
  `markdown-renderer.tsx`; the rehype step tags plain blocks so the renderer can match them). The
  provider is `AppShellWithTerminalRun` in `shell/app-shell.fork.tsx`, which `router.tsx` imports
  as `AppShell`. `terminal-view.tsx` calls `useTerminalRuns(termRef, runTarget)`.
- **Tests:** `apps/web/test/terminal-run.test.ts`.
- **Check by hand:** ask an agent to reply with a ```` ```bash ```` block containing `echo hi`,
  then click **Run in terminal**. The bottom terminal opens and prints `hi`. A plain ```` ``` ````
  block gets the button too, a ```` ```text ```` block doesn't.

**Footprint:** 4 upstream files, +104/-82 before; 4 files, +11/-3 after.

| Upstream file | Before | After | Upstream commits, 60 days |
|---|---|---|---|
| `apps/web/src/components/shell/app-shell.tsx` (the wrapper re-indented it; conflicted in a trial merge with v0.8.0) | +84/-80 | 0 | 12 **hot** |
| `apps/web/src/router.tsx` | 0 | +1/-1 | 23 **hot** |
| `apps/web/src/components/workbench/terminal-view.tsx` | +16/-0 | +6/-0 | 2 |
| `apps/web/src/components/thread/markdown-renderer.tsx` | +3/-1 | +3/-1 | 1 |
| `apps/web/src/components/workbench/terminal-drawer.tsx` | +1/-1 | +1/-1 | 3 |

### New folder hardening

Two checks on top of upstream's New folder (`POST /api/fs/mkdir`, upstream #728 since v0.13.3)
that upstream's version lacks:

- **Readable parent only.** `createDirectory()` refuses a parent the server can't read (`R_OK`),
  with `403 folder_unreadable`. The folder browser can't list such a folder, so this keeps the API
  from creating folders where the UI could never show them, such as a write-only drop folder.
- **No DEL in folder names.** `FolderName` refuses DEL (`U+007F`) along with the other control
  characters, so a name can't hide or garble characters in listings and terminals.

Upstream's code already follows links to where they point before its CodeDen-data and `.git`
check. The fork keeps the test for it (a symlink into CodeDen's data is refused), which upstream's
test file lacks.

- **Source:** fork hardening `86837ab3f2a055dfdda5ff5e86eeab3a08dc909a` inside fork #18
  (`847605095aac58a3075634d7db21b98d0afc8613`), moved to a fork-owned file in the v0.13.3 sync.
  Worth sending upstream as a small PR; drop this section once upstream has both checks.
- **Key files:** `assertListable()` in `apps/server/src/services/files/fs-browser.fork.ts`, called
  once in `createDirectory()` (`fs-browser.ts`), and `charCodeAt(0) === 127` in `FolderName`
  (`packages/contracts/src/api.ts`).
- **Tests:** `apps/server/test/fs-create-directory.fork.test.ts` (DEL, the symlink, and a `0o300`
  parent; the last one is skipped on Windows and as root).
- **Check by hand:** run `mkdir -m 300 /tmp/drop`, then `POST /api/fs/mkdir` (with the install
  token) and `{"parent": "/tmp/drop", "name": "x"}`. It answers 403 and creates nothing.
- **Footprint:** `fs-browser.ts` +2/-0 (an import and a call) and `contracts/src/api.ts` +1/-1
  (37 commits, **hot**).

### Clone folder

Add project shows where a clone goes (**Clone into** `<parent>/<repo>`), and **Change** picks the
parent with the folder browser (sent as `parentDir`). **Save as default** and **Settings → General
→ Projects → Clone folder** store it as `projects.cloneDir`, which the server uses when a request
names no folder, so MCP `create_project` follows it too. Empty means `~/codeden-projects`. The
server refuses a parent that isn't an absolute path to an existing, writable folder, or that is
inside CodeDen's home (symlinks followed), both when the setting is saved and at clone time.

- **PR:** fork #21, `b055c888315a987863184b1ff3958c332b42569a`.
- **Key files:**
  - Contracts: `projects.cloneDir` in `packages/contracts/src/settings.ts`.
  - Server: `checkCloneFolder()` and `cloneParent()` in
    `apps/server/src/services/projects/clone-folder.ts`. Hooks: `cloneParent(source.parentDir, …)`
    in `project-service.ts` `clone()`, the `cloneDir`/`dataHome` deps in `services/container.ts`,
    and the check before `s.settings.update(patch)` in `routes/api.ts` (`PATCH /api/settings`).
  - Web: `CloneInto` in `components/setup/clone-into.tsx` (used in `add-project-dialog.tsx`) and
    `CloneFolderSettingsSection` in `components/settings/clone-folder.tsx` (used in
    `sections-core.tsx`).
- **Tests:** `apps/server/test/clone-folder.test.ts` and the `Settings.projects.cloneDir`
  round-trip in `packages/contracts/test/settings.test.ts`.
- **Check by hand:** open **Add project → Clone**, type `octo/demo`. The line reads **Clone into**
  `~/codeden-projects/demo`. **Change**, pick a folder: the line follows and **Save as default**
  appears; after saving, **Settings → General → Clone folder** shows it. Cloning into a folder
  where `<repo>` already exists and isn't empty shows the error under the line.

Built fork-owned from the start (`clone-folder.ts`, `clone-into.tsx`, `settings/clone-folder.tsx`,
`clone-folder.test.ts` and `changes/clone-folder.md`), with one-line hooks in upstream files. The
isolation PR changed none of its lines; it only took the Gitea lines out of the files they share.

### Agents may run Unrestricted per project

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). Since v0.13.4
(#696) every session an agent starts runs at Full at most. A project's **Settings** tab now has
**Agents may run Unrestricted in this project**, off by default, with a destructive confirmation
before it turns on. While it is on, the sessions the factory, the project's PM, the orchestrator
and automations start there, accepted triage decisions, and forks or hand-offs of their work get
the project's level, Unrestricted included. What every level asks about (CodeDen's own home and
credentials, the agent CLIs' logins, agents' own allow-lists) still asks; the orchestrator and PMs
stay read-only; automation definitions still refuse `unrestricted`. Turning it off moves the
project's open agent sessions back to Full at once. No database migration: the list lives in
`settings.json`.

- **Branch:** `codeden/agents-unrestricted-switch` (`b02c36cf`, updated for v0.14.0), upstream PR
  #766 (issue #765), merged as-is by fork #28 (`codeden/fork-carry-agents-unrestricted`). Drop
  this section, its checker entry and `changes/agents-unrestricted-switch.md` once upstream ships
  it. If #766 changes in review, merge the updated branch into the fork again.
- **Key files:**
  - Contracts: `autonomy.agentsUnrestrictedProjects` in `packages/contracts/src/settings.ts`.
  - Server: `unrestrictedRefused` / `allowedLevel` (`agentsUnrestricted.includes(s.projectId)`) in
    `services/sessions/permissions.ts`; the list passed at creation and `PATCH`
    (`session-service.ts`), in `updateSession` / `applyPendingConfig` (`reconfigure.ts`) and at
    launch (`launcher.ts`, the `agentsUnrestricted` dep wired in `services/container.ts`);
    `SessionService.lowerUnrestricted`, called from `PATCH /api/settings` in `routes/api.ts`;
    `update_project` refusing `autonomy: null` on an Unrestricted Settings default
    (`mcp/tools/orchestrator/projects.ts`).
  - Web: `AgentsUnrestrictedRow` in `components/project/agents-unrestricted.tsx`, mounted in
    `project-settings.tsx`; `levelFor` in `lib/project-permissions.ts` follows the switch.
  - Docs: `docs/security.md` (Permissions) and `docs/DESIGN.md` §11.2.
- **Tests:** `apps/server/test/unrestricted-sessions.test.ts` (switch off and on, project A and B,
  PATCH, automation runs, forks, triage, launch options and the credential guard, `update_project`,
  turning it off) and the round-trip in `packages/contracts/test/settings.test.ts`.
- **Check by hand:** set a project's **Permissions** to Unrestricted. Turn the switch on: the
  confirmation appears, and only **Let agents run Unrestricted** turns it on. Ask the project's PM
  to start a session: its Permissions picker shows Unrestricted. Turn the switch off: that session
  shows Full.

**Footprint** (upstream-owned files, against v0.13.4; upstream commits in the last 60 days):
22 files, +495/-89, of which the tests are +273/-52 and the new `agents-unrestricted.tsx` +66.

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `apps/server/src/services/sessions/session-service.ts` | +40/-5 | 58 **hot** |
| `apps/server/src/services/sessions/permissions.ts` | +28/-10 | 3 |
| `apps/server/src/services/sessions/launcher.ts` | +14/-3 | 33 **hot** |
| `apps/server/src/routes/api.ts` | +12/-0 | 36 **hot** |
| `packages/contracts/src/settings.ts` | +10/-0 | 33 **hot** |
| `apps/web/src/components/project/sessions-keeping-level.tsx` | +9/-2 | 1 |
| `apps/web/src/lib/project-permissions.ts` | +9/-6 | 3 |
| `apps/server/src/services/sessions/reconfigure.ts` | +7/-3 | 6 |
| `apps/server/src/mcp/tools/orchestrator/projects.ts` | +6/-0 | 8 |
| `apps/server/src/mcp/prompt.ts` (shared with Gitea) | +5/-3 | 12 **hot** |
| `docs/security.md` | +4/-2 | 60 **hot** |
| `docs/DESIGN.md` | +2/-1 | 264 **hot** |
| `apps/web/src/components/project/project-settings.tsx` | +2/-0 | 7 |
| `apps/server/src/services/container.ts` (shared with Gitea, Clone folder) | +1/-0 | 72 **hot** |
| `apps/server/src/services/automations/approval.ts` | +1/-1 | 2 |
| `apps/web/src/components/thread/unrestricted-confirm.tsx` | +1/-1 | 1 |

**Footprint:** 9 upstream files, +60/-5 of Clone folder's own lines, the same before and after.
Whole-file totals of the shared ones are in the Gitea table.

| Upstream file | Before | After | Upstream commits, 60 days |
|---|---|---|---|
| `apps/web/src/components/setup/add-project-dialog.tsx` (shared with Gitea) | +22/-2 | +22/-2 | 4 |
| `packages/contracts/src/settings.ts` | +11/-0 | +11/-0 | 29 **hot** |
| `packages/contracts/test/settings.test.ts` | +10/-0 | +10/-0 | 9 |
| `apps/server/src/services/projects/project-service.ts` (shared with Gitea) | +6/-1 | +6/-1 | 12 **hot** |
| `packages/contracts/src/api.ts` (JSDoc of `parentDir`) | +3/-1 | +3/-1 | 37 **hot** |
| `apps/server/src/routes/api.ts` (shared with Gitea) | +3/-0 | +3/-0 | 31 **hot** |
| `apps/server/src/services/container.ts` (shared with Gitea) | +2/-0 | +2/-0 | 64 **hot** |
| `apps/web/src/components/settings/sections-core.tsx` | +2/-0 | +2/-0 | 27 **hot** |
| `docs/getting-started.md` | +1/-1 | +1/-1 | 30 **hot** |

### Inline scripts don't ask about CodeDen's home

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). An inline
script (`python3 - <<'EOF'`, `python3 -c`, `node -e`) that only edits files in its worktree asked
at every level, Unrestricted included, when its text held a comment's opening (`'/** text'`, read
as a wildcard from the root, so reaching CodeDen's home) or a `../` import path (beside the
worktree, inside CodeDen's home). A comment's opening is now one file, unless the code may expand a
wildcard (a glob call, a shell it runs, backticks outside Python); a plain `../x` that the script
only rewrites as text and that stays in `<home>/wt/<project>` is read without the home rule.
CodeDen's credentials, other projects, other worktrees the code opens and real wildcards still ask
at every level. A bracket expression is read as a shell reads it: a backwards range such as the
`r-f` in a Markdown wiki link `[[watchtower-fleet]]` no longer makes the pattern invalid (which
reached everywhere), and a class holding a POSIX set, a `\` or a backwards range stands for any
text in its folder name, so `~/.c[[:alpha:]]deden/install-token` now asks.

- **Branch:** `codeden/upstream-inline-script-false-positives` (`cce28fb2`, on upstream v0.13.4),
  upstream PR #764 (issue #763). Fork #27 merged its first commit (`5909f833`) from
  `codeden/classifier-inline-script-false-positives`; fork #29 merged the branch as-is, with the
  fragment's rename, the Python backticks fix and `os.posix_spawn` in `RUNS`; the next fork PR
  merged it as-is again with the bracket expression fix (`cce28fb2`). Drop this section, its checker entry and
  `changes/763-inline-script-false-positives.md` and `changes/763-bracket-wildcards.md` once
  upstream ships it. If #764 changes in review,
  merge the updated branch into the fork again.
- **Key files:** `inlineCodePaths`, `expandsWildcards` and `inlineCodeFiles` in
  `packages/providers/src/policy/inline-code.ts`; `besideWorktree` in `policy/codeden-home.ts`;
  their use in `policy/risk.ts` (the inline-code loop of `classifySimple`); `bracket` in
  `policy/wildcard.ts` and `asPath` in `policy/secrets.ts` (POSIX sets in a path).
- **Tests:** `packages/providers/test/risk-code-reads.test.ts`, "literals a script edits as text"
  (what no longer asks, the `[[watchtower-fleet]]` note edit included, and what still asks at
  Auto, Full and Unrestricted) and "inlineCodePaths";
  `packages/providers/test/codeden-credentials-bypasses.test.ts`, "bracket expressions read as the
  shell reads them".
- **Check by hand:** in an Unrestricted session, have the agent run a `python3 - <<'EOF'` script
  that `replace`s a JSDoc comment holding Markdown backticks in a worktree file: it runs without an
  approval. `python3 -c "print(open('<home>/install-token').read())"` still asks.

**Footprint** (upstream-owned files, against v0.13.4; upstream commits in the last 60 days):
10 files, +252/-20, of which the tests are +110/-2.

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `packages/providers/test/risk-code-reads.test.ts` | +71/-0 | 1 |
| `packages/providers/test/codeden-credentials-bypasses.test.ts` | +36/-0 | 2 |
| `packages/providers/test/codeden-credential-copies.test.ts` | +3/-2 | 2 |
| `packages/providers/src/policy/wildcard.ts` | +57/-7 | 3 |
| `packages/providers/src/policy/inline-code.ts` | +42/-7 | 2 |
| `packages/providers/src/policy/codeden-home.ts` | +21/-0 | 8 |
| `packages/providers/src/policy/risk.ts` | +9/-3 | 34 **hot** |
| `packages/providers/src/policy/secrets.ts` | +3/-1 | 7 |
| `changes/763-inline-script-false-positives.md` | +5/-0 | new |
| `changes/763-bracket-wildcards.md` | +5/-0 | new |

### Unrestricted asks about every guard

A carried upstream-first branch (rule 5: byte-identical, not isolated). Its behaviour change below is
upstream PR #787 (issue #786, open, `codeden/run-time-paths` at `6a9b10ca`); the fix has no public
upstream PR (upstream issue #695 is the level itself). Six commits, the
last four review follow-ups:

- **Fix.** At Unrestricted an ordinary path outside the worktree hid a guarded one named after it
  (`rm -rf ~/x ~/.codex` ran). Deletes, `tee`, `find` and the folder a command runs in are all
  weighed now and the most severe verdict wins, `{a,b}` groups included. A guarded folder handed to
  a container (`docker run -v ~/.codeden:/x`) asks. No rule was loosened: new
  readings of a word are judged on top of the word as written. The reviews dropped a first version's
  exceptions for ordinary commands (own-worktree mounts, `git grep` patterns, commit texts, …) and
  its rewriting of a saved `$(pwd)`, so `cd ~/.codex; h=$(pwd); cd /x; rm -rf "$h"` runs, as upstream.
- **Behaviour change.** At Unrestricted a write or delete to a path only known when the command runs
  (`rm -rf "$X/dist"`) is refused once, with a reason asking for the literal path; the same call
  again asks the user. A path that names a guard anyway (`rm -rf ~/.codex/$X`) asks directly.
  Claude Code and OpenCode only: ACP has no field for a refusal's reason.

- **Branch:** `codeden/unrestricted-guards` (`e362d097`, on upstream v0.13.4), merged as-is by
  `codeden/fork-carry-unrestricted-guards`. Drop this section, its checker entry and
  `changes/695-unrestricted-guards.md` and `changes/695-run-time-paths.md` once upstream ships it.
- **Key files:** in `packages/providers/src/policy/`: `deletes.ts`, `risk.ts` (`classifySimple`),
  `codeden-home.ts` (`outsideGuards`), `local-words.ts` (mounts, links),
  `variables.ts` (`KNOWN_NAME`), `copies.ts` (`also`), `run-time-paths.ts`; `denial` in `src/claude/permissions.ts` and
  `decide` in `src/opencode/policy.ts`.
- **Tests:** `packages/providers/test/unrestricted-guards.test.ts`.
- **Check by hand:** in an Unrestricted session, ask the agent to run `rm -rf "$NOPE/dist"`: it is
  refused with a reason and nobody is asked. Sent again unchanged, it opens an approval.

**Footprint** (upstream-owned files, against v0.13.4; upstream commits in the last 60 days):
22 files, +485/-50, of which 5 are new (+336) and the tests are +225/-4.

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `packages/providers/src/policy/variables.ts` | +16/-4 | 3 |
| `packages/providers/src/policy/deletes.ts` | +21/-16 | 7 |
| `packages/providers/src/policy/risk.ts` (shared with Inline scripts) | +28/-10 | 34 **hot** |
| `packages/providers/src/policy/codeden-home.ts` (shared with Inline scripts) | +20/-3 | 8 |
| `packages/providers/src/policy/codeden-command.ts` | +7/-0 | 3 |
| `packages/providers/src/claude/permissions.ts` | +11/-3 | 10 **hot** |
| `packages/providers/src/policy/assessment.ts` | +9/-4 | 5 |
| `policy/provider-logins.ts`, `secrets.ts`, `copies.ts`, `targets.ts` | +6/-0, +7/-0, +7/-2, +4/-2 | 4, 7, 3, 3 |
| `packages/providers/src/opencode/policy.ts` | +4/-0 | 6 |
| `docs/DESIGN.md`, `docs/security.md` | +1/-1, +1/-1 | 264, 60 **hot** |

### SSH keys and AWS credentials ask at every level

Fork behaviour the user asked for, with no upstream issue or PR. Upstream lets Full and Unrestricted
read `~/.ssh/id_*` and `~/.aws` without asking. Here such a read asks at every level, like an agent
CLI's login (`always: true`):

- **Guarded**, in the user's home only: every file in `~/.ssh` but `config`, `config.d/`,
  `known_hosts*`, `authorized_keys*` and `*.pub`, and everything in `~/.aws`; the folders themselves,
  wildcards, container mounts, and Claude's Read and Grep, too.
- **Runs as before:** what uses a key without showing it (`ssh -i`, `git`, `ssh-add`, `ssh-keygen`,
  `ansible --private-key`, `aws`), listings, `stat`, `chmod`, and writes and deletes there.
- **OpenCode:** its `external_directory` ask names only the folder, so `folderRisk` judges the call and
  keeps the ask unless the call is known to read no key. An `edit` or `patch` of a key asks: a failed edit
  shows the file's lines. An approval for the session covers the same input only.
- **Rule to keep:** the verdict is added to the others in `classifyCommand`, after the `??` chain, never
  inside it: there it hid verdicts on CodeDen's home, and read-only sessions lost their refusal.

- **Branch:** `codeden/ask-personal-keys` (`186ae532`, on top of `codeden/unrestricted-guards`), merged
  as-is by `codeden/fork-carry-ask-personal-keys`.
- **Key files:** `packages/providers/src/policy/personal-keys.ts` (fork-owned: the whole rule). Hooks:
  `risk.ts` (`classifyCommand`, container mounts), `targets.ts` (`classifyRead`), Grep in
  `src/claude/tools.ts`, `folderRisk` and `key` in `src/opencode/policy.ts`, and `from` (the files of
  `<`) in `shell-builder.ts`, `shell.ts` and `variables.ts`.
- **Tests:** `packages/providers/test/personal-keys.test.ts`. Two upstream tests expect the new verdict:
  `risk-code-reads.test.ts` and `risk-ps-file-paths.test.ts`.
- **Check by hand:** in an Unrestricted session, ask the agent to read `~/.ssh/nope` (no such file): it
  opens an approval. `ls ~/.ssh` doesn't.

**Footprint** (against `codeden/unrestricted-guards`; upstream commits in the last 60 days):
19 files, +545/-22, of which 3 are new (+429).

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `packages/providers/src/policy/risk.ts` | +7/-0 | 34 **hot** |
| `packages/providers/src/policy/shell-builder.ts`, `shell.ts`, `variables.ts` | +7/-0, +1/-0, +2/-1 | 2, 10, 3 |
| `packages/providers/src/policy/targets.ts` | +6/-1 | 3 |
| `packages/providers/src/claude/tools.ts` | +6/-0 | 6 |
| `packages/providers/src/opencode/policy.ts` | +55/-5 | 6 |
| `docs/DESIGN.md`, `docs/security.md` | +3/-1, +17/-4 | 264, 60 **hot** |

### Agents edit with their file tool

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). Inline edit
scripts (`python3 - <<EOF`, `sed -i`, `perl -pi`) and shell writes to variable paths (`cd $var`,
`> $f`) made the risk classifier ask, writes to variable paths at every level, Unrestricted
included: on 34,080 real agent commands, about 200 asks from inline edit scripts and about 230 from
variable paths. Loosening the classifier further opened bypasses, so CodeDen's own prompts now carry
`FILE_EDIT_RULE` beside `CODEDEN_HOME_RULE` wherever that rule goes (agent sessions, PM and
orchestrator, factory builders, reviewers, scout and area reviewers): edit with the file-editing
tool, the project's formatters and generators are fine, and write literal paths in shell commands
that write, move or delete files. Worded as a condition ("When you change files") so it fits the
read-only roles, and provider-neutral. A fresh install gets it without editing any CLAUDE.md.

- **Branch:** `codeden/built-in-agent-rule-edit-with-d0c5` (`8772daf3`, on upstream v0.13.4),
  upstream PR #775 (issue #774), merged as-is by `codeden/fork-carry-agent-edit-rule`. Drop this
  section, its checker entry and `changes/774-agent-edit-rule.md` once upstream ships it. If #775
  changes in review, merge the updated branch into the fork again.
- **Key files:** `FILE_EDIT_RULE` in `apps/server/src/services/orchestration/prompts.ts` (and its
  `SHARED` section); `agentPrompt` in `apps/server/src/mcp/prompt.ts`; `WORK_RULES` and the
  reviewer prompt in `services/factory/prompts.ts`; the plan round and area reviewer prompts in
  `services/factory/prompts-scout.ts`.
- **Tests:** none (prompt wording isn't tested). The checker anchors the constant and its uses.
- **Check by hand:** ask a new agent session to quote its "How to work" rules: "When you change
  files, use your file-editing tool" follows the CodeDen home rule.

**Footprint** (upstream-owned files, against v0.13.4; upstream commits in the last 60 days):
5 files, +23/-3.

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `apps/server/src/services/orchestration/prompts.ts` | +10/-0 | 10 **hot** |
| `apps/server/src/services/factory/prompts.ts` (shared with Gitea) | +3/-1 | 26 **hot** |
| `apps/server/src/services/factory/prompts-scout.ts` | +3/-1 | 7 |
| `apps/server/src/mcp/prompt.ts` (shared with Gitea, Unrestricted per project) | +2/-1 | 12 **hot** |
| `changes/774-agent-edit-rule.md` | +5/-0 | new |

### Esc stops the running turn

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). Esc does what
the Stop button does in a session, the PM chat and the orchestrator chat: from the composer once its
`@` / `/` suggestions are closed, and from anywhere outside a text field, editor or terminal when no
dialog, menu, popover, palette or image viewer is open. Ctrl/⌘+. is unchanged. One `window` keydown
listener in `Composer` skips keys already marked handled (Radix layers dismiss in a `document`
capture listener with `preventDefault`; the composer's suggestions too), auto-repeat and IME input,
so one press never closes a layer and stops a turn. The factory scene's hover card now takes Esc
first (on `document`, with `preventDefault`).

- **Branch:** `codeden/esc-stops-the-running-turn-bdb7` (`e888b536`, updated for v0.14.0),
  upstream PR #779 (issue #777), merged as-is by `codeden/fork-carry-esc-stops-turn`; the only
  conflict was the shortcuts table in `docs/workbench.md`, next to the Alt+Enter row (both kept).
  Drop this section, its checker entry and `changes/777-esc-stops-turn.md` once upstream ships it.
  If #779 changes in review, merge the updated branch into the fork again.
- **Key files:** the `stopEsc` entry and `formatCombo`'s "Esc" in `apps/web/src/lib/shortcuts.ts`;
  the Esc listener and the suggestions' Esc in `apps/web/src/components/composer/composer.tsx`; the
  Stop tooltip in `apps/web/src/components/thread/thread-actions.tsx`; `useHover` in
  `apps/web/src/components/factory-view/scene/use-hover.ts`.
- **Tests:** none (a keyboard shortcut, AGENTS.md keeps those out of unit tests). The checker
  anchors the registry entry, the listener, the tooltip and the hover card's listener.
- **Check by hand:** in a running session, Esc in the composer stops the turn; with **Shift+?**
  open, Esc only closes the dialog; with `/` suggestions open, Esc only closes them; with focus on
  the page (not a text field), Esc stops the turn. In the Den, **Stop the factory** asks which way
  to stop, and Esc stops nothing (the listener lives in the app's `Composer`, which the Den doesn't
  use).

**Footprint** (upstream-owned files, against v0.13.4; upstream commits in the last 60 days):
6 files, +61/-13.

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `apps/web/src/components/composer/composer.tsx` (shared with Alt+Enter) | +37/-7 | 16 **hot** |
| `apps/web/src/components/factory-view/scene/use-hover.ts` | +9/-4 | 2 |
| `apps/web/src/components/thread/thread-header.tsx` (shared with Context meter chip) | +5/-1 | 21 **hot** |
| `apps/web/src/lib/shortcuts.ts` (shared with Alt+Enter) | +4/-0 | 6 |
| `docs/workbench.md` (shared with Alt+Enter) | +1/-1 | 34 **hot** |
| `changes/777-esc-stops-turn.md` | +5/-0 | new |

### Clean agent sessions

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). A project
switch, off by default, that starts the project's Claude sessions without settings hooks and
plugins. The launch gets a `--settings` override: `disableAllHooks`, plus `enabledPlugins: false`
for each plugin the SDK's `resolveSettings` reports, except `@builtin` ones. CLAUDE.md, permission
rules, user skills and MCP servers still load, and CodeDen's gate (an SDK callback hook and
`canUseTool`) keeps running. The repository's own hooks are off too: Claude Code can't spare them.

- **Branch:** `codeden/clean-agent-sessions-no-personal-1e62` (`8e2e34f1`, updated for v0.14.0),
  upstream PR #783 (issue #781), merged as-is by `codeden/fork-carry-clean-sessions`. Conflicts:
  `container.ts`, `launcher.ts` (next to Agents may run Unrestricted per project) and `settings.ts`
  (next to Clone folder); both sides kept. Drop this section, its checker entry and
  `changes/781-clean-agent-sessions.md` once upstream ships it. If #783 changes in review, merge the
  updated branch into the fork again.
- **Key files:** `packages/providers/src/claude/clean.ts` and its call in `adapter.ts`; `settings`
  in `packages/providers/src/claude/options.ts`; `cleanSession` in
  `apps/server/src/services/sessions/launcher.ts`; `Settings.cleanSessions`,
  `SessionOptions.cleanSession` and `capabilities.cleanSessions` in `packages/contracts/src/`;
  `apps/web/src/components/settings/clean-sessions.tsx`.
- **Tests:** `packages/providers/test/claude-clean-session.test.ts`,
  `packages/contracts/test/clean-sessions.test.ts` and the launcher case in
  `apps/server/test/mcp-token-reopen.test.ts`.
- **Check by hand:** turn the switch on in a project's **Settings** tab and start a Claude session:
  no hook runs show in its turns, and a risky command still asks.

**Footprint** (upstream-owned files, against v0.13.4; upstream commits in the last 60 days):
14 files, +73/-8, plus 5 new files (+155).

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `apps/server/src/services/container.ts` (shared) | +1/-0 | 72 **hot** |
| `apps/server/src/services/sessions/launcher.ts` (shared with Agents may run Unrestricted) | +4/-1 | 33 **hot** |
| `apps/server/test/mcp-token-reopen.test.ts` | +13/-0 | 1 |
| `apps/web/src/components/project/project-settings.tsx` | +2/-0 | 7 |
| `apps/web/src/components/settings/token-saver.tsx` | +4/-4 | 2 |
| `apps/web/src/lib/api/mock/fixtures/world.ts` | +1/-0 | 24 **hot** |
| `docs/DESIGN.md` | +1/-0 | 264 **hot** |
| `docs/getting-started.md` | +7/-0 | 32 **hot** |
| `docs/security.md` | +1/-0 | 60 **hot** |
| `packages/contracts/src/provider.ts` | +11/-0 | 25 **hot** |
| `packages/contracts/src/settings.ts` (shared with Clone folder) | +6/-0 | 33 **hot** |
| `packages/providers/src/claude/adapter.ts` | +10/-2 | 19 **hot** |
| `packages/providers/src/claude/options.ts` | +8/-1 | 10 |
| `packages/providers/src/claude/session.ts` | +4/-0 | 21 **hot** |

### Phone notifications

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). **Settings →
Notifications → Phone notifications**, off by default, through ntfy (the default) or Gotify: when an
approval, a question, a pull request ready for review or a failed session opens in the inbox, the
server posts the project's name and the kind to the user's ntfy topic or Gotify server, and nothing
else about the item. Items gather for two seconds, so a burst is one message per project and kind; a
closed item raised again notifies anew. The tokens are the keychain secrets `ntfy.token` (optional)
and `gotify.token` (required, sent in the `X-Gotify-Key` header), each removed when its server
changes. No database migration: the settings live in `settings.json` (`notifications.phone`).

- **Branch:** `codeden/phone-notifications-via-ntfy-when-06fb` (`84c0b800`, updated for v0.14.0),
  upstream PR #782 (issue #780), merged as-is by `codeden/fork-carry-phone-notifications` and, with
  Gotify, by `codeden/fork-carry-gotify`; the only conflict was in `PATCH /api/settings`
  (`routes/api.ts`), next to the Clone folder check (both kept). Drop this section, its checker entry and `changes/780-phone-notifications.md` once upstream
  ships it. If #782 changes in review, merge the updated branch into the fork again.
- **Key files:** `PhoneNotificationSettings` in `packages/contracts/src/phone-notifications.ts`;
  `PhoneNotifications` in `apps/server/src/services/phone-notifications.ts` (wired in
  `services/container.ts`, started in `server.ts`), `InboxService.onReopened`, and
  `routes/phone-notifications.ts`; `PhoneNotificationSection` in
  `apps/web/src/components/settings/phone-notifications.tsx`. User guide:
  `docs/phone-notifications.md`.
- **Tests:** `apps/server/test/phone-notifications.test.ts`, the token's removal in
  `apps/server/test/api-routes.test.ts` and the round-trip in
  `packages/contracts/test/notification-settings.test.ts`.
- **Check by hand:** turn on **Send to my phone**, subscribe to the topic in the ntfy app and press
  **Send test**; pick **Gotify**, set its server and application token, and test again. Then have a Supervised session ask for an approval: the phone shows "Approval
  needed" with the project's name.

**Footprint** (against v0.13.4; upstream commits in the last 60 days): 27 files, +1055/-11, of
which 7 are new files (+867). The upstream files it edits most or that are hot:

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `apps/web/src/lib/api/http-features.ts` | +18/-1 | 7 |
| `apps/server/src/routes/api.ts` (shared with Gitea, Clone folder, Unrestricted per project) | +21/-0 | 36 **hot** |
| `apps/server/src/services/container.ts` (shared with Gitea, Clone folder, Unrestricted per project) | +11/-0 | 72 **hot** |
| `apps/server/src/services/inbox-service.ts` | +9/-1 | 9 |
| `apps/web/src/routes/settings.tsx` | +7/-1 | 13 **hot** |
| `apps/web/src/lib/api/feature-apis.ts` | +7/-0 | 13 **hot** |
| `apps/web/src/lib/api/client.ts`, `http-client.ts` (shared with Gitea) | +3/-0, +2/-0 | 47, 44 **hot** |
| `apps/server/src/server.ts` | +2/-0 | 49 **hot** |
| `packages/contracts/src/settings.ts`, `api.ts`, `index.ts` | +2/-0, +4/-0, +1/-0 | 33, 38, 64 **hot** |
| `docs/DESIGN.md`, `docs/security.md` | +2/-0, +2/-2 | 264, 60 **hot** |

### Projects get the height of the phone menu

A branch meant for upstream (rule 5: merged as-is, not isolated). In the slide-out menu (phones and
tablets) the header and **New session** stay, Home, Inbox, Orchestrator and Search scroll together
with the projects, and Skills and tools, Usage and Settings are one row at the foot. The menu opens
with the project on screen in view. Only a mouse drags a project to reorder it: a finger scrolls the
list, and the project's **⋯** menu moves it. The desktop sidebar is unchanged.

- **Branch:** `codeden/phone-menu-give-the-projects-f7d6` (built on v0.15.0), merged by
  `codeden/fork-mobile-menu-projects`; the only conflict was the "Phones and tablets" paragraph of
  `docs/DESIGN.md`, next to the Context meter chip's (both kept). Upstream PR #797 (issue #796).
  Drop this section, the checker entry and `changes/796-phone-menu-projects.md` once upstream ships
  it.
- **Key files:** `drawer` in `apps/web/src/components/shell/sidebar/sidebar.tsx`; `compact` in
  `sidebar-footer.tsx`; `MouseDragSensor` in `project-list.tsx`; `useProjectOnScreen` in
  `apps/web/src/lib/active-project.ts`.
- **Tests:** none (presentation). `apps/web/e2e/mobile-layout.spec.ts` opens the menu.
- **Check by hand:** on a phone with many projects, swipe up with the finger on a project: the list
  scrolls to the last one and no project lifts; open the menu inside a project far down: it is in view.

**Footprint** (against v0.15.0): 7 files, +134/-72, of which 1 is a changelog fragment. The upstream
files it edits most: `sidebar.tsx` +59/-38, `sidebar-footer.tsx` +48/-28, `project-list.tsx` +12/-1,
`project-group.tsx` +7/-2 (shared with A project opens on its project manager), `docs/DESIGN.md` +2/-2.

### The chat stays in view above a phone's keyboard

A branch meant for upstream (rule 5: merged as-is, not isolated). In Chrome on Android the keyboard
shortens the page (`interactive-widget=resizes-content`) instead of pushing it up, a transcript at its
end stays there when its height changes, and on touch screens a long model name truncates so attach,
model, microphone and Send share one row. The desktop composer is unchanged. iOS Safari ignores the
viewport setting.

- **Branch:** `codeden/phone-keyboard-no-empty-gap-3fba` (built on v0.15.0), merged by
  `codeden/fork-phone-keyboard` without conflicts. No upstream PR yet. Drop this section, the checker
  entry and `changes/phone-keyboard-room.md` once upstream ships it.
- **Key files:** the viewport meta tag in `apps/web/index.html`; the `ResizeObserver` in
  `apps/web/src/components/thread/transcript.tsx`; `COMPOSER_TRIGGER_CLASS` in
  `apps/web/src/components/composer/model-picker/trigger.tsx`.
- **Tests:** none (presentation).
- **Check by hand:** on an Android phone, in Chrome, open a project manager's chat and tap the message
  box: the header stays, the box is right above the keyboard with no empty strip, and the last message
  shows above it. Close the keyboard: the chat is still at its end. Scroll up first and the text stays
  where it was. Emulated screens have no keyboard, so only a phone confirms this.

**Footprint** (against v0.15.0): 7 files, +33/-1, of which 1 is a changelog fragment. `transcript.tsx`
+12, `model-picker/trigger.tsx` +6, `model-picker/model-picker.tsx` +4 (hot), `index.html` +2/-1,
`session-options.tsx` +2 (hot), `draft-options.tsx` +2.

### A project opens on its project manager

A carried upstream PR (rule 5: byte-identical to the upstream branch, not isolated). Clicking a
project opens its **Project manager** chat, and **Sessions** is the second tab. A project in a
factory mode keeps **Factory** first and opens on it. `/projects/:id` without a `tab` redirects to
the chat (replacing the history entry), `?archived=true` still shows the archived sessions, and the
Sessions tab always has `?tab=sessions`. The sidebar, its rail and the command palette link straight
to the page (`projectHome`), so clicking the project on screen again adds nothing to the history.
On touch, a chat that opens no longer takes the focus because **New session** was used before.

- **PR:** fork #40; upstream #794 (issue #793), from `ta1kun:codeden/project-opens-on-pm` (built on
  v0.14.1), merged as-is. Drop this section, the checker entry, `changes/project-opens-on-pm.md` and
  `changes/chat-keyboard-on-touch.md` once upstream ships it. If #794 changes in review, merge the
  updated branch into the fork again.
- **Key files:** `ProjectPage` in `apps/web/src/routes/project.tsx`; the tabs in
  `apps/web/src/components/project/project-header.tsx` (shared with Gitea: the host's name on the
  GitHub tab); `projectHome` in `apps/web/src/lib/project-pages.ts`; `mountToken` in
  `apps/web/src/components/composer/composer-box.tsx` (shared with Alt+Enter).
- **Tests:** none (presentation, AGENTS.md keeps it out of unit tests). The checker anchors the
  redirect, the Sessions tab's link, the sidebar's link and the focus rule. The e2e specs that need
  the sessions open `?tab=sessions`.
- **Check by hand:** click a project: its chat opens and Back returns to the page before it; click it
  twice: one Back is enough; a factory project opens on Factory; on a phone, open **New session**,
  then a project: the keyboard stays closed.

**Footprint** (against v0.14.1; upstream commits in the last 60 days): 19 files, +78/-44, of which 2
are changelog fragments. The upstream files it edits most or that are hot:

| Upstream file | Lines | Upstream commits, 60 days |
|---|---|---|
| `apps/web/src/lib/project-pages.ts` | +13/-1 | 1 |
| `apps/web/src/components/project/use-start-draft.ts` | +9/-3 | 4 |
| `apps/web/src/components/project/project-header.tsx` (shared with Gitea) | +8/-12 | 1 |
| `apps/web/src/routes/project.tsx` (shared with Gitea) | +8/-6 | 18 **hot** |
| `apps/web/src/components/composer/composer-box.tsx` (shared with Alt+Enter) | +8/-6 | 12 **hot** |
| `apps/web/src/components/shell/command-palette.tsx`, `sidebar/project-group.tsx` | +2/-3, +2/-2 | 15, 17 **hot** |
| `docs/DESIGN.md`, `docs/getting-started.md`, `docs/orchestration.md` | +1/-1 each | 259, 34, 25 **hot** |

### Pull requests agents open themselves

A branch meant for upstream (rule 5: merged as-is, not isolated), plus the Gitea CLIs. A pull
request an agent opened with `gh pr create` from another branch than its session's is linked to
that session, so it reaches the inbox, the phone and the merge follow-up. The proof is a command of
the session that was running when the forge says the pull request was created, by the signed-in
account, and that printed its URL, or succeeded in this repository and names its head branch. If
another session may have opened it, or anything else is unclear, nothing is linked. A session with
several pull requests keeps showing one, and completes when none is open and one has merged (for a
session on an issue: from its own branch, or naming the issue). Rules:
`apps/server/README.md`, "Session linkage".

- **Branch:** `codeden/link-a-session-s-pull-2e28` (built on v0.15.0), merged by
  `codeden/fork-link-session-prs` (fork #42) and `codeden/fork-link-session-prs-2` (PRs opened in
  the same minute, commands a crash cut off, an earlier `cd`). No upstream PR yet. Once upstream ships it, drop
  `changes/link-session-prs.md` and keep only the fork's part below.
- **Fork's part:** `gt` and `tea` (`packages/providers/src/policy/gitea-pr-commands.ts`, fork-owned,
  hooked into `pull-request-commands.ts` by `asGhArgs`, `GITEA_VALUED`, `GITEA_ELSEWHERE`, `PR_CLIS`
  and `VARIABLE`), and in `InboxService.put` a
  quiet item doesn't call `onReopened` (Phone notifications).
- **Key files:** `openingSession`, `PrLookups` and `linkedLate` in
  `apps/server/src/services/github/pr-origin.ts`; `prOf` in `github/sync.ts` (shared with Gitea: the
  `forge` seam); `sessionPr` and `endingPr` in `github/follow-up.ts`; `pullRequestCommands` in
  `packages/providers/src/policy/pull-request-commands.ts`.
- **Tests:** `apps/server/test/github-pr-origin.test.ts`, `apps/server/test/gitea-pr-origin.fork.test.ts`.
- **Check by hand:** let an agent make a branch and run `gh pr create`: within a minute the session
  shows the pull request, and **Ready for review** is in the inbox once its checks pass.

## Footprint audit

Against upstream v0.13.2 (first three rows), then the version each row names:

| | Fork-owned files | Upstream-owned files (where syncs conflict) |
|---|---|---|
| Fork `main` `dc882e56` (2026-12-13, before Clone folder) | 85 (+8576) | **157 (+2628/-1094)** |
| Before isolation: fork `main` `b055c888` (2026-12-14, Clone folder merged) | 90 (+8937) | **159 (+2687/-1098)** |
| After isolation: `codeden/fork-isolation` with `b055c888` merged (2026-12-14) | 109 (+10203) | **153 (+1847/-961)** |
| Against upstream **v0.13.3**: `codeden/sync-upstream-0.13.3` (2026-12-17) | 102 (+9506) | **145 (+1411/-886)** |
| Against upstream **v0.13.3**: `codeden/fork-unrestricted-696` (#696 at `f3bb9099`, 2026-12-18) | 104 (+9848) | **157 (+1658/-952)** |
| Against upstream **v0.13.4**: `codeden/sync-upstream-0.13.4` (2026-12-18, nothing carried) | 98 (+9094) | **119 (+1142/-804)** |
| Against upstream **v0.14.0**: this sync (2026-12-25, seven upstream PRs and both guard branches carried) | 123 (about +11500) | **191 (+2480/-1084)** |
| Against upstream **v0.14.1**: the same PR (2026-12-25, with the two Gitea follow-ups) | 124 (about +11550) | **192 (+2515/-1093)** |
| Against upstream **v0.15.0**: `codeden/sync-upstream-0.15.0` (2026-12-25, with fork #40) | 126 (about +11650) | **204 (+2585/-1138)** |

Upstream never touches fork-owned files, so they never conflict. With no upstream PR carried, the
upstream-owned lines left are the fork features' hooks and the Gitea seams in "What can't shrink"
below.

Before the v0.13.2 sync, a trial merge of fork `main` (`84760509`) with v0.8.0
(`git merge-tree --write-tree fork/main v0.8.0`) conflicted in 5 files:

- `apps/server/src/execution/sandboxes.ts`
- `apps/server/src/services/container.ts`
- `apps/web/src/components/project/project-execution.tsx`
- `apps/web/src/components/shell/app-shell.tsx`
- `docs/DESIGN.md`

The isolation took `app-shell.tsx` to zero lines and `container.ts` to `+12/-1` (Gitea +10/-1,
Clone folder +2).

Regenerate the numbers after a sync:

```sh
git diff --stat=200 v<upstream>...fork/main                                  # fork delta per file
git ls-tree -r --name-only v<upstream>                                       # upstream-owned files
git log --since=60.days --format= --name-only origin/main | sort | uniq -c | sort -rn   # upstream churn
git diff --stat <merge sha>^1 <merge sha>                                    # what one fork PR changed
git merge-tree --write-tree --name-only fork/main v<next>                    # conflicts a sync would hit
```

**Hot spots:** upstream-owned files the fork edits heavily that upstream also changes often.

| File | Fork lines, before → after | Upstream commits, 60 days | Feature |
|---|---|---|---|
| `apps/server/src/services/container.ts` | +23/-3 → +12/-1 | 64 | Gitea, Clone folder |
| `apps/web/src/lib/api/client.ts`, `http-client.ts` | +16, +12 → +5/-1, +5 (v0.13.3: +2/-1, +2) | 46, 41 | Gitea |
| `packages/contracts/src/api.ts` | +59/-1 → +34/-1 (v0.13.3: +10/-2) | 37 | Gitea, Clone folder, New folder hardening |
| `packages/contracts/src/settings.ts` | +11 | 29 | Clone folder |
| `apps/server/src/services/factory/*` wording | 1–16 lines each | 11–47 | Gitea |
| `apps/server/src/db/rows.ts` | +11/-2 | 24 | Gitea |
| `apps/server/src/services/factory/github-port.ts` | +72/-160 | 17 | Gitea |
| `apps/web/src/routes/project.tsx` | +12/-3 | 17 | Gitea |
| `apps/web/src/components/shell/app-shell.tsx` | +84/-80 → 0 | 12 | Run in terminal |
| `apps/server/src/services/projects/project-service.ts` | +95/-15 → +23/-16 | 12 | Gitea, Clone folder |
| `apps/web/src/components/workbench/details-panel.tsx` | +22/-35 → +3/-1 | 11 | Context meter |
| `apps/web/src/index.css` | +41/-0 → +1/-0 | 10 | Follow-up chips |

## Isolation plan

The plan is to move each fork feature's logic into fork-owned files: a `*.fork.ts(x)` file next to
the upstream file, or a feature folder such as `services/gitea/`. The upstream file then keeps only
a one-line hook: an import plus one call, prop or wrapper. Items are ordered by conflicts saved per
unit of effort (S = small, M = medium).

**Status (2026-12-14):** items 1–3, 5–11 and 13 are done in the isolation PR
(`codeden/fork-isolation`, one `refactor(<area>): isolate <feature> in fork-owned files` commit per
feature, each revertable on its own). Items 4, 12 and 14 are still open, for the reasons given
under each. Carried upstream PRs are left alone (rule 5): their footprint disappears when
upstream merges them, so the isolation that pays off is asking upstream to merge them. Upstream
shipped #668, #728, #739 and #740 in v0.13.3 and #696 in v0.13.4; the one carried now is listed
under "Carried upstream PRs". The
"Done" figures below are each feature's own lines, measured before Clone folder (fork #21)
merged. Clone folder was built with fork-owned files from the start and has no plan item.

Patterns the isolation uses, for the next feature:

- A wrapper component in a `*.fork.tsx` file, imported under the upstream name
  (`router.tsx`: `import { AppShellWithTerminalRun as AppShell }`).
- A fork interface the upstream one extends (`CodeDenClient extends GiteaClientApi`,
  `ProjectServiceDeps extends GiteaProjectDeps`), plus one spread where the object is built.
- A fork Hono router mounted before the upstream one (`.route("/", giteaForkRoutes(s))`). It can
  run code before an upstream route with a handler that calls `await next()`.
- An early `return fork(...)` or `...(await fork(...))` at the top of an upstream function.
- One `@import` line for CSS, and one `export *` line for contracts.

1. **Run in terminal → `app-shell.tsx` (S).**
   - Today: the `<TerminalRunContext>` wrapper re-indents about 140 lines of a hot file, and it
     conflicted in the v0.8.0 trial merge.
   - Move: put the provider in `components/shell/app-shell.fork.tsx` (`AppShellWithTerminalRun`
     renders `<AppShell />` inside it) and swap `component: AppShell` in `router.tsx`.
   - Result: 2 lines in `router.tsx`, 0 in `app-shell.tsx`.
   - **Done:** `router.tsx` +1/-1, `app-shell.tsx` 0.
2. **Gitea wiring → `services/container.ts` (S).**
   - Today: 24 lines in the hottest server file (61 commits), which also conflicted in the trial
     merge.
   - Move: put the wiring in `services/gitea/wiring.ts`, which returns `gitea`, the detection hooks
     and `giteaToken`.
   - Result: `container.ts` keeps one import, one call and the spreads.
   - **Done:** `container.ts` +21/-3 → +10/-1. `factory-service.ts` +4 → +2 (`projectForgeOf`).
3. **Gitea docs → `docs/DESIGN.md`, `github.md`, `remote-runners.md`, `README.md`,
   `troubleshooting.md` (S).**
   - Today: about 70 lines, in the hottest file in the repo (DESIGN.md, 246 commits).
   - Move: to `docs/fork/gitea.md`, linked from here. Upstream docs get no edit, or one link line.
   - **Done:** `README.md`, `remote-runners.md` and `troubleshooting.md` are back to upstream,
     `github.md` keeps one link line (+2), `DESIGN.md` keeps only the Unrestricted lines (+9/-2),
     and since v0.13.4 (upstream ships Unrestricted) none.
4. **Host wording across factory, MCP tools and web (S, upstream PR).**
   - Today: "GitHub" → "GitHub or Gitea" and `hostOf(project)` in about 40 files, 1–9 lines each,
     many hot (`factory-service.ts` 41, `loop.ts` 36, `sessions.ts` 35, `prompts.ts` 25,
     `status.ts` 24).
   - Why it can't move: these are string literals, so they can't go to a fork file.
   - Move: send upstream a wording-only PR that says "the repository host" (no Gitea code). Fallback:
     drop the purely cosmetic ones.
   - **Open:** it needs an upstream PR, so the isolation PR leaves it.
5. **Context meter → `workbench/details-panel.tsx` (S).**
   - Today: +22/-35 in a hot file, only to make the details panel's percent and colour match the
     chip.
   - Move: revert to upstream's `ContextWindow` (deletion beats isolation). Alternatively, move
     the fork version to `usage/context-window.fork.tsx` and import it.
   - **Done** the second way, so behaviour stays: +22/-35 → +3/-1. Upstream's `ContextWindow`
     stays in the file, unused, so syncs merge cleanly.
6. **Follow-up chips → `index.css` (S).** Move the `scroll-fade-x` keyframes and utility (+41) to
   `apps/web/src/fork.css`, imported with one `@import` line. **Done:** +41 → +1 (the built CSS
   has the same `scroll-fade-x` rules).
7. **Alt+Enter → `composer/composer-box.tsx` (S).** Move `insertNewlineOnAltEnter` to
   `composer/alt-enter.ts`. `composer-box.tsx` keeps only the `isSendKey` Alt check, and the callers
   keep their one call. **Done** as `composer/composer-box.fork.ts`: the Alt+Enter part of
   `composer-box.tsx` is +16/-2 → +2/-2.
8. **Gitea contracts → `contracts/src/api.ts` (S).** Move the standalone Gitea schemas (servers
   list, folder detection) into `packages/contracts/src/gitea-api.ts`, exported with one line.
   The `forge` field on `github` projects, token source `"gt"` and the execution field stay: they
   extend upstream objects. **Done:** the forge choice schemas moved too, so `projects-api.ts` is
   back to upstream and `api.ts` keeps only the two `forge`/`gitea` fields (+6) next to New folder
   (+25). The Gitea contract tests are in `gitea-api.fork.test.ts`.
9. **Gitea web API → `lib/api/client.ts`, `http-client.ts`, `mock/projects.ts` (M).**
   - Today: about 80 lines, two of the files hot (45 and 40 commits).
   - Move: a `lib/api/gitea-api.fork.ts` with its own http and mock implementation on the shared
     request helper, so the `ApiClient` interface stays as upstream has it.
   - **Done:** `client.ts` +16 → +5/-1, `http-client.ts` +12 → +5, `mock/projects.ts` +54/-1 →
     +1/-1, `mock/index.ts` +2. The interface takes the Gitea calls by `extends GiteaClientApi`.
10. **Gitea projects → `project-service.ts`, `detect.ts`, `reconcile.ts`, `routes/projects.ts` (M).**
    Move the Gitea branches (about 200 lines, `project-service.ts` hot) into
    `services/projects/gitea-projects.ts`. Each upstream function keeps one call.
    **Done:** `project-service.ts` +89/-14 → +17/-15, `detect.ts` +22/-2 → +3/-1,
    `reconcile.ts` +70/-6 → +8/-1, `routes/projects.ts` and `routes/github.ts` back to upstream,
    `routes/api.ts` +8/-1 → +2. New test `gitea-routes.fork.test.ts` covers the moved routes and
    the refresh middleware.
11. **Run in terminal → `terminal-view.tsx` (S, low churn).** Move the `runTarget` listener into a
    `useTerminalRuns()` hook in `lib/terminal-run.ts`. That leaves one line plus the prop.
    **Done:** +16 → +6.
12. **Gitea UI → `setup/add-project-dialog.tsx` (M, 4 commits).**
    - Move the host Select and the "create on Gitea" switch into `setup/clone-host-select.fork.tsx`
      and `setup/gitea-folder-switch.fork.tsx`.
    - **Open, now unblocked:** upstream shipped #739 in v0.13.3. The Clone folder feature
      (fork #21) also edits this dialog.
13. **Gitea → `git-broker.ts` (M, 1 commit), `read-only-tools.ts` (S, 3 commits), tests in
    upstream test files (S).**
    - Move the Gitea credential logic to `services/gitea/broker.ts`.
    - Move the `tea` rules verbatim to `policy/read-only-tea.ts` beside `read-only-gt.ts`. This is
      security code, so `tea-policy.test.ts` stays unchanged.
    - Move the Gitea cases out of `projects-api.test.ts` into their own test file.
    - These files rarely change upstream, so this is low priority.
    - **Done:** `git-broker.ts` +100/-8 → +21/-6 (`services/gitea/broker.ts`),
      `read-only-tools.ts` +131 → 0 (`read-only-tea.ts`, rules unchanged), `projects-api.test.ts`
      +108 → +31 (New folder only). The SessionSnapshot usage round-trip also left
      `contracts/test/api.test.ts` for `session-snapshot-usage.fork.test.ts`.
14. **Follow-up chips → `followup-chips.tsx` (2 commits).** Leave it until upstream touches the
    file. Then wrap the row in a fork `ChipRow` component. **Open**, as planned.

**What can't shrink, because upstream lacks the seam.**

- **The forge seam itself.** Upstream's GitHub code calls Octokit directly. The fork routes those
  calls through `Forge`, in two places:
  - `services/github/*`: `github-service`, `issues`, `sync`, `pull-requests`, `pr-files`,
    `projection`, `attach`, `follow-up` and `client`.
  - `services/factory/github-port*.ts`, plus `factory/ci-policy.ts` (+17/-12) and
    `preview/checkout.ts` (+9/-4).

  That is about 900 changed lines, and `github-port.ts` is hot. Each call site has to go through
  the seam, so nothing can move to a side file. The only real fix is to send upstream the seam on
  its own, as a refactor with no behaviour change (upstream issue #682 is open; fork PR #1 was the
  clean version). Until then, these files are the main source of sync conflicts.
- **Fields on upstream objects:**
  - the `github.forge` enum in `entities/project.ts` (hot);
  - token source `"gt"` in `contracts/src/github.ts`;
  - the field in `contracts/src/execution.ts`;
  - the row mapping in `db/rows.ts` (hot).
- **One-line dispatch and list entries that must sit in the upstream list:**
  - the `gt` line in `policy/read-only.ts`;
  - the `gt` and `tea` credential paths in `provider-logins.ts` and `login-names.ts`;
  - `tea: checkTea` in `setup/checks.ts`.

  The credential paths can shrink to one spread of a fork constant each, but they must stay in
  the upstream lists, so a sync can't silently drop the protection.
- **Agent briefs** (`mcp/prompt.ts`, `factory/prompts.ts`, `prompts-revert.ts`,
  `triage-prompts.ts`, `pr-feedback.ts`). These need the right CLI's commands. Each can shrink to
  one interpolation of a `forge-cli.ts` helper, but not to zero.
