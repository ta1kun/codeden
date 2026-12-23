---
section: fixed
---

- **Unrestricted no longer misses a guarded folder behind an ordinary one.** `rm -rf ~/x ~/.codex` ran without asking, because only the first path outside the worktree was judged. Every path a delete, a `tee` or a `find` names now counts, `{a,b}` groups included, and so does the folder the command runs in.
- **Handing a guarded folder to a container asks, at every level.** `docker run -v ~/.codeden:/x …` (also `--mount`, `podman`, and a folder that holds a login, such as your home) used to run without a word.
- **File names built from a date or `basename` are checked for what they can print.** Writing or deleting `log-$(date +%d/%m).txt` or `~/$(basename x/.codex)` now asks at every level: a `/` or a leading dot can lead to another path. `log-$(date +%F).txt` still runs.
