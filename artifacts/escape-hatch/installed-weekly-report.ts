/**
 * Read-only report adapter for the single already-selected installed applicant workspace.
 * It neither selects an owner nor writes/exports private source state.
 * P04 parent: https://github.com/EndeavorEverlasting/EscapeHatch/issues/69
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { userDataRoot } from './user-data.ts';
import { readWorkspace } from './workspace-file.ts';
import { readHostWorkspaceOwner } from './workspace-owner-file.ts';
import { APPLICATIONS_KEY, parseApplicationsStorage, type Application } from './src/lib/storage.ts';

export async function readInstalledReportApplications(root = userDataRoot()): Promise<Application[]> {
  // Existing owner record is required; reporting must never enroll a new owner.
  const firstOwner = await readHostWorkspaceOwner(root);
  if (!firstOwner) throw new Error('WEEKLY_REPORT_OWNER_NOT_SELECTED');

  const file = path.join(root, 'workspace.v1.json');
  let beforeStat: Awaited<ReturnType<typeof fs.lstat>>;
  try { beforeStat = await fs.lstat(file); }
  catch { throw new Error('WEEKLY_REPORT_WORKSPACE_REQUIRED'); }
  if (!beforeStat.isFile() || beforeStat.isSymbolicLink()) throw new Error('WEEKLY_REPORT_WORKSPACE_PATH_INVALID');

  const before = await readWorkspace(file);
  if (!before) throw new Error('WEEKLY_REPORT_WORKSPACE_REQUIRED');
  const secondOwner = await readHostWorkspaceOwner(root);
  const after = await readWorkspace(file);
  const afterStat = await fs.lstat(file);
  if (!secondOwner || !after || before.revision !== after.revision ||
      beforeStat.dev !== afterStat.dev || beforeStat.ino !== afterStat.ino ||
      afterStat.isSymbolicLink() || !afterStat.isFile() ||
      firstOwner.ownerId !== secondOwner.ownerId ||
      firstOwner.workspaceId !== secondOwner.workspaceId ||
      firstOwner.installationId !== secondOwner.installationId) {
    throw new Error('WEEKLY_REPORT_WORKSPACE_CHANGED');
  }

  const applications = parseApplicationsStorage(before.workspace.values[APPLICATIONS_KEY] ?? []);
  if (!applications) throw new Error('WEEKLY_REPORT_INVALID_APPLICATIONS');
  return applications;
}
