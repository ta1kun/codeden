---
section: added
---

- **Gitea and Forgejo projects.** A project whose `origin` is on a Gitea or Forgejo server gets issues, triage, pull requests linked to their issue, checks (commit statuses, so Gitea Actions too), the inbox's PR items, trusted authors and the Software and Dark Factories. Pick **Gitea / Forgejo** under **Repository host** in the project's settings: only you choose it, and CodeDen reuses your `tea` login without storing a token. The setup checklist and `codeden doctor` show the Gitea CLI and its logins. Docker sandboxes, evidence files and webhooks stay GitHub-only for now.
- **The Repository tab of a project not on GitHub says what to do.** When `origin` is on a server your `tea` login knows, it offers **Use Gitea / Forgejo**; otherwise it shows the `tea login add --url …` command for that server, says when `tea` isn't installed, and **Check again** picks up a new login without a restart. It always links to Settings → Repository host.
