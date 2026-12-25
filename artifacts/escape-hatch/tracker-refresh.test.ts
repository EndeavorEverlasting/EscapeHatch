import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import { createTrackerSnapshotFromValues, refreshTrackerSnapshot, readRememberedSources, readTrackerRefreshAvailability } from './tracker-refresh.ts';
import { readTrackerStatus, trackerRefreshRequestAllowed } from './tracker-control.ts';
import { parseApplicationsStorage } from './src/lib/storage.ts';
import { isSubmittedLocked, mergeTrackerIntoApplications, selectNextActionableOpportunity } from './src/lib/tracker-bridge.ts';

const target = { spreadsheetId: 'synthetic_sheet_123', sheetName: "Applications' history" };
const heading = ['Applied?', 'Priority', 'Status', 'Company', 'Role', 'Apply Link', 'Notes', 'Next Action', 'Follow-Up Due'];
const values = [heading, [false, 'High', 'Ready to Apply', 'Synthetic Employer', 'Synthetic Role', 'https://example.test/apply', 'Synthetic note', 'Review', '2026-10-25']];
const date = new Date('2026-10-24T12:00:00Z');
function payload(rows: unknown = values) { return { range: "'Applications'' history'!A1:Z2", majorDimension: 'ROWS', values: rows }; }
const fake = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
async function fixture(run: (file: string, env: NodeJS.ProcessEnv, original: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-tracker-refresh-'));
  const file = path.join(root, 'snapshot.json');
  const original = JSON.stringify(createTrackerSnapshotFromValues(values, target, 'synthetic baseline', new Date('2026-10-18')));
  await fs.writeFile(file, original);
  try { await run(file, { LOCALAPPDATA: root, TOKEN_CORRIDOR_GOOGLE_TOKEN: 'synthetic-secret' }, original); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('valid bounded response projects every row and derives metrics', () => {
  const snapshot = createTrackerSnapshotFromValues(values, target, 'synthetic credential', date);
  assert.equal(snapshot.applications.length, 1);
  assert.equal(snapshot.applications[0].sheetRow, 2);
  assert.equal(snapshot.applications[0].followUp, '2026-10-25');
  assert.equal(snapshot.metrics.readyToApply, 1);
  assert.equal(snapshot.capturedAtUtc, date.toISOString());
  assert.match(snapshot.contentDigest, /^[a-f0-9]{64}$/);
});

test('a complete current tracker response preserves an unrelated blank-priority row', async () => fixture(async (file, env) => {
  const historical = [false, '', 'Research', 'Unprioritized Employer', 'Analyst', 'https://example.test/historical'];
  const response = { ...payload([...values, historical]), range: "'Applications'' history'!A1:AT1500" };
  const result = await refreshTrackerSnapshot(file, { env, fetch: fake(response), now: () => date });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.snapshot.applications[1].priority, '');
  assert.equal(result.snapshot.applications[1].company, 'Unprioritized Employer');
  assert.equal(mergeTrackerIntoApplications([], result.snapshot).find(item => item.company === 'Unprioritized Employer')?.priority, 'normal');
}));

test('custom sheet checkbox glyphs remain explicit progress, never submission proof', () => {
  for (const [glyph, expected] of [['☑', true], ['☒', true], ['☐', false]] as const) {
    const rows = [heading, [glyph, 'High', 'Ready to Apply', 'Synthetic Employer', 'Synthetic Role', 'https://example.test/apply']];
    const snapshot = createTrackerSnapshotFromValues(rows, target, 'synthetic', date);
    assert.equal(snapshot.applications[0].appliedCheckbox, expected);
    assert.equal(snapshot.metrics.submittedStatus, 0);
  }
});

test('recruiter-led intake survives refresh and stays separate from a submission receipt', async () => fixture(async (file, env) => {
  const padded = (cells: string[]) => [...cells, ...Array<string>(46 - cells.length).fill('')];
  const rows = [
    [...padded([...heading, 'Submission Proof', 'Date Applied']), 'Opportunity Source', 'Applied Basis'],
    [...padded(['☑', 'High', 'Ready to Apply', 'Synthetic Clinic', 'Coordinator', 'https://example.test/job',
      '', '', '', 'Unverified', '11/20/2026']), 'Inbound Recruiter Outreach', 'Recruiter-Led Process'],
    [...padded(['☐', '', 'Research', 'Synthetic Hospital', 'Analyst', '']), 'Inbound Recruiter Outreach'],
  ];
  const provider = { ...payload(rows), range: "'Applications'' history'!A1:AV1500" };
  const result = await refreshTrackerSnapshot(file, { env, fetch: fake(provider), now: () => date });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const [advanced, outreach] = result.snapshot.applications;
  assert.equal(advanced.opportunitySource, 'Inbound Recruiter Outreach');
  assert.equal(advanced.appliedBasis, 'Recruiter-Led Process');
  assert.equal(advanced.dateApplied, '11/20/2026');
  assert.equal(advanced.submissionProof, 'Unverified');
  assert.equal(isSubmittedLocked(advanced), true);
  assert.equal(isSubmittedLocked(outreach), false);
  assert.equal(result.snapshot.metrics.appliedOrSubmittedCheckbox, 1);
  assert.equal(result.snapshot.metrics.submittedStatus, 0);
  assert.equal(selectNextActionableOpportunity(result.snapshot), null);
  const projected = mergeTrackerIntoApplications([], result.snapshot).find(item => item.company === advanced.company);
  assert.equal(projected?.status, 'applied');
  assert.equal(projected?.nextAction, 'Continue through the recruiter');
  assert.equal(projected?.submissionEvidence, undefined);
  assert.match(projected?.notes ?? '', /Tracker submission proof: Unverified/);

  const saved = await fs.readFile(file, 'utf8');
  let calls = 0;
  const legacyFailure = (async () => { calls++; return new Response(null, { status: 400 }); }) as typeof fetch;
  const rejected = await refreshTrackerSnapshot(file, { env, fetch: legacyFailure });
  assert.equal(rejected.ok, false);
  assert.equal(calls, 1);
  assert.equal(await fs.readFile(file, 'utf8'), saved);
}));

test('tracker refresh falls back to AT on a legacy grid', async () => fixture(async (file, env) => {
  const ranges: string[] = [];
  const fetcher = (async (input) => {
    const range = decodeURIComponent(new URL(String(input)).pathname).split('!').at(-1)!;
    ranges.push(range);
    return range === 'A1:AV1500'
      ? new Response(null, { status: 400 })
      : new Response(JSON.stringify({ ...payload(), range: "'Applications'' history'!A1:AT1500" }));
  }) as typeof fetch;
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher });
  assert.equal(result.ok, true);
  assert.deepEqual(ranges, ['A1:AV1500', 'A1:AT1500']);
}));

