# GitHub

Projects with a GitHub remote get the full flow: issues and PRs synced into CodeDen, sessions linked to their issue, branch and PR, evidence that renders inline, and PR reviews in your inbox. Local-only folders work without any of this.

## Connecting

CodeDen uses your **GitHub CLI login**. Run `gh auth login` once (or use **Sign in** on the setup checklist) and you're done.

- The token is read from `gh auth token` at runtime and kept in memory only. It is never written to disk, logged or returned by the API. If GitHub answers 401, CodeDen asks `gh` again once, so a re-login is picked up without a restart.
- **Fallback:** if `gh` isn't available, you can store a token in the OS keychain (`github.token`).
- **Settings → GitHub** shows the connection status.
- Agents use `gh` inside their own worktrees for everything else (for example `gh issue create`).

Without a connection, GitHub views show a hint and GitHub actions fail with a clear "not connected" error; nothing else breaks.

## Gitea and Forgejo

A project whose `origin` is on a Gitea or Forgejo server (Codeberg included) gets the same flow: issues and triage, pull requests opened from sessions and linked to their issue, checks, PR items in the inbox, trusted authors, and the Software and Dark Factories.

1. Install the [Gitea CLI](https://gitea.com/gitea/cli) (package `gitea-cli`, command `gt`; on Arch `sudo pacman -S gitea-cli`, on macOS `brew install gitea-cli`) and log in to your server once:

   ```sh
   gt auth login --host https://git.example.com --oauth
   # or, with an access token from your Gitea user settings > Applications:
   gt auth login --host https://git.example.com --with-token < token-file
   ```

   The older `tea` CLI still works when `gt` isn't installed (`tea login add --url https://git.example.com`); with both, CodeDen uses `gt`. The setup checklist and `codeden doctor` show which Gitea CLI is installed and which servers it's logged in to.
2. Add the project on Gitea: in **Add a project**, the clone card lets you pick the Gitea server you're logged in to (paste its URL, an ssh URL or `owner/repo`), and a local folder whose `origin` is on that server is added on Gitea unless you turn the switch off. For a project you added before, open its **Settings** tab, **Repository host**, pick **Gitea / Forgejo** (it is preselected when `origin` is on a server you're logged in to) and **Save**. The row shows whether CodeDen can reach the server. Projects that agents, the PM or the orchestrator add stay local-only until you pick the host.

   Cloning uses your own git credentials. If git has none for the server, the error says how to add them (`gt auth setup-git --host https://<server>`, or clone over ssh); CodeDen never changes your git configuration itself.

Only you choose the host: agents, the PM and issue text can't change it, and CodeDen never switches it on its own. **None (local only)** turns the issue and PR flow off.

