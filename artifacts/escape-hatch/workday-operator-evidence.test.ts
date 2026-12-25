import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { parseSubmissionEvidence } from './src/lib/submission-reconciliation.ts';
import { createTrackerSnapshotFromValues } from './tracker-refresh.ts';
import { planSubmissionWrite } from './tracker-writeback.ts';
import { trackerOpportunityId } from './src/lib/tracker-bridge.ts';
import {
  buildWorkdayOperatorEvidenceReceipt, decideWorkdayOperatorEvidence, inspectWorkdayAccountEvidence,
  parseWorkdayDisplayDate, type WorkdayAccountPageEvidence,
} from './workday-operator-evidence.ts';
import { appendSubmissionReceiptFile, readSubmissionReceipts } from './managed-listeners.ts';

const origin = 'https://betmgminc.wd5.myworkdayjobs.com';
const applyUrl = origin + '/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply';
const liveUrl = origin + '/en-US/BetMGM/userHome';
const saved = { id: 'synthetic-workday-opportunity', url: applyUrl, role: 'Project Manager', status: 'preparing', reconciliationConflict: null };
const accountPage = (): WorkdayAccountPageEvidence => ({
  kind: 'account_my_applications', origin, pagePath: '/en-US/BetMGM/userHome',
  rows: [{
    title: 'Project Manager', href: origin + '/en-US/BetMGM/job/Project-Manager_JR100818',
    cells: ['Project Manager', 'JR100818', 'Under Review', 'December 25, 2026'],
    text: 'Project Manager JR100818 Under Review December 25, 2026',
  }],
});
const input = (overrides: Partial<Parameters<typeof decideWorkdayOperatorEvidence>[0]> = {}) => ({
  operatorConfirmed: true, saved, liveUrl, pageEvidence: accountPage(), existingReceipts: [], now: '2026-12-25T23:30:00.000Z', ...overrides,
});
const operatorReceipt = () => buildWorkdayOperatorEvidenceReceipt({
  opportunityId: saved.id, savedUrl: applyUrl,
  evidence: { kind: 'workday_account_my_applications', pagePath: '/en-US/BetMGM/userHome', jobTitle: 'Project Manager', requisition: 'JR100818', applicationStatus: 'Under Review', submittedDate: '2026-12-25' },
  observedAt: '2026-12-25T23:30:00.000Z',
});

test('verified employer-account evidence becomes a distinct operator-evidence receipt, never a resubmission', () => {
  const decision = decideWorkdayOperatorEvidence(input());
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.attemptId, 'operator-workday-JR100818-2026-12-25');
  assert.deepEqual(decision.evidence, {
    kind: 'workday_account_my_applications', pagePath: '/en-US/BetMGM/userHome', jobTitle: 'Project Manager',
    requisition: 'JR100818', applicationStatus: 'Under Review', submittedDate: '2026-12-25',
  });
  const receipt = operatorReceipt();
  assert.equal(receipt.source, 'operator_confirmed_account_evidence');
  assert.equal(receipt.evidenceCode, 'OPERATOR_CONFIRMED_SUBMITTED_IN_ACCOUNT');
  assert.equal(receipt.applicationPath, new URL(applyUrl).pathname);
  assert.deepEqual(parseSubmissionEvidence(receipt), receipt);
  assert.equal(decideWorkdayOperatorEvidence(input({ existingReceipts: [receipt] })).ok, true);
});