test('historical correspondence rows survive as plain text without browser launch authority', () => {
  const rows = [heading, [true, 'High', 'Submitted', 'Synthetic Employer', 'Synthetic Role', 'mailto:synthetic@example.test']];
  const snapshot = createTrackerSnapshotFromValues(rows, target, 'synthetic', date);
  assert.equal(snapshot.applications.length, 1);
  assert.equal(snapshot.applications[0].applyUrl, '');
  assert.match(snapshot.applications[0].notes!, /Manual correspondence link/);
  assert.equal(snapshot.applications[0].emailApplication, undefined);
});

test('explicit email applications retain a separate, source-bound materials route across a private reload', () => {
  const postingUrl = 'https://jobs.example.test/vacancies?id=700';
  const rows = [[...heading, 'Source Link'],
    [false, 'High', 'Ready to Apply', 'Synthetic Agency', 'Analyst',
      'mailto:careers%40example.test?subject=Vacancy%20700%20%E2%80%94%20C++%20%26%20C%2B%2B=Analyst', '', '', '', postingUrl],
    values[1]];
  const snapshot = createTrackerSnapshotFromValues(rows, target, 'synthetic', date);
  const initial = mergeTrackerIntoApplications([], snapshot);
  const applications = parseApplicationsStorage(JSON.parse(JSON.stringify(initial)));
  const email = applications?.find(item => item.company === 'Synthetic Agency');
  assert.equal(email?.url, '');
  assert.deepEqual(email?.emailApplication, {
    postingUrl, recipient: 'careers@example.test', subject: 'Vacancy 700 — C++ & C++=Analyst',
  });
  assert.match(email?.nextAction || '', /review.*email application/i);
  assert.equal(selectNextActionableOpportunity(snapshot)?.company, 'Synthetic Employer');

  const changed = rows.map(row => [...row]);
  changed[1][heading.length] = 'https://jobs.example.test/vacancies?id=701';
  const later = createTrackerSnapshotFromValues(changed, target, 'synthetic', date);
  const reconciled = mergeTrackerIntoApplications(initial, later).find(item => item.id === email?.id);
  assert.equal(reconciled?.reconciliationConflict, 'opportunity_url_changed');
  assert.equal(reconciled?.emailApplication?.postingUrl, postingUrl);
});

