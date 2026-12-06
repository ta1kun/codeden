---
section: added
---

- **Gitea and Forgejo projects.** A project whose `origin` is on a Gitea or Forgejo server gets issues, triage, pull requests linked to their issue, checks (commit statuses, so Gitea Actions too), the inbox's PR items, trusted authors and the Software and Dark Factories. Pick **Gitea / Forgejo** under **Repository host** in the project's settings: only you choose it, and CodeDen reuses your `tea` login without storing a token. The setup checklist and `codeden doctor` show the Gitea CLI and its logins. Docker sandboxes, evidence files and webhooks stay GitHub-only for now.
