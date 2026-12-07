---
section: added
---

- **Docker sandboxes for Gitea projects.** A Gitea or Forgejo project can pick **Docker** under **Where sessions run**: each container clones from the project's own Gitea server and pushes back with your Gitea CLI login's token, handed to one git operation at a time and only to that server over https. It is never written to the image, the container's git config, its environment or a file. The server must be on https with a certificate from a public authority and reachable from containers on this machine; a server on plain http or on `localhost` can't be picked, and the setting says why. Upstash Box sandboxes stay GitHub-only.
