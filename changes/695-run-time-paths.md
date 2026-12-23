---
section: changed
---

- **Unrestricted sessions no longer wait for you over a path in a variable.** When Claude Code or OpenCode writes or deletes a path only known when the command runs (`rm -rf "$X/dist"`), CodeDen now refuses the first try and tells the agent to run it again with the literal path. If the agent sends the same command again, you are asked as before. Anything that names CodeDen's home, a CLI's login or an allow-list still asks you directly, and the other levels don't change.
