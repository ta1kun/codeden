import type { Exec } from "../exec";
import { GiteaAuth } from "./auth";
import { GiteaClient } from "./client";
import { GiteaForge } from "./forge";
import { type GiteaRemote, matchGiteaRemote } from "./remote";

export interface GiteaForgesDeps {
  exec: Exec;
  /** `fetch` for the Gitea API (tests pass a fake Gitea). */
  fetch?: typeof fetch;
}

/**
 * The Gitea servers CodeDen talks to (§9 Forges), one forge per server URL, all with the user's
 * Gitea CLI logins (`gt`, else `tea`). A project names its server (the URL of the login the user picked it with); a
 * token only ever goes to the server of the login it belongs to.
 */
export class GiteaForges {
  readonly auth: GiteaAuth;
  private readonly forges = new Map<string, GiteaForge>();

  constructor(private readonly deps: GiteaForgesDeps) {
    this.auth = new GiteaAuth({ exec: deps.exec });
  }

  forge(serverUrl: string): GiteaForge {
    const key = serverUrl.replace(/\/+$/, "");
    let forge = this.forges.get(key);
    if (!forge) {
      forge = new GiteaForge(
        new GiteaClient({ serverUrl: key, auth: this.auth, fetch: this.deps.fetch }),
      );
      this.forges.set(key, forge);
    }
    return forge;
  }

  /** The repository a remote names on one of the user's Gitea CLI servers, if any. */
  async match(remoteUrl: string | null): Promise<GiteaRemote | null> {
    if (!remoteUrl) return null;
    return matchGiteaRemote(remoteUrl, await this.auth.list());
  }
}