test('unsupported mail parameters and unsafe source URLs remain plain legacy notes', () => {
  const source = 'https://jobs.example.test/vacancy/700';
  const cases = [
    ['mailto:careers@example.test?subject=One&subject=Two', source],
    ['mailto:careers@example.test?cc=someone@example.test', source],
    ['mailto:careers@example.test?subject=One%0D%0ABcc%3AInjected', source],
    ['mailto:careers@example.test?subject=Unfinished%', source],
    ['mailto:careers@example.test%2Cother@example.test', source],
    ['mailto:careers@example.test', 'https://u:p@jobs.example.test/vacancy/700'],
    ['mailto:careers@example.test', 'http://jobs.example.test/vacancy/700'],
  ];
  for (const [link, posting] of cases) {
    const rows = [[...heading, 'Source Link'],
      [false, 'High', 'Ready to Apply', 'Synthetic Agency', 'Analyst', link, '', '', '', posting]];
    const snapshot = createTrackerSnapshotFromValues(rows, target, 'synthetic', date);
    assert.equal(snapshot.applications[0].applyUrl, '');
    assert.equal(snapshot.applications[0].emailApplication, undefined);
    assert.match(snapshot.applications[0].notes || '', /Manual correspondence link/);
    assert.equal(selectNextActionableOpportunity(snapshot), null);
  }
});

test('missing, duplicate, aliased duplicate, invalid and truncated rows fail closed', () => {
  const cases: unknown[] = [[], [heading.slice(1)], [[...heading, 'Company']], [[...heading, 'Follow-Up']],
    [heading, [false, 'High', 'Ready', '', 'Role', 'https://example.test']],
    [heading, ['maybe', 'High', 'Ready', 'Employer', 'Role', 'https://example.test']],
    [heading, [false, 'High', 'Ready', 'Employer', 'Role', 'javascript:alert(1)']],
    [heading, { invalid: true }], Array.from({ length: 1500 }, () => heading)];
  for (const rows of cases) assert.throws(() => createTrackerSnapshotFromValues(rows, target, 'synthetic', date));
});

test('real request is fixed to existing binding and only a validated response updates timestamp', async () => fixture(async (file, env) => {
  const fetcher = (async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, 'sheets.googleapis.com');
    assert.equal(url.searchParams.get('valueRenderOption'), 'FORMATTED_VALUE');
    assert.equal(decodeURIComponent(url.pathname), `/v4/spreadsheets/${target.spreadsheetId}/values/'Applications'' history'!A1:AV1500`);
    assert.equal(init?.redirect, 'error');
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer synthetic-secret');
    assert.ok(init?.signal);
    return new Response(JSON.stringify(payload()));
  }) as typeof fetch;
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher, now: () => date });
  assert.equal(result.ok, true);
  assert.equal(result.refreshed, true);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).capturedAtUtc, date.toISOString());
  assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
}));

test('missing credentials never invokes provider and preserves snapshot bytes', async () => fixture(async (file, env, original) => {
  delete env.TOKEN_CORRIDOR_GOOGLE_TOKEN;
  const result = await refreshTrackerSnapshot(file, { env, fetch: (() => { throw new Error('MUST_NOT_CALL'); }) as typeof fetch });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'AUTH_REQUIRED' });
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));

test('all supported existing credential keys are consumed without returning tokens', async () => fixture(async (file, env) => {
  delete env.TOKEN_CORRIDOR_GOOGLE_TOKEN;
  const folder = path.join(env.LOCALAPPDATA!, 'TokenCorridor', 'connectors');
  await fs.mkdir(folder, { recursive: true });
  for (const key of ['token', 'access_token', 'accessToken']) {
    await fs.writeFile(path.join(folder, 'google.json'), JSON.stringify({ [key]: 'synthetic-secret' }));
    const result = await refreshTrackerSnapshot(file, { env, fetch: fake(payload()) });
    assert.equal(result.ok, true);
    assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
  }
}));

