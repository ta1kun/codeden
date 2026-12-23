import { describe, expect, it } from "vitest";
import { asksAtEveryLevel } from "../src/policy/assessment";
import { classifyCommand, type RiskContext } from "../src/policy/risk";

/**
 * #695: Unrestricted asks about what every level guards, wherever it stands in a command, and
 * about nothing else. Command strings are only classified, never run.
 */
const repo: RiskContext = {
  cwd: "/home/me/work/repo",
  platform: "linux",
  home: "/home/me",
  tempRoots: ["/tmp"],
  env: {},
  codedenHome: "/home/me/.codeden",
  shell: "posix",
};
const WORKTREE = "/home/me/.codeden/wt/proj/abc123";
const worktree: RiskContext = { ...repo, cwd: WORKTREE };

const asks = (command: string, ctx: RiskContext) => asksAtEveryLevel(classifyCommand(command, ctx));

describe("Unrestricted (#695): guards behind an ordinary target", () => {
  it.each([
    // An ordinary target first.
    "rm -rf ~/x ~/.codex",
    "rm -rf ~/x ~",
    "rm -rf ~/x ~/.codeden",
    'rm -rf ~/x "$X"',
    "rm -rf ~/{x,.codex}",
    "ls ~/x ~/.codex | xargs rm -rf",
    "find ~/x ~/.codex -delete",
    "find ~/x -name y -exec rm -rf ~/.codex \\;",
    "tee ~/x ~/.codex/config.toml",
    // The folder it runs in.
    'cd "$X" && make > ~/junk/log',
    "cd ~ && make > ~/junk/log",
    "cd ~ && rm -rf .codex",
    // A folder handed to a container.
    "docker run -v ~/.codeden:/x alpine ls /x",
    'X=~/.codeden; docker run -v "$X":/x alpine ls /x',
    "docker run --mount type=bind,source=/home/me/.codex,target=/x alpine ls /x",
    "podman run --volume=/:/host alpine ls /host",
    // Where the shell was, not where it is.
    'cd ~/.codex; h=$(pwd); cd ~/work/repo; rm -rf "$h"',
    'cd ~; h=$(pwd); cd x; rm -rf "$h/.codex"',
    "rm -rf $(date +/home/me/.codex)",
    "rm -rf ~/$(basename /x/.codex)",
    'rm -rf ~/$(basename "/x/.codex/")',
    'rm -rf ~/$(basename /x/.co"dex")',
    "rm -rf ~/$(basename .codexa a)",
    // A link is read from its own folder.
    "ln -s .codex ~/l",
    "ln -s .codeden ~/l",
  ])("asks: %s", (command) => {
    expect(asks(command, repo)).toBe(true);
  });
});

describe("Unrestricted (#695): ordinary work next to a guard", () => {
  it.each([
    "ln -sfn ../../packages/x/node_modules .scratch/base/node_modules",
    `docker run -v ${WORKTREE}:/app -v data:/data node:24 npm test`,
    `uv pip install -e "${WORKTREE}[dev]"`,
    'git commit -m "docs: explain ~/.codex/auth.json"',
    'gh pr create --title x --body "see ~/.codex/auth.json"',
    "git grep -n '../policy' -- packages",
    "cd / && rm -rf /tmp/x",
    "cd ~/.claude/projects/x && tail a.jsonl | tr -d x",
    'here=$(pwd); cd apps/web && pnpm build && cd "$here" && pnpm test',
    "rm -rf /tmp/a-$(basename /home/me/.codeden/wt/proj/abc123)",
  ])("runs: %s", (command) => {
    expect(asks(command, worktree)).toBe(false);
  });

  it.each([
    "ln -s ../../packages/x node_modules/y",
    "ln ../../packages/x a/b/y",
    'ln -s ../../packages/x "$D/y"',
    "ln -s ../x ../z a/",
    "ln -s /home/me/.codeden/wt/proj/other1/x a/y",
    `docker run -v ${WORKTREE}/../other1:/app node:24 npm test`,
    'uv pip install -e "../other1[dev]"',
    "git commit -F ~/.codex/auth.json",
    "gh release create v1 --title -n ~/.codex/auth.json",
    "docker run --mount type=bind,source=.,SRC=..,target=/x node:24 npm test",
    "git grep --no-index x ../other1",
    "cd / && rm -rf home",
    "cd ~/.claude/projects/x && tr -d x < a > b",
  ])("still asks: %s", (command) => {
    expect(asks(command, worktree)).toBe(true);
  });
});
