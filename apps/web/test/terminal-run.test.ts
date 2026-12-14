import { describe, expect, it } from "vitest";
import { shellCommand } from "@/lib/terminal-run";

describe("shellCommand", () => {
  it("runs only shell blocks and blocks without a language", () => {
    expect(shellCommand("bash", "pnpm test\n")).toBe("pnpm test");
    expect(shellCommand("zsh", "ls")).toBe("ls");
    expect(shellCommand("", "pnpm test")).toBe("pnpm test");
    expect(shellCommand("ts", "pnpm test")).toBeNull();
    for (const plain of ["text", "txt", "plaintext", "log", "output"]) {
      expect(shellCommand(plain, "pnpm test")).toBeNull();
    }
    expect(shellCommand("sh", "  \n")).toBeNull();
    expect(shellCommand("", "  \n")).toBeNull();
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