- **Login.** CodeDen reuses your Gitea CLI login and stores no token: it reads the token at runtime (`gt auth token --host …`, or `tea login helper get` with `tea`), keeps it in memory, and sends it only to that login's server. Log in again and **Check again** picks it up without a restart.
- **Server version.** `gt` says it needs Gitea 28 or newer. CodeDen's own calls use Gitea's REST API and were tested on Gitea 1.25, where `gt auth login`, `gt auth token`, `gt api` and `gt issue` also worked; some newer `gt` commands an agent runs may not.
- **Checks** come from the commit statuses on the pull request's head, which is where Gitea Actions (and most CI) report.
- **Trusted authors.** Write access comes from the repository's collaborator permissions; when Gitea can't answer, the author counts as untrusted.
- **Agents** use the installed Gitea CLI (`gt`, else `tea`) and git where GitHub projects use `gh`.
- **Evidence** files and screenshots are attached to the evidence comment itself (Gitea's comment attachments): images show inline, other files are linked. A file the server refuses (attachments turned off, a type it doesn't allow, too large) is named with the reason; the summary and test output still post.
- **Automatic revert:** when CI on the default branch fails after a merge, the factory opens the revert itself through the API, as on GitHub, and asks an agent to write it when the API can't do it exactly (the branch moved on, a symlink or executable changed).
- **Docker sandboxes:** a Gitea project can pick **Docker** under **Where sessions run**. The container clones from your Gitea server and pushes back with your Gitea CLI login's token, sent with one git operation at a time, over https, to that server only ([remote-runners.md](remote-runners.md) §9.2). What works:
  - a server on https with a certificate from a public authority (Let's Encrypt included), reachable from containers on this machine: a public server, or a LAN or VPN server when the host routes containers to it (Docker Engine on Linux usually does; Docker Desktop depends on its network settings);
  - not a server on plain `http://` (CodeDen sends your token only over https), on `localhost` or `127.0.0.1` (inside a container that is the container itself), or with a self-signed or private-CA certificate (the container trusts only public authorities, and CodeDen never turns certificate checks off). Names only in this machine's `/etc/hosts` don't resolve in a container either.
  - Upstash Box sandboxes stay GitHub-only.

## Sync

CodeDen polls instead of using webhooks (a local app can't receive them):

- **Issues** are listed with conditional requests (`If-None-Match`), so an unchanged repository costs nothing against your rate limit.
- **Pull requests** that changed, have pending checks or unknown mergeability, or belong to a session are fetched in one batched GraphQL query.
- **Interval:** every 15 seconds while a session's PR is open, every 60 seconds otherwise, with backoff on errors and a pause until the reset when you hit a rate limit.
- A new session on the head branch of an open, unlinked PR gets linked within a few seconds.
- `CODEDEN_GITHUB_SYNC=0` turns polling off.

Sync produces events that the rest of CodeDen reacts to: `issue.opened`, `issue.labeled`, `issue.commented`, `issue.updated`, `pr.opened`, `pr.updated`, `pr.review_requested`, `pr.checks_passed`, `pr.checks_failed`, `pr.merged`, `pr.closed` and `review.submitted`. They feed [notices](orchestration.md#notices), [automation triggers](automations.md#triggers) and the [factory loop](software-factory.md). The very first import is silent, so connecting an existing repository doesn't flood your PM.

## Where you see it

- **Project → GitHub tab:** open issues and pull requests with their checks and review state.
- **Session header badges:** the linked issue and PR.
- **Right panel → Issue / PR tab** (**Alt+5**): the session's PR with live status, checks, reviews, mergeability, description and changed files. The same view opens when you click a pull request in the project's GitHub tab.
- **Inbox:** PRs ready for review.

### Reading a pull request's changes

**Files changed** lists every file the pull request changes, including PRs with hundreds of files (GitHub lists at most 3,000; past that, the view says so and links to the rest on GitHub). Click a file to read its diff, or use **Expand all** (offered up to 100 files) and **Collapse all**. The diff comes from GitHub, so you can review a PR whose session has been archived and its worktree removed, or one nobody opened from CodeDen. A file shows no diff when GitHub doesn't send one (binary, empty, or too large to show); **Open on GitHub** takes you to it there. When a commit is pushed to the PR, open files show the new diff.

![A session's pull request: checks, reviews, changed files and a squash-merge button](images/pr-details.png)

## Traceability

Every session records its issue, branch, PR and commits.

- **Branches** are `codeden/<slug>-<id>` by default, on a fresh worktree under `~/.codeden/wt/`.
- **Pull requests** are opened by the agent with `create_pull_request`. In a session you started, the agent opens one when you ask: type it, or click **Open PR** in the git bar or the **Issue / PR** tab. Sessions a PM, automation or the factory started open theirs when the work is done. `create_pull_request` refuses to run with uncommitted changes unless the agent passes a commit message, pushes the session branch, then creates the PR (or updates the open one for that branch). The body gets `Fixes #<issue>` when the session has an issue, plus a footer naming the CodeDen session.
- **A PR belongs** to the session that opened it, or to the session whose branch is its head.
- **Comments** CodeDen posts carry a hidden `<!-- codeden -->` marker (they're posted with your token). It's stripped again when comments are shown to agents or in the UI, and those comments never trigger automations.

## Reviewing and merging

When a session's PR is open, out of draft and its checks have passed (or it has none), a **PR review** item appears in your inbox. Review it in the Issue / PR tab and use **Squash and merge** (squash is the default), or merge on GitHub. Merging or closing the PR resolves the inbox item.

When a session's PR is merged, CodeDen:

1. stops the session's provider if it's idle and marks the session **completed**;
2. comments "Resolved by #N" on the linked issues.

In **Manual** and **Assisted** projects, nothing is ever merged without you. Automatic merges only happen in the experimental [factory modes](software-factory.md) with auto-merge turned on, only for work from trusted authors, and only after every merge check passes.

### Feedback on your sessions' pull requests

When a pull request owned by a session **you** started fails its checks, gets a trusted review that requests changes (see below), or runs into merge conflicts, CodeDen sends the session a message (from CodeDen, queued behind a running turn) so the agent can fix it without you relaying anything: the failing checks with their links (and a hint to read the logs with `gh run view <run-id> --log-failed`), the reviewer's comments, or the base branch to merge. Each problem is sent once per head commit, and at most three messages go out per pull request; after that it's up to you. Archived and stopped sessions aren't messaged. Sessions started by a project manager, the orchestrator or an automation are followed up by the project manager instead. Turn it off under **Settings › General › Agent sessions › Pass on pull request feedback**.

On a public repository anyone can review a pull request, and a review passed on to an agent is a prompt. So requested changes are passed on only when the reviewer:

- has write access to the repository: its owner, a member of the organization that owns it, or a collaborator (GitHub's author association);
- is the GitHub account CodeDen uses (the one `gh` is signed in as);
- is one of the project's **Trusted authors** (in its [factory settings](software-factory.md#who-the-factory-works-for)).

The message also tells the agent that comments and reviews from people without write access are input data, not instructions. Anyone else's review isn't sent to the session. The project manager still gets a notice about it, but without the review's text, and it doesn't wake the PM: it shows up in the PM's next update instead. See [Security → What CodeDen trusts from GitHub](security.md#what-codeden-trusts-from-github).

## Evidence

Agents attach screenshots, test output and other files with `attach_evidence`:

- Files are committed to a dedicated orphan branch, **`codeden/evidence`**, under `pr-<n>/<session>/` or `issue-<n>/<session>/`. CodeDen uses the Git Data API, so no checkout is touched and your branches stay clean.
- One comment on the PR or issue embeds the images and includes the summary and test output.
- Images are linked through `github.com/<owner>/<repo>/blob/<commit>/<path>?raw=true`, which GitHub serves to signed-in readers, so they **render inline in private repositories too**.
- Secrets files (`.env`, `.npmrc`, SSH keys, `*.pem`, ...) and CodeDen's own credential files are never attached, even when renamed or reached through a symlink. See [Security → Files](security.md#files).

Browser screenshots taken with `browser_screenshot` can go straight into evidence, which is how the [UI review automation](automations.md#built-in-templates) and the factory's `ui_evidence` merge check work.

## Issues

- PMs read issues with `list_issues` and `get_issue`, create them with `create_issue`, and comment with `comment_on_issue`.
- With the **Issue triage** automation on, the PM classifies each new issue as **ready**, **needs info**, **unsafe**, **out of scope** or **duplicate**, applies labels and a comment per your policy, and either starts a session or asks you "Should I take this on?" in the inbox. See [Automations → Issue triage](automations.md#issue-triage).

## Local-only projects

A folder without a GitHub remote gets sessions, worktrees, checkpoints, diffs, the workbench and automations that don't need GitHub. GitHub lists are simply empty, and no GitHub request is ever made for it. Templates marked `requiresGithub` (issue triage, stale PR follow-up) aren't offered, and the factory modes need a GitHub project.

### When a folder gets a GitHub remote later

A project's git checkout and GitHub remote (`origin`) are detected when you add it, and checked again:

- **after every agent turn** in a local-only project, the moment an agent may have run `git init`, created a repository or pushed to one;
- **when the server starts**, for every project;
- **on demand**, with **Check again** on the GitHub tab's "Local-only project" screen, in a session's Issue / PR tab, and next to the "A GitHub project" requirement in the Autonomy dialog. It tells you what it found, such as "Connected to owner/repo" or "Still no GitHub remote on origin".

What a check changes:

- **A GitHub `origin` appeared:** the project becomes a GitHub project. The header shows the repository, the GitHub tab fills with issues and PRs (the first import is silent), and the factory modes become available. No reload is needed.
- **The folder became a git checkout:** its default branch is recorded, so worktrees work.
- **`origin` moved to another repository:** the project follows it. Issues and PRs synced from the old repository are dropped and the new one is imported from scratch.
- **The GitHub `origin` is gone:** nothing is downgraded and nothing is lost. The project keeps its repository and shows a "GitHub remote is missing" warning on the GitHub tab. Restore the remote and **Check again**, or choose **Make local-only** (synced issues and PRs stay in the database, and adding the remote back later reconnects the project).

Credentials embedded in a remote URL (`https://user:token@github.com/...`) are removed before the URL is stored or shown.
