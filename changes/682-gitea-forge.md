---
section: added
---

- **Gitea and Forgejo projects.** A project whose `origin` is on a Gitea or Forgejo server gets issues, triage, pull requests linked to their issue, checks (commit statuses, so Gitea Actions too), the inbox's PR items, trusted authors and the Software and Dark Factories. Pick **Gitea / Forgejo** under **Repository host** in the project's settings: only you choose it, and CodeDen reuses your Gitea CLI login without storing a token: `gt` (gitea-cli, `gt auth login --host https://<server> --oauth`), or `tea` when `gt` isn't installed. The setup checklist and `codeden doctor` show which Gitea CLI is installed and its logins. Docker sandboxes, evidence files and webhooks stay GitHub-only for now.
- **The Repository tab of a project not on GitHub says what to do.** When `origin` is on a server your Gitea CLI login knows, it offers **Use Gitea / Forgejo**; otherwise it shows the login command for that server (`gt auth login --host …`, or `tea login add --url …` with `tea`), says when no Gitea CLI is installed, and **Check again** picks up a new login without a restart. It always links to Settings → Repository host.
