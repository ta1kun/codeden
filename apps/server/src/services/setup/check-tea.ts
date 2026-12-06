import { parseTeaLogins } from "../gitea/tea";
import { base, type CheckEnv, type CheckResult, installFix } from "./check-base";
import { lookupTool } from "./tool-lookup";

/**
 * The Gitea CLI (`tea`, §9 Forges): optional, only Gitea projects need it. CodeDen reuses its
 * logins and stores no Gitea token, so the check lists them (names and servers, never tokens).
 */
export async function checkTea({ exec, locate, platform }: CheckEnv): Promise<CheckResult> {
  const tool = await lookupTool(locate, "tea", base("tea"), {
    message: "Gitea CLI is not installed (optional: only Gitea projects need it)",
    fix: installFix("tea", platform),
  });
  if (!tool.found) return tool.result;
  const installed = {
    ...base("tea"),
    ...tool.extra,
    installed: true,
    version: tool.version,
    executablePath: tool.path,
  };
  const listed = await exec(tool.path, ["login", "list", "--output", "json"], {
    timeoutMs: 10_000,
  });
  const logins = listed.code === 0 ? parseTeaLogins(listed.stdout) : [];
  if (logins.length === 0) {
    return {
      ...installed,
      loggedIn: false,
      state: "missing",
      message: "No Gitea login: run `tea login add` for your server",
      // Interactive: the user runs it in a terminal of their own.
      fix: { kind: "configure", command: "tea login add" },
    };
  }
  return {
    ...installed,
    loggedIn: true,
    account: logins.map((l) => (l.user ? `${l.user}@${l.name}` : l.name)).join(", "),
    state: "ok",
    message: `Logged in to ${logins.map((l) => l.url).join(", ")}`,
  };
}
