import type { Exec } from "../exec";
import { noteGiteaCli } from "../github/forge-cli";
import { type GiteaCli, type GiteaCliName, noGiteaCli } from "./cli";
import { gtCli } from "./gt";
import type { GiteaLogin } from "./remote";
import { teaCli } from "./tea";

/** A Gitea token from a CLI login. Never logged, persisted or returned by an API. */
export interface GiteaToken {
  value: string;
  /** The login it came from. */
  login: string;
}

export interface GiteaAuthDeps {
  exec: Exec;
  /** The CLIs to try, in order (default `gt`, then `tea`): the first installed one is used. */
  clis?: GiteaCli[];
  /** How long the login list and a missing token are remembered (default 30 s). */
  ttlMs?: number;
  now?: () => number;
}

interface Listed {
  cli: GiteaCli | null;
  logins: GiteaLogin[];
  at: number;
}

/**
 * The user's Gitea CLI logins (§9 Forges): CodeDen stores no Gitea token. It uses the first
 * installed CLI (`gt`, else `tea`), lists its logins (servers and accounts only) and, when it
 * needs a server's token, asks the CLI for it. The token is kept in memory only and goes only
 * to its login's own server; `invalidate()` after a 401 makes the next call ask again, so a new
 * login is picked up without a restart.
 */
export class GiteaAuth {
  private listed: Listed | null = null;
  private readonly tokens = new Map<string, GiteaToken>();
  private readonly misses = new Map<string, { at: number; reason: string }>();
  private reason: string | null = null;
  private readonly clis: GiteaCli[];

  constructor(private readonly deps: GiteaAuthDeps) {
    this.clis = deps.clis ?? [gtCli(deps.exec), teaCli(deps.exec)];
  }

  /** The user's logins; empty when no Gitea CLI is installed or it has none. */
  async list(): Promise<GiteaLogin[]> {
    return (await this.read()).logins;
  }

  /** The installed CLI CodeDen uses, or null when there is none. */
  async cli(): Promise<GiteaCliName | null> {
    return (await this.read()).cli?.name ?? null;
  }

  /** The command that logs in to `serverUrl` with the installed CLI (`gt` when there is none). */
  async loginCommand(serverUrl: string): Promise<string> {
    const cli = (await this.read()).cli ?? this.clis[0];
    return cli ? cli.loginCommand(serverUrl) : `gt auth login --host ${serverUrl} --oauth`;
  }

  /** Forget the logins and misses, so the next look-up asks the CLI (after a new login). */
  reload(): void {
    this.listed = null;
    this.misses.clear();
  }

  /** Why the last lookup found nothing, for the "not connected" state. */
  lastReason(serverUrl?: string): string | null {
    return (serverUrl ? this.misses.get(serverUrl)?.reason : null) ?? this.reason;
  }

  /** The login whose URL is `serverUrl`, if the user still has it. */
  async loginFor(serverUrl: string): Promise<GiteaLogin | null> {
    const wanted = trimSlash(serverUrl);
    return (await this.list()).find((l) => trimSlash(l.url) === wanted) ?? null;
  }

  /** The token of the login for `serverUrl`, or null when there is none. */
  async token(serverUrl: string): Promise<GiteaToken | null> {
    const cached = this.tokens.get(serverUrl);
    if (cached) return cached;
    const miss = this.misses.get(serverUrl);
    if (miss && this.now() - miss.at < this.ttl()) return null;
    const { cli } = await this.read();
    if (!cli) return this.missed(serverUrl, noGiteaCli(serverUrl));
    const login = await this.loginFor(serverUrl);
    if (!login) {
      return this.missed(
        serverUrl,
        `No ${cli.name} login for ${serverUrl}. Run \`${cli.loginCommand(serverUrl)}\`.`,
      );
    }
    let value: string | null = null;
    try {
      value = await cli.token(login);
    } catch {
      return this.missed(serverUrl, `Could not run the Gitea CLI (${cli.name}).`);
    }
    if (!value) {
      return this.missed(
        serverUrl,
        `${cli.name} has no token for ${login.name}. Run \`${cli.loginCommand(serverUrl)}\` again.`,
      );
    }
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
    this.listed = null;
  }

  private async read(): Promise<Listed> {
    if (this.listed && this.now() - this.listed.at < this.ttl()) return this.listed;
    let found: Listed = { cli: null, logins: [], at: this.now() };
    this.reason = noGiteaCli("https://<server>");
    for (const cli of this.clis) {
      let listed: Awaited<ReturnType<GiteaCli["logins"]>>;
      try {
        listed = await cli.logins();
      } catch {
        this.reason = `Could not run the Gitea CLI (${cli.name}).`;
        continue;
      }
      if (!listed.installed) continue;
      found = { cli, logins: listed.logins, at: this.now() };
      this.reason =
        listed.error ??
        (listed.logins.length === 0
          ? `${cli.name} has no logins. Run \`${cli.loginCommand("https://<server>")}\`.`
          : null);
      break;
    }
    this.listed = found;
    // None installed: briefs name `gt`, the CLI the setup check asks for.
    noteGiteaCli(found.cli?.name ?? "gt");
    return found;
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
