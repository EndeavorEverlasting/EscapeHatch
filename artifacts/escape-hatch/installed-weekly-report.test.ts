import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveWorkspace } from './workspace-file.ts';
import { readHostWorkspaceOwner, selectHostWorkspace } from './workspace-owner-file.ts';
import { readInstalledReportApplications } from './installed-weekly-report.ts';
import { WORKSPACE_SCHEMA } from './src/lib/workspace-bootstrap.ts';
import { APPLICATIONS_KEY, PROFILE_KEY, emptyProfile, type Application } from './src/lib/storage.ts';

const opportunity: Application = {
  id: 'synthetic-weekly-opportunity',
  company: 'Synthetic employer',
  role: 'Technician',
  url: 'https://jobs.example.test/synthetic',
  status: 'saved',
  priority: 'normal',
  notes: '',
  nextAction: 'Review',
  updatedAt: '2026-11-25T00:00:00Z',
};

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-weekly-installed-'));
  const file = path.join(root, 'workspace.v1.json');
  const saved = await saveWorkspace({ schema: WORKSPACE_SCHEMA, values: {
    [PROFILE_KEY]: { ...emptyProfile, first_name: 'Synthetic test owner' },
    [APPLICATIONS_KEY]: [opportunity],
  } }, null, file);
  return { root, file, saved, async cleanup() {
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'eh-weekly-installed-')) throw new Error('unsafe fixture cleanup');
    await fs.rm(root, { recursive: true, force: true });
  } };
}

test('installed reporting refuses unselected owner without creating a binding or changing the workspace', async () => {
  const f = await fixture(); try {
    const bytes = await fs.readFile(f.file);
    await assert.rejects(readInstalledReportApplications(f.root), /WEEKLY_REPORT_OWNER_NOT_SELECTED/);
    assert.equal(await readHostWorkspaceOwner(f.root), null);
    assert.deepEqual(await fs.readFile(f.file), bytes);
  } finally { await f.cleanup(); }
});

test('selected owner provides a private, repeatable and read-only report snapshot', async () => {
  const f = await fixture(); try {
    const selected = await selectHostWorkspace(f.saved.revision, f.root);
    const before = await fs.readFile(f.file);
    const first = await readInstalledReportApplications(f.root);
    const second = await readInstalledReportApplications(f.root);
    assert.deepEqual(first, [opportunity]);
    assert.deepEqual(second, first);
    assert.deepEqual(await fs.readFile(f.file), before);
    assert.deepEqual(await readHostWorkspaceOwner(f.root), selected.binding);
  } finally { await f.cleanup(); }
});

test('invalid ownership or symlinked workspace cannot become a reporting source', async () => {
  const f = await fixture(); try {
    await selectHostWorkspace(f.saved.revision, f.root);
    const binding = path.join(f.root, 'workspace-owner-binding.v1.json');
    const original = await fs.readFile(binding);
    await fs.writeFile(binding, '{ malformed');
    await assert.rejects(readInstalledReportApplications(f.root), /OWNER_RECORD_INVALID/);
    await fs.writeFile(binding, original);
    const duplicate = path.join(f.root, 'workspace-copy.json');
    await fs.copyFile(f.file, duplicate);
    await fs.rm(f.file);
    try {
      await fs.symlink(duplicate, f.file);
    } catch (error) {
      // Some nondeveloper Windows hosts forbid creating symlinks. Ownership
      // rejection above is still covered; this symlink case cannot be tested.
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
      return;
    }
    await assert.rejects(readInstalledReportApplications(f.root), /WEEKLY_REPORT_WORKSPACE_PATH_INVALID/);
  } finally { await f.cleanup(); }
});
