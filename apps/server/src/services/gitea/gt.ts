import type { Exec } from "../exec";
import type { GiteaCli, GiteaLogins } from "./cli";
import type { GiteaLogin } from "./remote";

/**
 * `gt` (gitea-cli, the official Gitea CLI): `gt auth status --json …` lists its accounts (no
 * tokens, exit 0 either way), and `gt auth token --host <server> --user <account>` prints the
 * one token CodeDen asks for, which `gt` keeps in the OS keyring (or its file store).
 */
export function gtCli(exec: Exec): GiteaCli {
  return {
    name: "gt",
    async logins(): Promise<GiteaLogins> {
      const result = await exec(
        "gt",
        ["--no-input", "auth", "status", "--json", "host,user,active,credential_available"],
        { timeoutMs: 10_000, maxOutput: 256 * 1024 },
      );
      if (result.notFound) return { installed: false };
      if (result.code !== 0) {
        return {
          installed: true,
          logins: [],
          error: "Could not list the gt accounts (`gt auth status`).",
        };
      }
      return { installed: true, logins: parseGtAccounts(result.stdout) };
    },
    async token(login: GiteaLogin): Promise<string | null> {
      const args = ["--no-input", "auth", "token", "--host", login.url];
      if (login.user) args.push("--user", login.user);
      const result = await exec("gt", args, { timeoutMs: 15_000, maxOutput: 16 * 1024 });
      const value = result.code === 0 ? result.stdout.trim() : "";
      return /^\S+$/.test(value) ? value : null;
    },
    loginCommand: (serverUrl) => `gt auth login --host ${serverUrl} --oauth`,
  };
}

/**
 * `gt auth status --json host,user,active,credential_available`: one row per account. Only each
 * instance's active account with a credential counts (the one `gt` itself would use); rows
 * without an http(s) host are left out.
 */
export function parseGtAccounts(stdout: string): GiteaLogin[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const out: GiteaLogin[] = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    if (!row || typeof row !== "object") continue;
    const host = typeof row.host === "string" ? row.host.trim().replace(/\/+$/, "") : "";
    const user = typeof row.user === "string" && row.user ? row.user : null;
    if (!/^https?:\/\/\S+$/i.test(host)) continue;
    if (row.active === false || row.credential_available === false) continue;
    out.push({
      name: user ? `${user}@${host}` : host,
      url: host,
      sshHost: null,
      user,
      isDefault: true,
    });
  }
  return out;
}