test('unauthorized, forbidden, unavailable, malformed, partial and oversized responses preserve prior snapshot', async () => fixture(async (file, env, original) => {
  const fetchers = [fake({ private: 'must not leak' }, 401), fake({}, 403), fake({}, 500), fake({}),
    fake({ ...payload(), majorDimension: 'COLUMNS' }), fake({ ...payload(), range: 'Other!A1:Z2' }),
    fake({ ...payload(), range: "'Applications'' history'!A1:Z2000" }), fake(payload([heading, [true]])),
    (async () => new Response('{broken')) as typeof fetch,
    (async () => new Response('x', { headers: { 'content-length': String(2 * 1024 * 1024 + 1) } })) as typeof fetch,
    (async () => new Response('x'.repeat(2 * 1024 * 1024 + 1))) as typeof fetch,
    (async () => { throw new Error('private url or token must not leak'); }) as typeof fetch];
  for (const fetcher of fetchers) {
    const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher });
    assert.equal(result.ok, false);
    assert.equal(result.refreshed, false);
    assert.equal(JSON.stringify(result).includes('private'), false);
    assert.equal(await fs.readFile(file, 'utf8'), original);
  }
}));

test('source changed while provider request ran is not overwritten', async () => fixture(async (file, env) => {
  const changed = JSON.stringify({ preserved: 'synthetic newer local state' });
  const fetcher = (async () => { await fs.writeFile(file, changed); return new Response(JSON.stringify(payload())); }) as typeof fetch;
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'SOURCE_CHANGED_RETRY' });
  assert.equal(await fs.readFile(file, 'utf8'), changed);
}));

test('invalid existing binding prevents any provider call', async () => fixture(async (file, env) => {
  await fs.writeFile(file, JSON.stringify({ schema: 'wrong' }));
  const result = await refreshTrackerSnapshot(file, { env, fetch: (() => { throw new Error('MUST_NOT_CALL'); }) as typeof fetch });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.error, 'TRACKER_BINDING_REQUIRED');
}));

test('read-only status never claims a refresh', async () => fixture(async (file, env) => {
  const status = await readTrackerStatus({ ...env, ESCAPEHATCH_TRACKER_SNAPSHOT: file });
  assert.equal(status.refreshed, false);
}));

test('refresh action rejects cross-origin, missing header, wrong content type and oversized bodies', () => {
  const origin = 'http://127.0.0.1:21031';
  const request = { method: 'POST', headers: { origin, 'x-escapehatch-tracker': '1', 'content-type': 'application/json' } } as unknown as IncomingMessage;
  assert.equal(trackerRefreshRequestAllowed(request, origin), true);
  for (const override of [{ origin: 'https://external.test' }, { origin: undefined }, { 'x-escapehatch-tracker': undefined }, { 'content-type': 'text/plain' }, { 'content-length': '2048' }]) {
    assert.equal(trackerRefreshRequestAllowed({ ...request, headers: { ...request.headers, ...override } } as IncomingMessage, origin), false);
  }
});

test('remembered sources list verified domains and selected local metadata without reading target', async () => fixture(async (file) => {
  const sources = [{ kind: 'drive_folder', label: 'Career', locator: 'https://drive.google.com/drive/folders/synthetic_folder' },
    { kind: 'google_doc', label: 'Master', locator: 'https://docs.google.com/document/d/synthetic_doc/edit' },
    { kind: 'local_file', label: 'Local master', locator: 'C:\\nonexistent\\synthetic-master.json' }];
  await fs.writeFile(file, JSON.stringify({ schema: 'escapehatch-career-sources/v1', sources }));
  assert.deepEqual(await readRememberedSources(file), { ok: true, sources });
  for (const locator of ['https://external.test/drive/folders/id', 'file:///etc/passwd', 'https://drive.google.com.evil.test/drive/folders/id']) {
    await fs.writeFile(file, JSON.stringify({ schema: 'escapehatch-career-sources/v1', sources: [{ ...sources[0], locator }] }));
    assert.equal((await readRememberedSources(file)).ok, false);
  }
}));


