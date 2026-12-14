import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { badRequest } from "../errors";
import { isInside, realPathOf } from "../files/path-guard";

/**
 * Refuse a folder to clone into (the Clone folder setting, or the one picked in Add project)
 * unless it is an absolute path to an existing, writable folder outside CodeDen's home
 * (`dataHome`; symlinks are followed). The 400 says what is wrong.
 */
export function checkCloneFolder(dir: string, dataHome: string | undefined): void {
  const refuse = (why: string) =>
    badRequest(`Can't clone into ${dir}: ${why}`, "invalid_clone_folder");
  if (!isAbsolute(dir)) throw refuse("use an absolute path.");
  const real = realPathOf(dir);
  if (!real) throw refuse("the folder doesn't exist.");
  if (!statSync(real).isDirectory()) throw refuse("it isn't a folder.");
  try {
    accessSync(real, constants.W_OK);
  } catch {
    throw refuse("CodeDen can't write to it.");
  }
  const home = dataHome && realPathOf(dataHome);
  if (home && isInside(home, real)) throw refuse("it is inside CodeDen's home.");
}

/**
 * The folder a clone goes into when the request names no exact path: the one the request
 * picked, else the Clone folder setting (both checked with `checkCloneFolder`), else the default
 * `projectsDir`, which is created when missing.
 */
export function cloneParent(
  requested: string | undefined,
  deps: { projectsDir: string; cloneDir?: () => string | null; dataHome?: string },
): string {
  const chosen = requested ?? deps.cloneDir?.() ?? null;
  if (!chosen) return deps.projectsDir;
  checkCloneFolder(chosen, deps.dataHome);
  return chosen;
}