test('operator-evidence parser rejects an unknown source, missing evidence, extra keys, or mixed listener provenance', () => {
  const receipt = operatorReceipt();
  assert.equal(parseSubmissionEvidence({ ...receipt, evidenceCode: 'SUBMIT_CLICKED' }), null);
  assert.equal(parseSubmissionEvidence({ ...receipt, source: 'same_session_page_confirmation' }), null);
  assert.equal(parseSubmissionEvidence({ ...receipt, operatorEvidence: undefined }), null);
  assert.equal(parseSubmissionEvidence({ ...receipt, operatorEvidence: { ...receipt.operatorEvidence, accountEmail: 'private@example.test' } }), null);
  const listener = { ...receipt, source: 'same_session_page_confirmation', evidenceCode: 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT', operatorEvidence: receipt.operatorEvidence };
  assert.equal(parseSubmissionEvidence(listener), null);
  const listenerReceipt = { opportunityId: 'synthetic', sessionId: 'session', attemptId: 'attempt', applicationOrigin: 'https://jobs.example.test', applicationPath: '/job', observedAt: '2026-01-01T00:00:00Z', source: 'same_session_page_confirmation', evidenceCode: 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT' };
  assert.deepEqual(parseSubmissionEvidence(listenerReceipt), listenerReceipt);
});

test('operator-evidence decision holds when the live account page does not prove this exact saved job was submitted', () => {
  const code = (value: Parameters<typeof decideWorkdayOperatorEvidence>[0]) => {
    const result = decideWorkdayOperatorEvidence(value);
    return result.ok ? 'OK' : result.code;
  };
  assert.equal(code(input({ operatorConfirmed: false })), 'OPERATOR_CONFIRMATION_REQUIRED');
  assert.equal(code(input({ saved: { ...saved, reconciliationConflict: 'opportunity_url_changed' } })), 'APPLICATION_RECONCILIATION_CONFLICT');
  assert.equal(code(input({ liveUrl: applyUrl })), 'EMPLOYER_ACCOUNT_PAGE_REQUIRED');
  assert.equal(code(input({ pageEvidence: { kind: 'other', origin, pagePath: '/en-US/BetMGM/userHome' } })), 'EMPLOYER_ACCOUNT_EVIDENCE_REQUIRED');
  const row = accountPage();
  if (row.kind !== 'account_my_applications') throw new Error('fixture');
  assert.equal(code(input({ pageEvidence: { ...row, rows: [{ ...row.rows[0], title: 'Other Role' }] } })), 'ACCOUNT_APPLICATION_NOT_FOUND');
  assert.equal(code(input({ pageEvidence: { ...row, rows: [{ ...row.rows[0], href: origin + '/en-US/BetMGM/job/Project-Manager_JR999999' }] } })), 'ACCOUNT_APPLICATION_NOT_FOUND');
  assert.equal(code(input({ pageEvidence: { ...row, rows: [{ ...row.rows[0], cells: ['Project Manager', 'JR100818', 'Not Submitted', 'December 25, 2026'] }] } })), 'APPLICATION_STATUS_NOT_SUBMITTED');
  assert.equal(code(input({ pageEvidence: { ...row, rows: [{ ...row.rows[0], cells: ['Project Manager', 'JR100818', 'Under Review', 'December 32, 2026'] }] } })), 'ACCOUNT_SUBMITTED_DATE_REQUIRED');
  assert.equal(code(input({ pageEvidence: { ...row, rows: [row.rows[0], row.rows[0]] } })), 'ACCOUNT_APPLICATION_AMBIGUOUS');
  assert.equal(code(input({ now: '2026-12-22T12:00:00.000Z' })), 'SUBMITTED_DATE_IN_FUTURE');
  const prior = { ...operatorReceipt(), opportunityId: saved.id };
  assert.equal(code(input({ existingReceipts: [{ ...prior, attemptId: 'older-attempt', opportunityId: saved.id }] })), 'SUBMISSION_ALREADY_RECORDED');
  assert.equal(code(input({ existingReceipts: [{ ...prior, attemptId: 'operator-workday-JR100818-2026-12-25', source: 'same_session_page_confirmation' }] })), 'SUBMISSION_ALREADY_RECORDED');
  assert.equal(parseWorkdayDisplayDate('December 25, 2026'), '2026-12-25');
  assert.equal(parseWorkdayDisplayDate('2026-12-25'), '2026-12-25');
  assert.equal(parseWorkdayDisplayDate('February 30, 2026'), null);
});

test('operator-evidence tracker write uses the employer-account Date Submitted and standard Submitted row update', () => {
  const values = [
    ['Company', 'Role', 'Status', 'Priority', 'Apply Link', 'Applied?', 'Date Applied', 'Notes', 'Submission Proof'],
    ['BetMGM', 'Project Manager', 'Ready to Review', 'Normal', applyUrl, false, '', 'preserve notes', ''],
  ];
  const target = { spreadsheetId: 'synthetic_sheet_id', sheetName: 'Applications' };
  const snapshot = createTrackerSnapshotFromValues(values, target, 'synthetic', new Date('2026-12-25T00:00:00Z'));
  const opportunityId = trackerOpportunityId(snapshot.applications[0]);
  // Observer time is later than the employer Date Submitted; the tracker must use the submitted date.
  const receipt = { ...operatorReceipt(), opportunityId, observedAt: '2026-12-27T15:00:00.000Z' };
  const plan = planSubmissionWrite(snapshot, receipt, values, 'America/New_York');
  assert.equal(plan.day, '2026-12-25');
  const serial = Math.round((Date.parse('2026-12-25T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  assert.deepEqual(plan.data.map(item => item.values[0][0]), ['Submitted', true, serial, 'Employer Confirmed']);
  assert.throws(() => planSubmissionWrite(snapshot, receipt, values.map((row, index) => index === 1 ? [...row.slice(0, 8), 'Disputed'] : row)), /CONFLICT/);
});

test('live account inspection reads only the matching My Applications row from the bound employer page', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  try {
    await page.route(origin + '/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><h2>My Applications</h2><table><thead><tr><th>Job Title</th><th>Job Req</th><th>My Application Status</th><th>Date Submitted</th></tr></thead><tbody>' +
        '<tr><td><a href="/en-US/BetMGM/job/Project-Manager_JR100818">Project Manager</a></td><td>JR100818</td><td>Under Review</td><td>December 25, 2026</td></tr>' +
        '<tr><td><a href="/en-US/BetMGM/job/Other_JR999999">Other</a></td><td>JR999999</td><td>Under Review</td><td>December 24, 2026</td></tr>' +
        '</tbody></table></body></html>',
    }));
    await page.goto(liveUrl);
    const evidence = await inspectWorkdayAccountEvidence(page, applyUrl);
    assert.equal(evidence.kind, 'account_my_applications');
    if (evidence.kind !== 'account_my_applications') return;
    assert.equal(evidence.rows.length, 1);
    assert.equal(evidence.rows[0].title, 'Project Manager');
    assert.equal(decisionCode(input({ pageEvidence: evidence })), 'OK');
  } finally { await browser.close(); }
});

function decisionCode(value: Parameters<typeof decideWorkdayOperatorEvidence>[0]) {
  const result = decideWorkdayOperatorEvidence(value);
  return result.ok ? 'OK' : result.code;
}

test('append preserves old receipt objects and extra fields, is idempotent, and rejects a conflicting attempt', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-operator-evidence-'));
  const file = path.join(root, 'managed-submission-receipts.json');
  const legacy = {
    opportunityId: 'old-cognizant', sessionId: 'legacy-session', attemptId: 'taleo-20261031T043130Z',
    applicationOrigin: 'https://jobs.example.test', applicationPath: '/job', observedAt: '2026-10-31T04:31:30Z',
    source: 'same_session_page_confirmation', evidenceCode: 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT',
    matchedPhrase: 'legacy phrase', bodyExcerpt: 'legacy extra field', privateEvidenceCode: 'LEGACY',
  };
  const other = { ...legacy, opportunityId: 'old-broadcastwell', attemptId: 'broadcastwell-20261101T043734Z', matchedPhrase: 'other phrase' };
  const receipt = operatorReceipt();
  try {
    await fs.writeFile(file, JSON.stringify([legacy, other], null, 2));
    assert.deepEqual(await appendSubmissionReceiptFile(file, receipt), { added: true, receipt });
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(raw.length, 3);
    assert.deepEqual(raw[0], legacy);
    assert.deepEqual(raw[1], other);
    assert.deepEqual(raw[2], receipt);
    assert.equal((await readSubmissionReceipts(file)).length, 3);
    assert.deepEqual(await appendSubmissionReceiptFile(file, receipt), { added: false, receipt });
    assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).length, 3);
    const conflicting = { ...receipt, operatorEvidence: { ...receipt.operatorEvidence, applicationStatus: 'Submitted' } };
    await assert.rejects(appendSubmissionReceiptFile(file, conflicting), /RECEIPT_CONFLICT/);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8'))[0], legacy);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