test('provider wait is aborted at the ten-second bound and cannot advance timestamp', async () => fixture(async (file, env, original) => {
  const started = Date.now();
  const fetcher = ((_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('private abort details')), { once: true });
  })) as typeof fetch;
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'TIMEOUT' });
  assert.ok(Date.now() - started >= 9_900 && Date.now() - started < 12_000);
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));


test('expired Sheets token refreshes from the local OAuth credential and retries once', async () => fixture(async (file, env, original) => {
  delete env.TOKEN_CORRIDOR_GOOGLE_TOKEN;
  const folder = path.join(env.LOCALAPPDATA!, 'TokenCorridor', 'connectors');
  await fs.mkdir(folder, { recursive: true });
  const credentialFile = path.join(folder, 'google.json');
  await fs.writeFile(credentialFile, JSON.stringify({
    client_id: 'synthetic-client', client_secret: 'synthetic-client-secret',
    refresh_token: 'synthetic-refresh', token: 'expired-token',
    token_uri: 'https://oauth2.googleapis.com/token', verificationTimeUtc: '2026-01-01T00:00:00.000Z',
  }));
  let tokenCalls = 0, sheetsCalls = 0;
  const fetcher = (async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'https://oauth2.googleapis.com') {
      tokenCalls++;
      assert.equal(url.pathname, '/token');
      assert.equal(init?.method, 'POST');
      const body = String(init?.body || '');
      assert.match(body, /grant_type=refresh_token/);
      assert.match(body, /client_secret=synthetic-client-secret/);
      return new Response(JSON.stringify({ access_token: 'synthetic-new-token', expires_in: 3600 }));
    }
    assert.equal(url.hostname, 'sheets.googleapis.com');
    sheetsCalls++;
    assert.equal((init?.headers as Record<string, string>).authorization,
      sheetsCalls === 1 ? 'Bearer expired-token' : 'Bearer synthetic-new-token');
    if (sheetsCalls === 1) return new Response(JSON.stringify({ private: 'must not leak' }), { status: 401 });
    return new Response(JSON.stringify(payload()));
  }) as typeof fetch;
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher, now: () => date });
  assert.equal(result.ok, true);
  assert.equal(tokenCalls, 1);
  assert.equal(sheetsCalls, 2);
  const saved = JSON.parse(await fs.readFile(credentialFile, 'utf8'));
  assert.equal(saved.token, 'synthetic-new-token');
  assert.equal(saved.refresh_token, 'synthetic-refresh');
  assert.equal(saved.verificationTimeUtc, date.toISOString());
  assert.equal(JSON.stringify(result).includes('synthetic-new-token'), false);
  assert.equal(JSON.stringify(result).includes('synthetic-client-secret'), false);
  assert.notEqual(await fs.readFile(file, 'utf8'), original);
}));

test('refresh uses a saved refresh credential when the access token key is absent', async () => fixture(async (file, env) => {
  delete env.TOKEN_CORRIDOR_GOOGLE_TOKEN;
  const folder = path.join(env.LOCALAPPDATA!, 'TokenCorridor', 'connectors');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'google.json'), JSON.stringify({
    client_id: 'synthetic-client', client_secret: 'synthetic-client-secret', refresh_token: 'synthetic-refresh',
  }));
  const fetcher = (async (input) => new URL(String(input)).origin === 'https://oauth2.googleapis.com'
    ? new Response(JSON.stringify({ access_token: 'synthetic-new-token' }))
    : new Response(JSON.stringify(payload()))) as typeof fetch;
  assert.equal((await readTrackerRefreshAvailability(file, env)).refreshState, 'AVAILABLE');
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher, now: () => date });
  assert.equal(result.ok, true);
}));

test('availability distinguishes an attempt from verified authentication and keeps missing auth actionable', async () => fixture(async (file, env) => {
  assert.equal((await readTrackerRefreshAvailability(file, env)).refreshState, 'AVAILABLE');
  delete env.TOKEN_CORRIDOR_GOOGLE_TOKEN;
  assert.equal((await readTrackerRefreshAvailability(file, env)).refreshState, 'AUTH_REQUIRED');
  await fs.writeFile(file, '{}');
  assert.equal((await readTrackerRefreshAvailability(file, env)).refreshState, 'NOT_CONFIGURED');
}));

