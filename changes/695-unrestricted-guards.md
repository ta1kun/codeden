---
section: fixed
---

- **Unrestricted no longer misses a guarded folder behind an ordinary one.** `rm -rf ~/x ~/.codex` ran without asking, because only the first path outside the worktree was judged. Every path a delete, a `tee` or a `find` names now counts, `{a,b}` groups included, and so does the folder the command runs in.
- **Handing a guarded folder to a container asks, at every level.** `docker run -v ~/.codeden:/x …` (also `--mount`, `podman`, and a folder that holds a login, such as your home) used to run without a word.
- **`here=$(pwd)` keeps naming the folder it was set in.** After a `cd` elsewhere, `rm -rf "$here"` was judged as if it named the new folder. A file name built with a `/` in its date (`log-$(date +%d/%m).txt`) counts as a path only known when the command runs, so it now asks at every level.
