import type { GiteaCli } from "../gitea/cli";
import { gtCli } from "../gitea/gt";
import { teaCli } from "../gitea/tea";
import { base, type CheckEnv, type CheckResult, installFix } from "./check-base";
import { lookupTool } from "./tool-lookup";

/**
 * The Gitea CLI (§9 Forges): optional, only Gitea projects need it. `gt` (gitea-cli) when it is
 * installed, else `tea`. CodeDen reuses its logins and stores no Gitea token, so the check lists
 * them (servers and accounts, never tokens). The executable's name says which CLI it is.
 */
export async function checkTea(env: CheckEnv): Promise<CheckResult> {
  const { exec, locate, platform } = env;
  const missing = {
    message: "Gitea CLI is not installed (optional: only Gitea projects need it)",
    fix: installFix("tea", platform),
  };
  let notFound: CheckResult | null = null;
  for (const [name, cli] of [
    ["gt", gtCli(exec)],
    ["tea", teaCli(exec)],
  ] as Array<[string, GiteaCli]>) {
    const tool = await lookupTool(locate, name, base("tea"), missing);
    if (!tool.found) {
      // `gt`'s answer stands for both: a broken copy of it is worth showing.
      notFound ??= tool.result;
      continue;
    }
    const installed = {
      ...base("tea"),
      ...tool.extra,
      installed: true,
      version: tool.version,
      executablePath: tool.path,
    };
    const listed = await cli.logins();
    const logins = listed.installed ? listed.logins : [];
    if (logins.length === 0) {
      const command = cli.loginCommand("https://<server>");
      return {
        ...installed,
        loggedIn: false,
        state: "missing",
        message: `No Gitea login: run \`${command}\` for your server`,
        // Interactive: the user runs it in a terminal of their own.
        fix: { kind: "configure", command },
      };
    }
    return {
      ...installed,
      loggedIn: true,
      account: logins.map((l) => l.name).join(", "),
      state: "ok",
      message: `Logged in to ${logins.map((l) => l.url).join(", ")} (${name})`,
    };
  }
  return notFound ?? { ...base("tea"), state: "missing", ...missing };
}
