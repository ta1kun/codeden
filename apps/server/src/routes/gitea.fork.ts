import {
  DetectFolderRequest,
  type GiteaServersResponse,
  SetProjectForgeRequest,
} from "@codeden/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import {
  detectFolder,
  projectForgeInfo,
  setProjectForge,
} from "../services/projects/gitea-projects";
import { jsonBody } from "./validate";

/**
 * Fork (Gitea and Forgejo forge): the Gitea and repository-host routes, mounted under `/api` by
 * `createApi` before `projectRoutes`. `forge` reads and sets the repository host the user picks
 * in the project's settings (§9 Forges); only the UI calls it, no MCP tool reaches it.
 */
export function giteaForkRoutes(s: AppServices) {
  return (
    new Hono()
      // "Check again" after a new Gitea CLI login sees it without a restart; then the upstream
      // refresh route answers.
      .post("/projects/:id/refresh", async (_c, next) => {
        s.github.gitea.auth.reload();
        await next();
      })
      .post("/projects/detect", jsonBody(DetectFolderRequest), async (c) =>
        c.json(await detectFolder(s.projects, c.req.valid("json").path)),
      )
      .get("/projects/:id/forge", async (c) =>
        c.json(await projectForgeInfo(s.projects, c.req.param("id"))),
      )
      .put("/projects/:id/forge", jsonBody(SetProjectForgeRequest), async (c) => {
        const { forge } = c.req.valid("json");
        const result = await setProjectForge(s.projects, s.store, c.req.param("id"), forge);
        s.github.sync.soon(result.project.id, { now: true });
        return c.json(result);
      })
      // The servers the user's Gitea CLI is logged in to (no tokens).
      .get("/gitea/servers", async (c) => {
        const auth = s.github.gitea.auth;
        auth.reload();
        const [cli, logins] = await Promise.all([auth.cli(), auth.list()]);
        const servers = logins.map((l) => ({ url: l.url, user: l.user }));
        return c.json<GiteaServersResponse>({ cli, servers });
      })
  );
}
