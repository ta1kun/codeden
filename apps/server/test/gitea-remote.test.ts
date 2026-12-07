import { describe, expect, it } from "vitest";
import { type GiteaLogin, matchGiteaRemote, parseRemote } from "../src/services/gitea/remote";
import { credentialPassword, parseTeaLogins } from "../src/services/gitea/tea";

/**
 * Which of the user's `tea` logins a project's `origin` belongs to (§9 Forges). The server a
 * token goes to is always the login's own URL, so a remote must never be matched to the wrong
 * login, and nothing read from the remote may become the server.
 */

const login = (over: Partial<GiteaLogin> = {}): GiteaLogin => ({
  name: "work",
  url: "https://git.example.com",
  sshHost: null,
  user: "ana",
  isDefault: true,
  ...over,
});

describe("matchGiteaRemote", () => {
  const logins = [login()];

  it.each([
    "https://git.example.com/acme/app.git",
    "https://git.example.com/acme/app",
    "https://git.example.com/acme/app/",
    "https://ana@git.example.com/acme/app.git",
    "HTTPS://GIT.EXAMPLE.COM/acme/app.git",
    "git@git.example.com:acme/app.git",
    "git.example.com:acme/app",
    "ssh://git@git.example.com/acme/app.git",
    "ssh://git@git.example.com:2222/acme/app.git",
  ])("finds acme/app on the login's server in %s", (remote) => {
    expect(matchGiteaRemote(remote, logins)).toEqual({
      owner: "acme",
      repo: "app",
      serverUrl: "https://git.example.com",
      login: "work",
    });
  });

  it("handles a server under a sub-path and a port", () => {
    const sub = [login({ url: "https://example.com:8443/git/" })];
    expect(matchGiteaRemote("https://example.com:8443/git/acme/app.git", sub)).toMatchObject({
      owner: "acme",
      repo: "app",
      serverUrl: "https://example.com:8443/git",
    });
    // ssh paths carry no sub-path, but may.
    expect(matchGiteaRemote("ssh://git@example.com:2222/acme/app.git", sub)?.repo).toBe("app");
    expect(matchGiteaRemote("ssh://git@example.com/git/acme/app.git", sub)?.repo).toBe("app");
    // Wrong port, or outside the sub-path: another server.
    expect(matchGiteaRemote("https://example.com/git/acme/app.git", sub)).toBeNull();
    expect(matchGiteaRemote("https://example.com:8443/acme/app.git", sub)).toBeNull();
  });

  it("matches ssh remotes on the login's own ssh host", () => {
    const split = [login({ sshHost: "ssh.example.com:2222" })];
    expect(matchGiteaRemote("ssh://git@ssh.example.com:2222/acme/app.git", split)?.owner).toBe(
      "acme",
    );
    expect(matchGiteaRemote("git@ssh.example.com:acme/app.git", split)?.owner).toBe("acme");
    expect(matchGiteaRemote("ssh://git@ssh.example.com:22/acme/app.git", split)).toBeNull();
  });

  it("matches nothing elsewhere: other hosts, GitHub, look-alikes, odd paths", () => {
    for (const remote of [
      "https://github.com/acme/app.git",
      "git@github.com:acme/app.git",
      "https://git.example.com.evil.test/acme/app.git",
      "https://evil.test/git.example.com/acme/app.git",
      "https://git.example.com/acme/group/app.git",
      "https://git.example.com/acme",
      "file:///srv/git/acme/app.git",
      "/srv/git/acme/app.git",
      "",
    ]) {
      expect(matchGiteaRemote(remote, logins), remote).toBeNull();
    }
  });

  it("picks the login whose server the remote is on", () => {
    const two = [login({ name: "home", url: "https://code.home.test" }), login()];
    expect(matchGiteaRemote("https://git.example.com/acme/app.git", two)?.login).toBe("work");
  });

  it("parses remote kinds", () => {
    expect(parseRemote("git@host:a/b.git")).toMatchObject({ ssh: true, hostname: "host" });
    expect(parseRemote("https://host:3000/a/b")).toMatchObject({ ssh: false, port: "3000" });
    expect(parseRemote("ftp://host/a/b")).toBeNull();
  });
});

describe("tea output", () => {
  it("reads `tea login list -o json` and drops rows without a name or http(s) URL", () => {
    const stdout = JSON.stringify([
      {
        name: "work",
        url: "https://git.example.com/",
        ssh_host: "git.example.com",
        user: "ana",
        default: "true",
      },
      { Name: "old", URL: "http://gitea.lan:3000", "SSH Host": "", User: "bo", Default: "false" },
      { name: "", url: "https://x.test" },
      { name: "bad", url: "javascript:alert(1)" },
    ]);
    expect(parseTeaLogins(stdout)).toEqual([
      {
        name: "work",
        url: "https://git.example.com",
        sshHost: "git.example.com",
        user: "ana",
        isDefault: true,
      },
      { name: "old", url: "http://gitea.lan:3000", sshHost: null, user: "bo", isDefault: false },
    ]);
    expect(parseTeaLogins("not json")).toEqual([]);
    expect(parseTeaLogins("{}")).toEqual([]);
  });

  it("reads the password line of a git credential answer", () => {
    expect(credentialPassword("protocol=https\nhost=h\nusername=ana\npassword=abc123\n")).toBe(
      "abc123",
    );
    expect(credentialPassword("protocol=https\nhost=h\n")).toBeNull();
    expect(credentialPassword("password=two words\n")).toBeNull();
  });
});