test('unused provider response streams are cancelled for non-success and rejected size headers', async () => fixture(async (file, env, original) => {
  for (const [status, length, expected] of [[401, undefined, 'AUTH_REQUIRED'], [403, undefined, 'AUTH_REQUIRED'],
    [500, undefined, 'PROVIDER_UNAVAILABLE'], [200, '2097153', 'RESPONSE_TOO_LARGE'], [200, 'not-a-size', 'RESPONSE_TOO_LARGE']] as const) {
    let cancellations = 0;
    const body = new ReadableStream<Uint8Array>({ cancel() { cancellations++; } });
    const response = new Response(body, { status, headers: length ? { 'content-length': length } : {} });
    const result = await refreshTrackerSnapshot(file, { env, fetch: (async () => response) as typeof fetch });
    assert.deepEqual(result, { ok: false, refreshed: false, error: expected });
    assert.equal(cancellations, 1, `response status ${status} must release its unused body`);
    assert.equal(response.body?.locked, false);
    assert.equal(await fs.readFile(file, 'utf8'), original);
  }
}));

test('oversized body reading cancels the stream once and releases its reader', async () => fixture(async (file, env, original) => {
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); },
    cancel() { cancellations++; },
  });
  const response = new Response(body);
  const result = await refreshTrackerSnapshot(file, { env, fetch: (async () => response) as typeof fetch });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'RESPONSE_TOO_LARGE' });
  assert.equal(cancellations, 1);
  assert.equal(response.body?.locked, false);
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));

test('body cleanup rejection stays sanitized and cannot replace the provider result', async () => fixture(async (file, env, original) => {
  let cancellations = 0;
  const response = new Response(new ReadableStream<Uint8Array>({
    cancel() { cancellations++; throw new Error('private provider details synthetic-secret'); },
  }), { status: 403 });
  const result = await refreshTrackerSnapshot(file, { env, fetch: (async () => response) as typeof fetch });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'AUTH_REQUIRED' });
  assert.equal(cancellations, 1);
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));

test('complete success and malformed JSON drain the stream and release their reader', async () => fixture(async (file, env, original) => {
  for (const valid of [false, true]) {
    let cancellations = 0;
    let pulls = 0;
    const response = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(new TextEncoder().encode(valid ? JSON.stringify(payload()) : '{malformed'));
        else controller.close();
      },
      cancel() { cancellations++; },
    }));
    const result = await refreshTrackerSnapshot(file, { env, fetch: (async () => response) as typeof fetch });
    assert.equal(result.ok, valid);
    assert.ok(pulls >= 2);
    assert.equal(cancellations, 0, 'fully consumed bodies do not need cancellation');
    assert.equal(response.body?.locked, false);
    if (!valid) assert.equal(await fs.readFile(file, 'utf8'), original);
  }
}));

test('response cleanup cannot hang the refresh when source cancellation never settles', async () => fixture(async (file, env, original) => {
  let cancellations = 0;
  const response = new Response(new ReadableStream<Uint8Array>({
    cancel() { cancellations++; return new Promise<void>(() => {}); },
  }), { status: 401 });
  const started = Date.now();
  const result = await refreshTrackerSnapshot(file, { env, fetch: (async () => response) as typeof fetch });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'AUTH_REQUIRED' });
  assert.equal(cancellations, 1);
  assert.ok(Date.now() - started < 1000);
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));

test('failed body reading releases the reader, aborts fetch and never publishes transport detail', async () => fixture(async (file, env, original) => {
  let signal: AbortSignal | undefined;
  const response = new Response(new ReadableStream<Uint8Array>({
    pull() { throw new Error('private body detail synthetic-secret'); },
  }));
  const fetcher = (async (_input, init) => { signal = init?.signal as AbortSignal; return response; }) as typeof fetch;
  const result = await refreshTrackerSnapshot(file, { env, fetch: fetcher });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'REFRESH_FAILED' });
  assert.equal(response.body?.locked, false);
  assert.equal(signal?.aborted, true);
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));

