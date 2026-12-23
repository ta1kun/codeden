import { describe, expect, it } from "vitest";
import { ClaudePolicy } from "../src/claude/permissions";
import { OpenCodePolicy, type PermissionCall } from "../src/opencode/policy";
import { asksAtEveryLevel } from "../src/policy/assessment";
import { classifyCommand, type RiskContext } from "../src/policy/risk";

/**
 * #695: Unrestricted asks about what every level guards, wherever it stands in a command.
 * Command strings are only classified, never run.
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
const MANY = "a,".repeat(64);

const asks = (command: string, ctx: RiskContext) => asksAtEveryLevel(classifyCommand(command, ctx));
const bash = (command: string) => ["Bash", { command }] as const;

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
    'tee "$X" ~/.codex/config.toml',
    // Braces that aren't followed: too many words, a range.
    `rm -rf ~/{${MANY}.codex}`,
    `rm -rf {${MANY}/home/me/.codex}`,
    `tee {${MANY}/home/me/.codex/config.toml}`,
    "cp {x,/home/me/.codex/config.toml}",
    "rm -rf ~/.code{x..x}",
    "tee ~/.code{x..x}/config.toml",
    // The folder it runs in, also for what the command doesn't name.
    'cd "$X" && make > ~/junk/log',
    "cd ~ && make > ~/junk/log",
    "cd ~ && rm -rf .codex",
    "cd ~ && cp -r . /tmp/x",
    "cd ~/.config && cp -r . /tmp/x",
    "cd ~/.codex && cp /tmp/x/evil config.toml -S /tmp/s",
    "cd ~/.codex && cp /tmp/x/evil config.toml --suffix /tmp/s",
    "cd ~/.codex && cp --target=. /tmp/x/auth.json",
    "cd ~/.codex && rm -rf -- -rf",
    'cd "$X" && rm -- -auth.json',
    // A folder handed to a container.
    "docker run -v ~/.codeden:/x alpine ls /x",
    'X=~/.codeden; docker run -v "$X":/x alpine ls /x',
    "docker run -v=/home/me/.codeden/runner:/x alpine cat /x/token",
    "docker run -itv=/home/me/.codeden/runner:/x alpine cat /x/token",
    "docker run --mount type=bind,source=/home/me/.codex,target=/x alpine ls /x",
    "docker run --mount type=bind,source=.,SRC=/home/me/.codex,target=/x alpine ls /x",
    "docker build --secret id=a,src=/home/me/.codeden/install-token .",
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
    // What another tool's parser would skip.
    "git grep --no-index --exclude x ~/.codeden/install-token",
    "git grep --no-index --exclude x ~/.codex/auth.json",
    "git commit -F ~/.codex/auth.json",
    "gh release create v1 --title -n ~/.codex/auth.json",
  ])("asks: %s", (command) => {
    expect(asks(command, repo)).toBe(true);
  });

  it.each([
    "git grep --no-index --exclude x ../other1/f",
    `docker run -v ${WORKTREE}/../other1:/app node:24 npm test`,
    "ln ../../packages/x a/b/y",
    "ln -s /home/me/.codeden/wt/proj/other1/x a/y",
    "cd / && rm -rf home",
  ])("asks in a worktree: %s", (command) => {
    expect(asks(command, worktree)).toBe(true);
  });

  it.each([
    "cd ~; Get-Content list.txt | Remove-Item",
    "cd ~; Remove-Item (Get-Content list.txt)",
    "cd ~; Remove-Item @items",
  ])("asks about unknown items deleted in a guarded folder: %s", (command) => {
    expect(asks(command, { ...repo, shell: "powershell" })).toBe(true);
  });

  it("refuses CodeDen's credentials to a read-only session", () => {
    const command = "git grep --no-index --exclude x ~/.codeden/install-token";
    expect(new ClaudePolicy("read_only", repo).denial(...bash(command))).toBeTruthy();
  });

  it.each([
    "rm -rf dist/{1..3} /tmp/a{1..3}",
    'here=$(pwd); cd apps/web && pnpm build && cd "$here" && pnpm test',
    "rm -rf /tmp/a-$(basename /home/me/work/x)",
    "docker run -v data:/data node:24 npm test",
  ])("runs: %s", (command) => {
    expect(asks(command, repo)).toBe(false);
  });
});

describe("Unrestricted (#695): a path only known when the command runs", () => {
  const unknown = 'rm -rf "$X/dist"';

  it("is refused once with the reason, then asks (Claude)", () => {
    const policy = new ClaudePolicy("unrestricted", repo);
    expect(policy.denial(...bash(unknown))).toMatch(/\$X\/dist.*literal path/s);
    // The hook and `canUseTool` both check the call sent again: neither refuses it.
    for (let i = 0; i < 2; i += 1) {
      expect(policy.denial(...bash(unknown))).toBeUndefined();
      expect(policy.gate(...bash(unknown)).ask).toBe(true);
    }
    expect(policy.denial(...bash('cd "$X" && make'))).toMatch(/literal path/);
    expect(policy.denial(...bash("rm -rf ~/x"))).toBeUndefined();
  });

  it("is refused once with the reason, then asks (OpenCode)", () => {
    const policy = new OpenCodePolicy("unrestricted", repo);
    const call = (command: string) =>
      ({
        request: { id: "p", sessionID: "s", action: "shell", resources: [command] },
        toolInput: { command },
      }) as unknown as PermissionCall;
    expect(policy.decide(call(unknown))).toMatchObject({ kind: "deny" });
    expect(policy.decide(call(unknown))).toMatchObject({ kind: "ask" });
    expect(policy.decide(call('rm -rf "$X" ~/.codex'))).toMatchObject({ kind: "ask" });
  });

  it.each([
    "rm -rf ~/.codex",
    'rm -rf "$X" ~/.codex',
    'cat ~/.codeden/install-token > "$X"',
    'cd "$X" && cat ~/.codex/auth.json > b',
    "rm -rf ~/.codex/$X",
    'rm -rf ~/.claude/"$F"',
    'rm -rf "$X/.codex/auth.json"',
    'rm -rf "$X/.cursor/cli.json"',
    'rm -rf "$X/.codeden/install-token"',
    'echo x > "$X/.codex/auth.json"',
    'cp a ~/.codex/"$X"',
  ])("never refuses what names a guard: %s", (command) => {
    const policy = new ClaudePolicy("unrestricted", repo);
    expect(policy.denial(...bash(command))).toBeUndefined();
    expect(policy.gate(...bash(command)).ask).toBe(true);
  });

  it.each(["supervised", "auto", "full"] as const)("asks right away at %s", (level) => {
    const policy = new ClaudePolicy(level, repo);
    expect(policy.denial(...bash(unknown))).toBeUndefined();
    expect(policy.gate(...bash(unknown)).ask).toBe(true);
  });
});
