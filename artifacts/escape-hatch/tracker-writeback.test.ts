import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTrackerSnapshotFromValues } from './tracker-refresh.ts';
import { trackerOpportunityId } from './src/lib/tracker-bridge.ts';
import { emptyProfile, APPLICATIONS_KEY, PROFILE_KEY } from './src/lib/storage.ts';
import { saveWorkspace, readWorkspace } from './workspace-file.ts';
import { mergeConfirmedReceiptWorkspace, WORKSPACE_SCHEMA, type SavedWorkspace } from './src/lib/workspace-bootstrap.ts';
import { reconcileSubmissionReceipts } from './src/lib/submission-reconciliation.ts';
import { enqueueSubmissionSync, retrySubmissionSync, readSubmissionSyncStatus, planSubmissionWrite, runSubmissionSyncOnce } from './tracker-writeback.ts';

const url = 'https://jobs.lever.co/synthetic/00000000-0000-0000-0000-000000000000';
const values = () => [['Company', 'Role', 'Status', 'Priority', 'Apply Link', 'Applied?', 'Date Applied', 'Notes', 'Submission Proof'], ['Synthetic', 'Role', 'Ready to Apply', 'Normal', url, false, '', 'preserve user notes', '']];
const snapshot = () => createTrackerSnapshotFromValues(values(), { spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications' }, 'synthetic', new Date('2026-01-01'));
const receipt = () => ({ opportunityId: trackerOpportunityId(snapshot().applications[0]), sessionId: 'synthetic-session', attemptId: 'synthetic-attempt',
  applicationOrigin: 'https://jobs.lever.co', applicationPath: '/synthetic/00000000-0000-0000-0000-000000000000/apply', observedAt: '2026-01-02T12:00:00Z', source: 'same_session_page_confirmation' as const, evidenceCode: 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT' as const });

test('hosted posting to questionnaire binding reaches the same unique tracker row', () => {
  const cells = values();
  cells[1][4] = 'https://synthetic.hiringplatform.com/processes/example';
  const current = createTrackerSnapshotFromValues(cells, { spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications' }, 'synthetic', new Date('2026-01-01'));
  const evidence = { ...receipt(), opportunityId: trackerOpportunityId(current.applications[0]),
    applicationOrigin: 'https://synthetic.hiringplatform.com', applicationPath: '/questionnaires/456/people/example', opportunityPath: '/processes/example' };
  assert.equal(planSubmissionWrite(current, evidence, cells).row.sheetRow, 2);
  assert.throws(() => planSubmissionWrite(current, { ...evidence, opportunityPath: '/processes/other' }, cells), /CONFLICT/);
  assert.throws(() => planSubmissionWrite(current, { ...evidence, opportunityPath: undefined }, cells), /CONFLICT/);
});

test('plan uses exact receipt, fresh headers and unique opportunity; row moves remap and unrelated cells stay untouched', () => {
  const r = receipt(), s = snapshot();
  const reordered = [values()[0], ['Other', 'Other', 'Saved', 'Normal', 'https://example.test/other', false, '', '', ''], values()[1]];
  const plan = planSubmissionWrite(s, r, reordered);
  assert.equal(plan.row.sheetRow, 3);
  assert.deepEqual(plan.data.map(item => item.range), ["'Applications'!C3", "'Applications'!F3", "'Applications'!G3", "'Applications'!I3"]);
  const expectedSerial = Math.round((Date.parse('2026-01-02T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  assert.deepEqual(plan.data.map(item => item.values[0][0]), ['Submitted', true, expectedSerial, 'Employer Confirmed']);
  assert.throws(() => planSubmissionWrite(s, { ...r, opportunityId: 'other' }, values()), /CONFLICT/);
  assert.throws(() => planSubmissionWrite(s, { ...r, applicationPath: '/synthetic/other/apply' }, values()), /CONFLICT/);
  assert.throws(() => planSubmissionWrite(s, r, [...values(), values()[1]]), /CONFLICT/);
  const progressed = values(); progressed[1][2] = 'Interviewing';
  assert.throws(() => planSubmissionWrite(s, r, progressed), /CONFLICT/);
  const evening = planSubmissionWrite(s, { ...r, observedAt: '2026-01-03T02:00:00Z' }, values(), 'America/New_York');
  assert.equal(evening.day, '2026-01-02');
});

test('canonical tracker glyphs, Research status and date-validated serial survive exact readback', () => {
  // Mirrors the canonical Google Sheet (Applied? is a text dropdown, not a boolean).
  const cells: (string | number | boolean)[][] = [
    ['Applied?', 'Priority', 'Status', 'Company', 'Role', 'Apply Link', 'Date Applied', 'Notes', 'Submission Proof'],
    ['☐', 'Medium', 'Research', 'Synthetic', 'Role', url, '', 'unchanged', ''],
  ];
  const target = { spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications' };
  const current = createTrackerSnapshotFromValues(cells, target, 'synthetic', new Date('2026-01-01'));
  const evidence = { ...receipt(), opportunityId: trackerOpportunityId(current.applications[0]) };
  const planned = planSubmissionWrite(current, evidence, cells, 'America/New_York');
  const serial = Math.round((Date.parse('2026-01-02T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  assert.deepEqual(planned.data.map(item => item.values[0][0]), ['Submitted', '☑', serial, 'Employer Confirmed']);
  const after = [
    cells[0], ['☑', 'Medium', 'Submitted', 'Synthetic', 'Role', url, serial, 'unchanged', 'Employer Confirmed'],
  ];
  const verified = planSubmissionWrite(current, evidence, after, 'America/New_York');
  assert.equal(verified.done, true);
  assert.deepEqual(verified.data, []);
  assert.equal(after[1][7], 'unchanged');
  // Already-checked Applied? + employer-confirmed In Process: preserve ownership (PR #156), do not rewrite.
  const progressed = [cells[0], ['☑', 'Medium', 'In Process', 'Synthetic', 'Role', url, serial, 'unchanged', 'Employer Confirmed']];
  assert.equal(planSubmissionWrite(current, evidence, progressed).done, true);
  assert.deepEqual(planSubmissionWrite(current, evidence, progressed).data, []);
  // Same In Process status without Applied? still cannot certify submission.
  const unchecked = [cells[0], ['☐', 'Medium', 'In Process', 'Synthetic', 'Role', url, serial, 'unchanged', 'Employer Confirmed']];
  assert.throws(() => planSubmissionWrite(current, evidence, unchecked), /CONFLICT/);
});

test('Submission Proof AD writes Employer Confirmed and never clobbers portal or community AE:AR cells', () => {
  const heading = Array.from({ length: 44 }, (_, i) => {
    if (i === 0) return 'Company';
    if (i === 1) return 'Role';
    if (i === 2) return 'Status';
    if (i === 3) return 'Priority';
    if (i === 4) return 'Apply Link';
    if (i === 5) return 'Applied?';
    if (i === 6) return 'Date Applied';
    if (i === 7) return 'Notes';
    if (i === 29) return 'Submission Proof';
    if (i === 30) return 'Portal Profile Status';
    if (i === 31) return 'Portal Profile Progress';
    if (i === 32) return 'Portal Required Fields';
    if (i === 33) return 'Portal Evidence';
    if (i === 34) return 'Portal Photo';
    if (i === 35) return 'Portal Notes';
    if (i >= 36) return [
      'Talent Community Status', 'Talent Community Confirmed On',
      'Talent Community Evidence', 'Talent Community Answer Evidence',
      'Internal Employer Profile Status', 'Internal Profile Completed On',
      'Internal Profile Evidence', 'Employer Profile Key',
    ][i - 36];
    return `Pad ${i}`;
  });
  const row = Array.from({ length: 44 }, (_, i) => {
    if (i === 0) return 'Synthetic';
    if (i === 1) return 'Role';
    if (i === 2) return 'Research';
    if (i === 3) return 'Normal';
    if (i === 4) return url;
    if (i === 5) return '☐';
    if (i === 6) return '';
    if (i === 7) return 'historic audit note';
    if (i === 29) return '';
    if (i >= 36) return `community-${i}`;
    if (i >= 30) return `portal-${i}`;
    return '';
  });
  const cells = [heading, row];
  const current = createTrackerSnapshotFromValues(cells, { spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications' }, 'synthetic', new Date('2026-01-01'));
  const evidence = { ...receipt(), opportunityId: trackerOpportunityId(current.applications[0]) };
  const planned = planSubmissionWrite(current, evidence, cells, 'America/New_York');
  assert.ok(planned.data.some(item => item.range === "'Applications'!AD2" && item.values[0][0] === 'Employer Confirmed'));
  assert.equal(planned.data.some(item => /!A[E-R]2$/.test(item.range)), false);
  for (let i = 30; i <= 35; i++) assert.equal(cells[1][i], `portal-${i}`);
  for (let i = 36; i <= 43; i++) assert.equal(cells[1][i], `community-${i}`);
  assert.equal(cells[1][7], 'historic audit note');
  assert.throws(() => planSubmissionWrite(current, evidence, [heading.slice(0, 29), row.slice(0, 29)]), /CONFLICT/);
});


test('workspace collision recovery accepts only a confirmed receipt delta and keeps unrelated browser edits', () => {
  const r = receipt();
  const app = { id: r.opportunityId, company: 'Synthetic', role: 'Role', url, status: 'preparing' as const,
    priority: 'normal' as const, notes: 'original', nextAction: 'review', updatedAt: '2026-01-01' };
  const base: SavedWorkspace = { schema: WORKSPACE_SCHEMA, values: { [PROFILE_KEY]: emptyProfile, [APPLICATIONS_KEY]: [app] } };
  const remote: SavedWorkspace = { schema: WORKSPACE_SCHEMA, values: { ...base.values, [APPLICATIONS_KEY]: reconcileSubmissionReceipts([app], [r]) } };
  const browser: SavedWorkspace = { schema: WORKSPACE_SCHEMA, values: { ...base.values,
    [PROFILE_KEY]: { ...emptyProfile, first_name: 'BrowserEdit' },
    [APPLICATIONS_KEY]: [{ ...app, notes: 'browser notes', updatedAt: '2026-01-01' }] } };
  const merged = mergeConfirmedReceiptWorkspace(base, remote, browser, [r]);
  assert.equal((merged?.values[PROFILE_KEY] as typeof emptyProfile | undefined)?.first_name, 'BrowserEdit');
  const applications = merged?.values[APPLICATIONS_KEY] as typeof app[];
  assert.equal(applications[0].status, 'applied');
  assert.equal(applications[0].notes, 'browser notes');
  const unrelated = { ...remote, values: { ...remote.values,
    [PROFILE_KEY]: { ...emptyProfile, last_name: 'OtherWriter' } } };
  assert.equal(mergeConfirmedReceiptWorkspace(base, unrelated, browser, [r]), null);
  assert.equal(mergeConfirmedReceiptWorkspace(base, remote, browser, []), null);
  assert.equal(mergeConfirmedReceiptWorkspace(null, remote, browser, [r]), null);
});

test('receipt survives restart and missing auth; local workspace reconciles without a browser or agent', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-auth-'));
  const r = receipt();
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await saveWorkspace({ schema: 'escapehatch-local-workspace/v1', values: { [PROFILE_KEY]: emptyProfile, [APPLICATIONS_KEY]: [{ id: r.opportunityId, company: 'Synthetic', role: 'Role', url, status: 'preparing', priority: 'normal', notes: 'keep', nextAction: 'review', updatedAt: '2026-01-01' }] } }, null, path.join(root, 'workspace.v1.json'));
    const options = { root, env: { LOCALAPPDATA: root }, fetch: (() => { throw new Error('Must not send without auth'); }) as typeof fetch };
    await enqueueSubmissionSync(r, options);
    await enqueueSubmissionSync(r, options);
    const status = await retrySubmissionSync(options);
    assert.equal(status.authRequired, 1);
    const workspace = await readWorkspace(path.join(root, 'workspace.v1.json'));
    assert.equal(workspace!.workspace.values[APPLICATIONS_KEY]![0].status, 'preparing'); // provider acceptance not yet verified
    assert.equal(workspace!.workspace.values[APPLICATIONS_KEY]![0].notes, 'keep');
    assert.equal((await readSubmissionSyncStatus({ root })).authRequired, 1);
    const changed = { ...snapshot(), spreadsheetId: 'other_spreadsheet_id' };
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(changed));
    assert.equal((await retrySubmissionSync(options)).conflicts, 1);
    await assert.rejects(enqueueSubmissionSync({ ...r, evidenceCode: 'SUBMIT_CLICKED' }, options));
    await assert.rejects(enqueueSubmissionSync({ ...r, applicationPath: '/other' }, options), /RECEIPT_CONFLICT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('date write readback is verified and conflicting partial provider writes never become synced', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-date-'));
  const current = values();
  const options = { root, env: { LOCALAPPDATA: root, TOKEN_CORRIDOR_GOOGLE_TOKEN: 'synthetic-only' }, timeZone: 'America/New_York', fetch: (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { current[1][2] = 'Submitted'; current[1][5] = true; current[1][6] = 'wrong-date'; current[1][8] = 'Employer Confirmed'; return new Response('{}'); }
    return new Response(JSON.stringify({ range: 'Applications!A1:I2', majorDimension: 'ROWS', values: current }));
  }) as typeof fetch };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await enqueueSubmissionSync(receipt(), options);
    // A provider response that confirms status but writes an impossible date
    // is a hard source conflict, not an invitation to overwrite the user's row.
    assert.equal((await retrySubmissionSync(options)).conflicts, 1);
    const after = await retrySubmissionSync(options);
    assert.equal(after.conflicts, 1); assert.equal(after.synced, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('bounded retries rotate past blocked entries rather than starving later receipts', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-fairness-'));
  const options = { root, env: { LOCALAPPDATA: root } };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    for (let i = 0; i < 11; i++) await enqueueSubmissionSync({ ...receipt(), attemptId: 'attempt-' + i }, options);
    await retrySubmissionSync(options);
    assert.equal((await readSubmissionSyncStatus(options)).pending, 1);
    await retrySubmissionSync(options);
    assert.equal((await readSubmissionSyncStatus(options)).pending, 0);
    assert.equal((await readSubmissionSyncStatus(options)).authRequired, 11);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('provider sync verifies readback, preserves notes and retries an ambiguous network outcome idempotently', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-provider-'));
  let current = values(), writes = 0, loseResponse = true;
  const options = { root, env: { LOCALAPPDATA: root, TOKEN_CORRIDOR_GOOGLE_TOKEN: 'synthetic-only' }, fetch: (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      writes++;
      const payload = JSON.parse(String(init.body));
      for (const item of payload.data) {
        const match = /!([A-Z]+)(\d+)$/.exec(item.range)!;
        let index = 0;
        for (const ch of match[1]) index = index * 26 + (ch.charCodeAt(0) - 64);
        current[Number(match[2]) - 1][index - 1] = item.values[0][0];
      }
      if (loseResponse) { loseResponse = false; throw new Error('Lost provider response'); }
      return new Response('{}');
    }
    return new Response(JSON.stringify({ range: 'Applications!A1:I2', majorDimension: 'ROWS', values: current }));
  }) as typeof fetch };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await enqueueSubmissionSync(receipt(), options);
    assert.equal((await retrySubmissionSync(options)).retryRequired, 1);
    assert.equal((await retrySubmissionSync(options)).synced, 1);
    assert.equal(writes, 1);
    assert.equal(current[1][7], 'preserve user notes');
    await enqueueSubmissionSync(receipt(), options);
    await retrySubmissionSync(options);
    assert.equal(writes, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('outbox sync refreshes an expired Google token once and completes verified readback', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-refresh-'));
  let current = values(), writes = 0, refreshes = 0;
  const env = { LOCALAPPDATA: root };
  const options = { root, env, timeZone: 'America/New_York', now: () => new Date('2026-01-02T12:00:00Z'), fetch: (async (url: string, init?: RequestInit) => {
    if (new URL(url).origin === 'https://oauth2.googleapis.com') {
      refreshes++;
      return new Response(JSON.stringify({ access_token: 'synthetic-fresh-token' }));
    }
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer synthetic-fresh-token');
    if (init?.method === 'POST') {
      writes++;
      const payload = JSON.parse(String(init.body));
      for (const item of payload.data) {
        const match = /!([A-Z]+)(\d+)$/.exec(item.range)!;
        let index = 0;
        for (const ch of match[1]) index = index * 26 + (ch.charCodeAt(0) - 64);
        current[Number(match[2]) - 1][index - 1] = item.values[0][0];
      }
      return new Response('{}');
    }
    return new Response(JSON.stringify({ range: 'Applications!A1:I2', majorDimension: 'ROWS', values: current }));
  }) as typeof fetch };
  try {
    const folder = path.join(root, 'TokenCorridor', 'connectors');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'google.json'), JSON.stringify({
      client_id: 'synthetic-client', client_secret: 'synthetic-client-secret', refresh_token: 'synthetic-refresh',
      token_uri: 'https://oauth2.googleapis.com/token',
    }));
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await enqueueSubmissionSync(receipt(), options);
    assert.equal((await retrySubmissionSync(options)).synced, 1);
    assert.equal(refreshes, 1);
    assert.equal(writes, 1);
    assert.equal(current[1][2], 'Submitted');
    assert.equal(current[1][8], 'Employer Confirmed');
    const saved = JSON.parse(await fs.readFile(path.join(folder, 'google.json'), 'utf8'));
    assert.equal(saved.token, 'synthetic-fresh-token');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('post-submission action ownership cannot be rewound by a late confirmed receipt', () => {
  for (const status of [
    'Submitted — Applicant Action Required', 'Pending — Employer',
    'Action Required — Applicant', 'In Process', 'Interviewing', 'Offer',
  ]) {
    const cells = values();
    cells[1][2] = status;
    cells[1][5] = '☑';
    cells[1][6] = '01/02/2026';
    cells[1][8] = 'Employer Confirmed';
    const current = createTrackerSnapshotFromValues(cells, {
      spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications',
    }, 'synthetic', new Date('2026-01-01'));
    const confirmed = { ...receipt(), opportunityId: trackerOpportunityId(current.applications[0]) };
    const planned = planSubmissionWrite(current, confirmed, cells, 'America/New_York');
    assert.equal(planned.done, true, status);
    assert.equal(planned.data.length, 0, status);
    assert.equal(planned.row.status, status);
  }

  // Pending by itself cannot certify submission without the separate Applied flag.
  const unproven = values();
  unproven[1][2] = 'Pending — Employer';
  unproven[1][8] = 'Employer Confirmed';
  const snapshot = createTrackerSnapshotFromValues(unproven, {
    spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications',
  }, 'synthetic', new Date('2026-01-01'));
  const confirmation = { ...receipt(), opportunityId: trackerOpportunityId(snapshot.applications[0]) };
  assert.throws(() => planSubmissionWrite(snapshot, confirmation, unproven), /CONFLICT/);
});

test('sync status and queue evidence never borrow receipts from another opportunity', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-job-scoped-'));
  const options = { root, env: { LOCALAPPDATA: root } };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    const own = receipt();
    await enqueueSubmissionSync(own, options);
    await enqueueSubmissionSync({ ...own, opportunityId: 'other-employer-and-role',
      attemptId: 'unrelated-attempt', applicationPath: '/other-job/application' }, options);
    const ownState = await readSubmissionSyncStatus({ ...options, opportunityId: own.opportunityId });
    const unrelatedState = await readSubmissionSyncStatus({ ...options, opportunityId: 'other-employer-and-role' });
    const missing = await readSubmissionSyncStatus({ ...options, opportunityId: 'third-role-without-receipt' });
    assert.equal(ownState.state, 'PENDING');
    assert.equal(ownState.pending, 1);
    assert.equal(ownState.opportunityId, own.opportunityId);
    assert.equal(unrelatedState.opportunityId, 'other-employer-and-role');
    assert.equal(unrelatedState.pending, 1);
    assert.equal(missing.state, 'NO_RECEIPT');
    assert.equal(missing.synced, 0);
    assert.equal(missing.pending, 0);
    assert.equal((await readSubmissionSyncStatus(options)).pending, 2);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a saved workspace opportunity with a legacy id binds the unique matching tracker row by apply URL', async () => {
  const s = snapshot();
  const readyToReview = values();
  readyToReview[1][2] = 'Ready to Review';
  const readySnapshot = createTrackerSnapshotFromValues(readyToReview, { spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications' }, 'synthetic', new Date('2026-01-01'));
  const readyReceipt = { ...receipt(), opportunityId: trackerOpportunityId(readySnapshot.applications[0]) };
  assert.equal(planSubmissionWrite(readySnapshot, readyReceipt, readyToReview).row.sheetRow, 2);
  const legacy = { ...receipt(), opportunityId: 'tracker-synthetic-legacy-r2' };
  assert.throws(() => planSubmissionWrite(s, legacy, values()), /CONFLICT/);
  assert.equal(planSubmissionWrite(s, legacy, values(), undefined, { allowUniqueUrlMatch: true }).row.sheetRow, 2);
  assert.throws(() => planSubmissionWrite(s, legacy, [...values(), values()[1]], undefined, { allowUniqueUrlMatch: true }), /CONFLICT/);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-legacy-id-'));
  const current = values();
  const options = { root, env: { LOCALAPPDATA: root, TOKEN_CORRIDOR_GOOGLE_TOKEN: 'synthetic-only' }, timeZone: 'America/New_York', fetch: (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const payload = JSON.parse(String(init.body));
      for (const item of payload.data) {
        const match = /!([A-Z]+)(\d+)$/.exec(item.range)!;
        let index = 0;
        for (const ch of match[1]) index = index * 26 + (ch.charCodeAt(0) - 64);
        current[Number(match[2]) - 1][index - 1] = item.values[0][0];
      }
      return new Response('{}');
    }
    return new Response(JSON.stringify({ range: 'Applications!A1:I2', majorDimension: 'ROWS', values: current }));
  }) as typeof fetch };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(s));
    await enqueueSubmissionSync(legacy, options);
    assert.equal((await retrySubmissionSync(options)).conflicts, 1);
    await saveWorkspace({ schema: 'escapehatch-local-workspace/v1', values: { [PROFILE_KEY]: emptyProfile, [APPLICATIONS_KEY]: [{
      id: legacy.opportunityId, company: 'Synthetic', role: 'Role', url,
      status: 'preparing', priority: 'normal', notes: 'keep', nextAction: 'review', updatedAt: '2026-01-01',
    }] } }, null, path.join(root, 'workspace.v1.json'));
    const status = await retrySubmissionSync(options);
    assert.equal(status.synced, 1);
    assert.equal(status.conflicts, 0);
    assert.equal(current[1][2], 'Submitted');
    assert.equal(current[1][5], true);
    assert.equal(current[1][8], 'Employer Confirmed');
    const workspace = await readWorkspace(path.join(root, 'workspace.v1.json'));
    assert.equal(workspace!.workspace.values[APPLICATIONS_KEY]![0].status, 'applied');
    assert.equal(workspace!.workspace.values[APPLICATIONS_KEY]![0].notes, 'keep');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('headless replay recovers durable browser receipts without operator prompting or a browser', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-outbox-worker-'));
  const options = { root, env: { LOCALAPPDATA: root } };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await fs.writeFile(path.join(root, 'managed-submission-receipts.json'), JSON.stringify([receipt()]));
    const first = await runSubmissionSyncOnce(options);
    assert.equal(first.authRequired, 1);
    assert.equal(first.synced, 0);
    const again = await runSubmissionSyncOnce(options);
    assert.equal(again.authRequired, 1);
    assert.equal((await readSubmissionSyncStatus({ ...options, opportunityId: receipt().opportunityId })).authRequired, 1);
    const outbox = JSON.parse(await fs.readFile(path.join(root, 'submission-tracker-outbox.v1.json'), 'utf8'));
    assert.equal(outbox.entries.length, 1);
    assert.equal(outbox.entries[0].receipt.attemptId, receipt().attemptId);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('operator dispute and unchecked previously-submitted row veto stale receipts', () => {
  const previouslyClaimed = values();
  previouslyClaimed[1][2] = 'Submitted';
  previouslyClaimed[1][5] = false;
  previouslyClaimed[1][6] = '01/02/2026';
  previouslyClaimed[1][8] = 'Employer Confirmed';
  assert.throws(() => planSubmissionWrite(snapshot(), receipt(), previouslyClaimed), /CONFLICT/);

  const contradictoryProof = values();
  contradictoryProof[1][2] = 'Verify Submission';
  contradictoryProof[1][5] = false;
  contradictoryProof[1][8] = 'Employer Confirmed';
  assert.throws(() => planSubmissionWrite(snapshot(), receipt(), contradictoryProof), /CONFLICT/);

  const disputed = values();
  disputed[1][2] = 'Verify Submission';
  disputed[1][5] = false;
  disputed[1][8] = 'Disputed';
  assert.throws(() => planSubmissionWrite(snapshot(), receipt(), disputed), /CONFLICT/);

  const explicitlyNotSubmitted = values();
  explicitlyNotSubmitted[1][8] = 'Not Submitted';
  assert.throws(() => planSubmissionWrite(snapshot(), receipt(), explicitlyNotSubmitted), /CONFLICT/);
});

test('scheduled replay cannot overwrite a disputed sheet or promote the local workspace', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-sync-operator-dispute-'));
  const current = values(), trusted = receipt();
  current[1][2] = 'Verify Submission';
  current[1][5] = false;
  current[1][8] = 'Disputed';
  let writes = 0;
  const options = { root, env: { LOCALAPPDATA: root, TOKEN_CORRIDOR_GOOGLE_TOKEN: 'synthetic-only' },
    fetch: (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { writes++; throw new Error('Forbidden disputed write'); }
      return new Response(JSON.stringify({ range: 'Applications!A1:I2', majorDimension: 'ROWS', values: current }));
    }) as typeof fetch };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await saveWorkspace({ schema: 'escapehatch-local-workspace/v1', values: {
      [PROFILE_KEY]: emptyProfile, [APPLICATIONS_KEY]: [{
        id: trusted.opportunityId, company: 'Synthetic', role: 'Role', url,
        status: 'preparing', priority: 'normal', notes: 'keep', nextAction: 'review', updatedAt: '2026-01-01',
      }],
    } }, null, path.join(root, 'workspace.v1.json'));
    await enqueueSubmissionSync(trusted, options);
    const first = await retrySubmissionSync(options);
    assert.equal(first.conflicts, 1);
    assert.equal(first.synced, 0);
    assert.equal(writes, 0);
    const workspace = await readWorkspace(path.join(root, 'workspace.v1.json'));
    assert.equal(workspace!.workspace.values[APPLICATIONS_KEY]![0].status, 'preparing');
    assert.equal(workspace!.workspace.values[APPLICATIONS_KEY]![0].notes, 'keep');
    await runSubmissionSyncOnce(options);
    assert.equal(writes, 0);
    assert.equal(current[1][2], 'Verify Submission');
    assert.equal(current[1][5], false);
    assert.equal(current[1][8], 'Disputed');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('headless schedule projects a trusted receipt into the correct Google row and verifies readback once', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-sync-end-to-end-'));
  const current = values();
  const trusted = receipt();
  let writes = 0;
  const options = { root, env: { LOCALAPPDATA: root, TOKEN_CORRIDOR_GOOGLE_TOKEN: 'synthetic-only' },
    timeZone: 'America/New_York', fetch: (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        writes++;
        const payload = JSON.parse(String(init.body));
        for (const item of payload.data) {
          const match = /!([A-Z]+)(\d+)$/.exec(item.range)!;
          let index = 0;
          for (const ch of match[1]) index = index * 26 + (ch.charCodeAt(0) - 64);
          current[Number(match[2]) - 1][index - 1] = item.values[0][0];
        }
        return new Response('{}');
      }
      return new Response(JSON.stringify({ range: 'Applications!A1:I2', majorDimension: 'ROWS', values: current }));
    }) as typeof fetch };
  try {
    await fs.writeFile(path.join(root, 'tracker-snapshot.v1.json'), JSON.stringify(snapshot()));
    await fs.writeFile(path.join(root, 'managed-submission-receipts.json'), JSON.stringify([trusted]));
    assert.equal((await readSubmissionSyncStatus({ ...options, opportunityId: trusted.opportunityId })).state, 'NO_RECEIPT');
    assert.equal((await runSubmissionSyncOnce(options)).synced, 1);
    assert.equal(current[1][2], 'Submitted');
    assert.equal(current[1][5], true);
    assert.equal(current[1][7], 'preserve user notes');
    assert.equal(current[1][8], 'Employer Confirmed');
    const matching = await readSubmissionSyncStatus({ ...options, opportunityId: trusted.opportunityId });
    assert.equal(matching.state, 'SYNCED');
    assert.equal(matching.opportunityId, trusted.opportunityId);
    assert.equal((await readSubmissionSyncStatus({ ...options, opportunityId: 'different-employer' })).state, 'NO_RECEIPT');
    assert.equal(writes, 1);
    assert.equal((await runSubmissionSyncOnce(options)).synced, 1);
    assert.equal(writes, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