test('timeout during body reading cancels the stream and releases the reader within the existing deadline', async () => fixture(async (file, env, original) => {
  let cancellations = 0;
  const response = new Response(new ReadableStream<Uint8Array>({ cancel() { cancellations++; } }));
  const started = Date.now();
  const result = await refreshTrackerSnapshot(file, { env, fetch: (async () => response) as typeof fetch });
  assert.deepEqual(result, { ok: false, refreshed: false, error: 'TIMEOUT' });
  assert.equal(cancellations, 1);
  assert.equal(response.body?.locked, false);
  assert.ok(Date.now() - started >= 9_900 && Date.now() - started < 12_000);
  assert.equal(await fs.readFile(file, 'utf8'), original);
}));

test('expanded tracker reads separate profile milestones without inventing saved answers', () => {
  const heading44 = Array(46).fill('');
  const row44 = Array(46).fill('');
  for (const [index, header] of [[0,'Applied?'],[1,'Priority'],[2,'Status'],[3,'Company'],[4,'Role'],[16,'Apply Link'],
    [36,'Talent Community Status'],[37,'Talent Community Confirmed On'],[38,'Talent Community Evidence'],
    [39,'Talent Community Answer Evidence'],[40,'Internal Employer Profile Status'],[41,'Internal Profile Completed On'],
    [42,'Internal Profile Evidence'],[43,'Employer Profile Key'],
    [44,'Internal Platform Submitted?'],[45,'Discord Community Joined?']] as const) heading44[index] = header;
  for (const [index, value] of [[0,'☑'],[1,'High'],[2,'Submitted'],[3,'Synthetic Cognizant'],[4,'Synthetic Team Lead'],
    [16,'https://example.test/apply'],[36,'Confirmed'],[37,'11/03/2026'],
    [38,'Employer thank-you confirmation screenshot'],[39,'Saved answer keys only; values not cloud-observed'],
    [40,'Not Assessed'],[42,'No separate internal account proof'],
    [43,'synthetic-company:us-en:community'],[44,'☑'],[45,'☐']] as const) row44[index] = value;
  const snap = createTrackerSnapshotFromValues([heading44,row44],target,'synthetic',date);
  assert.equal(snap.applications[0].status,'Submitted');
  assert.equal(snap.applications[0].talentCommunityStatus,'Confirmed');
  assert.equal(snap.applications[0].internalEmployerProfileStatus,'Not Assessed');
  assert.equal(snap.applications[0].internalPlatformSubmittedCheckbox,true);
  assert.equal(snap.applications[0].discordCommunityJoinedCheckbox,false);
  assert.equal(snap.metrics.submittedStatus,1);
  assert.equal(snap.metrics.talentCommunitiesConfirmed,1);
  assert.equal(snap.metrics.internalProfilesCompleted,0);
  assert.equal(snap.applications[0].talentCommunityAnswerEvidence?.includes('keys only'),true);
  assert.throws(() => createTrackerSnapshotFromValues([Array(47).fill('header')],target,'synthetic',date));
  const blankDiscord = [...row44]; blankDiscord[45] = '';
  const blank = createTrackerSnapshotFromValues([heading44,blankDiscord],target,'synthetic',date);
  assert.equal(blank.applications[0].discordCommunityJoinedCheckbox, undefined);
  const invalidDiscord = [...row44]; invalidDiscord[45] = 'joined by bot';
  assert.throws(() => createTrackerSnapshotFromValues([heading44,invalidDiscord],target,'synthetic',date));
  assert.equal(createTrackerSnapshotFromValues(values,target,'synthetic',date).metrics.talentCommunitiesConfirmed,0,
    'legacy narrower snapshots remain usable and have zero asserted community completions');
});

test('tracker status distinguishes a cached snapshot from a usable local credential', async () => fixture(async (file, env) => {
  const bound = { ...env, ESCAPEHATCH_TRACKER_SNAPSHOT: file };
  assert.equal((await readTrackerStatus(bound)).localGoogleAuthPresent, true);
  delete bound.TOKEN_CORRIDOR_GOOGLE_TOKEN;
  const status = await readTrackerStatus(bound);
  assert.equal(status.localGoogleAuthPresent, false);
  assert.equal(status.connection, 'CONNECTED');
  assert.ok(status.snapshot);
}));
