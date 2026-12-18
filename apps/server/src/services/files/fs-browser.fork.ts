import { accessSync, constants } from "node:fs";

/**
 * Fork (New folder hardening): create folders only where the folder browser could list, so a
 * write-only drop folder stays off limits. Throws EACCES/EPERM, which `createDirectory` maps to
 * `folder_unreadable`.
 */
export function assertListable(dir: string): void {
  accessSync(dir, constants.R_OK);
}
