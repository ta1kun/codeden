import { describe, expect, it } from "vitest";
import { shellCommand } from "@/lib/terminal-run";

describe("shellCommand", () => {
  it("runs only shell blocks", () => {
    expect(shellCommand("bash", "pnpm test\n")).toBe("pnpm test");
    expect(shellCommand("zsh", "ls")).toBe("ls");
    expect(shellCommand("ts", "pnpm test")).toBeNull();
    expect(shellCommand("", "pnpm test")).toBeNull();
    expect(shellCommand("sh", "  \n")).toBeNull();
  });

  it("sends a multi-line block as it is", () => {
    expect(shellCommand("sh", "cd app\r\npnpm i\n\n")).toBe("cd app\npnpm i");
  });

  it("keeps only prompted lines of a session, without the prompt", () => {
    expect(shellCommand("console", "$ npm i\nadded 3 packages\n$ npm test\nok")).toBe(
      "npm i\nnpm test",
    );
    expect(shellCommand("bash", "  $ git status")).toBe("git status");
    expect(shellCommand("terminal", "echo $HOME")).toBe("echo $HOME");
  });
});
