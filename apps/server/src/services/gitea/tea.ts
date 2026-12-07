import type { Exec } from "../exec";
import type { TeaLogin } from "./remote";

/** A Gitea token from a `tea` login. Never logged, persisted or returned by an API. */
export interface GiteaToken {
  value: string;
  /** The `tea` login it came from. */
  login: string;
}

export interface TeaAuthDeps {
  exec: Exec;
  /** How long the login list and a missing token are remembered (default 30 s). */
  ttlMs?: number;
  now?: () => number;
}

const NOT_INSTALLED = "The Gitea CLI (tea) is not installed. Install it and run `tea login add`.";

/**
 * The user's `tea` logins (§9 Forges): CodeDen stores no Gitea token. It lists the logins with
 * `tea login list -o json` (names and URLs only) and, when it needs a server's token, asks
 * `tea login helper get` for it over git's credential protocol, the documented way `tea` hands
 * its stored token to other programs. The token is kept in memory only; `invalidate()` after a
 * 401 makes the next call ask `tea` again, so a new `tea login` is picked up without a restart.
 */
export class TeaAuth {
  private logins: { value: TeaLogin[]; at: number } | null = null;
  private readonly tokens = new Map<string, GiteaToken>();
  private readonly misses = new Map<string, { at: number; reason: string }>();
  private reason: string | null = null;

  constructor(private readonly deps: TeaAuthDeps) {}

  /** The user's logins; empty when `tea` is missing or has none. */
  async list(): Promise<TeaLogin[]> {
    if (this.logins && this.now() - this.logins.at < this.ttl()) return this.logins.value;
    const value = await this.readLogins();
    this.logins = { value, at: this.now() };
    return value;
  }

  /** Forget the logins and misses, so the next look-up asks `tea` (after a new `tea login`). */
  reload(): void {
    this.logins = null;
    this.misses.clear();
  }

  /** Why the last lookup found nothing, for the "not connected" state. */
  lastReason(serverUrl?: string): string | null {
    return (serverUrl ? this.misses.get(serverUrl)?.reason : null) ?? this.reason;
  }

  /** The login whose URL is `serverUrl`, if the user still has it. */
  async loginFor(serverUrl: string): Promise<TeaLogin | null> {
    const wanted = trimSlash(serverUrl);
    return (await this.list()).find((l) => trimSlash(l.url) === wanted) ?? null;
  }

  /** The token of the login for `serverUrl`, or null when there is none. */
  async token(serverUrl: string): Promise<GiteaToken | null> {
    const cached = this.tokens.get(serverUrl);
    if (cached) return cached;
    const miss = this.misses.get(serverUrl);
    if (miss && this.now() - miss.at < this.ttl()) return null;
    const login = await this.loginFor(serverUrl);
    if (!login) {
      return this.missed(
        serverUrl,
        this.reason ?? `No tea login for ${serverUrl}. Run \`tea login add --url ${serverUrl}\`.`,
      );
    }
    const value = await this.readToken(login, serverUrl);
    if (!value) return null;
    const token = { value, login: login.name };
    this.tokens.set(serverUrl, token);
    this.misses.delete(serverUrl);
    return token;
  }

  /** Forget a token the server rejected (and the login list, which may have changed). */
  invalidate(serverUrl: string, rejected?: GiteaToken): void {
    const cached = this.tokens.get(serverUrl);
    if (!rejected || cached?.value === rejected.value) this.tokens.delete(serverUrl);
    this.misses.delete(serverUrl);
    this.logins = null;
  }

  private async readLogins(): Promise<TeaLogin[]> {
    try {
      const result = await this.deps.exec("tea", ["login", "list", "--output", "json"], {
        timeoutMs: 10_000,
        maxOutput: 256 * 1024,
      });
      if (result.notFound) {
        this.reason = NOT_INSTALLED;
        return [];
      }
      if (result.code !== 0) {
        this.reason = "Could not list the tea logins (`tea login list`).";
        return [];
      }
      const logins = parseTeaLogins(result.stdout);
      this.reason = logins.length === 0 ? "tea has no logins. Run `tea login add`." : null;
      return logins;
    } catch {
      this.reason = "Could not run the Gitea CLI (tea).";
      return [];
    }
  }

  private async readToken(login: TeaLogin, serverUrl: string): Promise<string | null> {
    let url: URL;
    try {
      url = new URL(login.url);
    } catch {
      return this.missed(serverUrl, `The tea login ${login.name} has no valid URL.`);
    }
    // git's credential protocol: key=value lines, ended by a blank line.
    const input = `protocol=${url.protocol.replace(/:$/, "")}\nhost=${url.host}\n\n`;
    try {
      const result = await this.deps.exec(
        "tea",
        ["login", "helper", "get", "--login", login.name],
        {
          timeoutMs: 15_000,
          maxOutput: 16 * 1024,
          input,
        },
      );
      if (result.notFound) return this.missed(serverUrl, NOT_INSTALLED);
      const value = result.code === 0 ? credentialPassword(result.stdout) : null;
      if (value) return value;
      return this.missed(
        serverUrl,
        `tea has no token for the login ${login.name}. Run \`tea login add\` again.`,
      );
    } catch {
      return this.missed(serverUrl, "Could not run the Gitea CLI (tea).");
    }
  }

  private missed(serverUrl: string, reason: string): null {
    this.misses.set(serverUrl, { at: this.now(), reason });
    return null;
  }

  private ttl(): number {
    return this.deps.ttlMs ?? 30_000;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** The `password=` line of a git credential answer: one word, else null. */
export function credentialPassword(stdout: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("password=")) continue;
    const value = line.slice("password=".length).trim();
    return /^\S+$/.test(value) ? value : null;
  }
  return null;
}

/**
 * `tea login list -o json`: an array of rows whose keys are the table's headers (`name`, `url`,
 * `ssh_host`, `user`, `default`; older versions keep the header's case and spacing). Rows
 * without a name or an http(s) URL are left out. Holds no token.
 */
export function parseTeaLogins(stdout: string): TeaLogin[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const out: TeaLogin[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const field = (name: string): string => {
      for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
        if (key.toLowerCase().replace(/[\s_-]/g, "") === name) return String(value ?? "").trim();
      }
      return "";
    };
    const name = field("name");
    const url = field("url");
    if (!name || !/^https?:\/\/[^\s]+$/i.test(url)) continue;
    out.push({
      name,
      url: trimSlash(url),
      sshHost: field("sshhost") || null,
      user: field("user") || null,
      isDefault: field("default").toLowerCase() === "true",
    });
  }
  return out;
}
