# Gitea and Forgejo

This fork's support for projects hosted on a Gitea or Forgejo server (FORK.md, *Gitea and Forgejo
forge*). Upstream's docs don't mention it: everything about Gitea lives here, so syncs never
conflict on upstream's docs. Code comments that cite "§9 Forges" or "§9.2" for Gitea mean the
[Design](#design-9-forges) and [Remote runners](#remote-runners-92) sections below.

## User guide

A project whose `origin` is on a Gitea or Forgejo server (Codeberg included) gets the same flow as a GitHub project ([GitHub](../github.md)): issues and triage, pull requests opened from sessions and linked to their issue, checks, PR items in the inbox, trusted authors, and the Software and Dark Factories.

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
- **Agents** use the installed Gitea CLI (`gt`, else `tea`) and git where GitHub projects use `gh`. A pull request an agent opens itself with `gt pr create`, `tea pulls create` or their `api` command is linked to its session, as with `gh` on GitHub.
- **Evidence** files and screenshots are attached to the evidence comment itself (Gitea's comment attachments): images show inline, other files are linked. A file the server refuses (attachments turned off, a type it doesn't allow, too large) is named with the reason; the summary and test output still post.
- **Automatic revert:** when CI on the default branch fails after a merge, the factory opens the revert itself through the API, as on GitHub, and asks an agent to write it when the API can't do it exactly (the branch moved on, a symlink or executable changed).
- **Docker sandboxes:** a Gitea project can pick **Docker** under **Where sessions run**. The container clones from your Gitea server and pushes back with your Gitea CLI login's token, sent with one git operation at a time, over https, to that server only ([Remote runners](#remote-runners-92) below). What works:
  - a server on https with a certificate from a public authority (Let's Encrypt included), reachable from containers on this machine: a public server, or a LAN or VPN server when the host routes containers to it (Docker Engine on Linux usually does; Docker Desktop depends on its network settings);
  - not a server on plain `http://` (CodeDen sends your token only over https), on `localhost` or `127.0.0.1` (inside a container that is the container itself), or with a self-signed or private-CA certificate (the container trusts only public authorities, and CodeDen never turns certificate checks off). Names only in this machine's `/etc/hosts` don't resolve in a container either.
  - Upstash Box sandboxes stay GitHub-only.

### GitHub only (since v0.14.0)

A Gitea project works as a factory as before, stopping and starting it from the Den included. These
new parts exist for GitHub only, and say so instead of trying:

- **Creating a repository** in the guided setup. Make it on your server, push to it, and pick
  **Gitea / Forgejo** under **Settings → Repository host**. The check that refuses to push files that
  look like secrets is part of that step, so it doesn't run for your own push.
- **The Den's tutorial**, which builds a small app in a GitHub repository of its own.

The guided setup's other steps (status, vision, first commit, mode and budget) work, and read your
sign-in on the project's own server. The first commit of an empty repository stays on your computer:
push it yourself (`git push -u origin HEAD`) before you turn a factory on, because CodeDen doesn't
push to Gitea there and doesn't check that you did.

### Troubleshooting

Log in again when the setup checklist or **Settings → Repository host** says CodeDen can't reach the server:

```sh
gt auth login --host https://<server> --oauth   # or: tea login add
```

## Design (§9 Forges)

**Forges: GitHub and Gitea / Forgejo** (decided 2026-12-06, #682), behind one forge seam in the server. The user picks a project's host in its settings; detection only suggests, and nothing an agent or issue text does can change it. Gitea uses the user's Gitea CLI login; CodeDen stores no token. GitLab and others: later.

- **Forges** (added 2026-12-06, #682). A `github` project's repository is on GitHub or on a Gitea (or Forgejo) server: `GitHubRepo.forge` (`github` when absent) and, for Gitea, `serverUrl`. The names stay `github*` (tables, events, routes, contracts): Gitea data flows through the same rows and projections.
  - **One seam.** Everything the sync, the agent tools, triage and the factory ask of the host goes through the `Forge` interface (`services/github/forge.ts`, `forgeFor`). `GithubForge` is Octokit and GraphQL as before; `GiteaForge` (`services/gitea/`) maps Gitea's REST API to the same shapes: REST issues, GraphQL-style PR nodes (reviews, commits, commit statuses), the factory's PR reads. Rejected: Gitea under Octokit, since GraphQL and check runs have no Gitea equivalent.
  - **Auth** (Gitea CLI interface, `services/gitea/auth.ts`, added `gt` 2026-12-07). The user's login in the first installed Gitea CLI: `gt` (gitea-cli, the official CLI that replaced `tea`; `gt auth status --json …` lists the accounts, `gt auth token --host … --user …` gives one token), else `tea` (`tea login list -o json`, and `tea login helper get` over git's credential protocol). Tokens are read at runtime, kept in memory, sent only to that login's own URL; a 401 asks the CLI once more. Nothing is stored. Texts, the setup check and briefs name the installed CLI. `gt` states it needs Gitea 28 or newer; CodeDen's own calls are plain REST, tested on 1.25.
  - **Only the user picks it.** Project settings > Repository host (`PUT /api/projects/:id/forge`): GitHub, Gitea / Forgejo, or none. The request names no server: the coordinates come from `origin` and the URL of the user's matching Gitea CLI login. Detection suggests Gitea (`ProjectDetection.gitea`) but never applies it, and re-detection never changes a Gitea project's forge or server: `origin` moving elsewhere gives the usual remote warning. No MCP tool takes a forge or a server.
  - **Checks** are the PR head's commit statuses (Gitea Actions report there), as status contexts: `success` and `skipped` pass, `pending` waits, `failure`, `error` and `warning` fail. **Trust fails closed**: write access is the repository's collaborator permission (`write`, `admin`, `owner`, or the repository's owner); any error or other answer is no access.
  - **Evidence and reverts** (added 2026-12-07). Evidence files are attachments of the evidence comment (`POST …/issues/comments/{id}/assets`, `services/gitea/attachments.ts`): images inline, other files linked; a refused file is named with the server's reason and the rest still posts. The automatic revert (`services/gitea/revert.ts`) is one commit through `POST /contents` on a new branch that restores each file the squash merge changed (binary files and deletions included); the new branch's file listing (paths, modes, blob shas) must equal the parent's, since Gitea's API names no tree sha (`commit.tree.sha` is the commit's own sha), or the branch is deleted and an agent writes the revert. Symlinks, executables, submodules and mode-only changes, a moved default branch, a cut-short tree listing or a refused write fall back the same way.
  - **Not on Gitea:** conditional issue reads. Docker sandboxes work for Gitea projects on an https server a container can reach ([Remote runners](#remote-runners-92)); Upstash Box sandboxes stay GitHub-only. Gitea's compare API sends no per-file patches (1.25 ignores `output=diff`), so the review fingerprint (`diffKey`) is unknown there and an approval doesn't carry over to a new head: the reviewer checks it again. Briefs and tool descriptions name the installed Gitea CLI (`gt`, else `tea`) and plain git instead of `gh` for Gitea projects, and the read-only policy gives `gt` and `tea` the same rules as `gh`.
  - **Older builds.** A Gitea project's row is stored `kind: "local"` with its coordinates in `github`, so a build without Gitea support reads it as a local-only project and never sends it to GitHub. Its events keep `kind: "github"` with `forge: "gitea"`; such a build replays them only to rebuild projections, which it doesn't do on its own. No migration.
- **Runner placement and execution** (DESIGN.md §5). A Gitea project on an https server a container can reach may select Docker for its agents, as a GitHub project may. Remote GitHub credentials, and a Gitea project's token for its own https server, are brokered per operation.
- **Tokens in sandboxes** (DESIGN.md §16). The GitHub or Gitea token reaches a container only inside a `workspace.prepare` or `git.push` over the link. A Gitea project's container clones from its own server, and the token of the user's Gitea CLI login for that server goes the same way as GitHub's, scoped to `https://<server>[:port]`, only over https and never to another host.

## Remote runners (§9.2)

Additions to [remote-runners.md](../remote-runners.md) for Gitea projects:

- **The setting.** The PATCH of `Project.execution.backend` refuses `docker` when the project isn't on GitHub or on an https Gitea server a container can reach (`sandboxRefusal` in `git-broker.ts`: not on plain http, not on `localhost`).
- **Clone source.** The first sandbox phases support **GitHub projects** (clone from `origin`) and **Gitea projects** (clone from the project's own server). A Gitea project is cloned from `<serverUrl>/<owner>/<repo>.git` on its own server (the URL of the Gitea CLI login the user picked it with).
- **Gitea projects.** For a Gitea project, `credentialFor` gets the repository too and returns the token of the user's Gitea CLI login for the project's server (`GiteaAuth`, read at runtime, kept in memory), as the password of `x-access-token` (Gitea ignores the user name for a token). Only for a runner other than the home runner, only when the server is https, and only for a remote under the server's own URL with no credentials in it; the scope is `https://<host>[:port]`. Without the repository (any other caller) a Gitea server gets nothing, and the GitHub token never goes to a Gitea server.
- **What a Gitea server needs.** The container trusts the public certificate authorities of its image (`ca-certificates`), so a server with a self-signed or private-CA certificate fails the clone; CodeDen never turns certificate checks off. A server on plain http gets no token, so Docker can't be picked for it, and neither can one on `localhost` or `127.0.0.1`, which in a container is the container. A LAN or VPN server works when the host routes the default bridge network to it; names from the host's `/etc/hosts` don't resolve inside. Upstash Box can't reach private address ranges at all, so its sandboxes stay GitHub-only.
