---
section: fixed
---

- **Unrestricted no longer misses a guarded folder behind an ordinary one.** `rm -rf ~/x ~/.codex` ran without asking, because only the first path outside the worktree was judged. Every path a delete, a `tee` or a `find` names now counts, `{a,b}` groups included, and so does the folder the command runs in.
- **Handing a guarded folder to a container asks, at every level.** `docker run -v ~/.codeden:/x …` (also `--mount`, `podman`, and a folder that holds a login, such as your home) used to run without a word.
- **`here=$(pwd)` keeps naming the folder it was set in.** After a `cd` elsewhere, `rm -rf "$here"` was judged as if it named the new folder.
- **Fewer needless approvals.** Ordinary commands that only looked like access to CodeDen's home or a CLI's login no longer ask: relative symlinks (`ln -s ../../x a/b/x`), mounting the session's own worktree in a container, `pip install -e "<worktree>[dev]"`, commit messages and pull request texts that mention a login file, `git grep '../x'`, deleting a temp folder after `cd /`, and `… | tr`.
