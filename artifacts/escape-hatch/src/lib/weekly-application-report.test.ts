import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWeeklyApplicationReport, formatWeeklyApplicationReport, previousCompleteWeekStart, type SubmissionProjection } from './weekly-application-report.ts';
import type { Application } from './storage.ts';
import { projectApplicationEvents } from './application-events';
import { reconcileSubmissionReceipts } from './submission-reconciliation';

const base = { company: 'Fixture Company', role: 'Technician', url: 'https://jobs.example.test/opening', status: 'applied',
  priority: 'normal', notes: '', nextAction: '', updatedAt: '2026-11-30T00:00:00Z' } as const;
const app = (id: string, submission: string, submittedAt: string | null) => ({
  ...base, id, proofForTest: { submission, submittedAt },
}) as unknown as Application;
const project = (value: Application): SubmissionProjection => (value as Application & { proofForTest: SubmissionProjection }).proofForTest;
const options = { weekStart: '2026-11-22', timeZone: 'America/New_York', asOfUtc: '2026-11-30T19:00:00Z' };

test('Sunday-to-Saturday boundaries use local dates across DST and include exact employer and user evidence', () => {
  const values = [
    app('a', 'employer_confirmed', '2026-11-22T04:59:59Z'), // Saturday night NY: exclude
    app('b', 'employer_confirmed', '2026-11-22T05:00:00Z'), // Sunday midnight NY: include
    app('c', 'user_confirmed', '2026-11-29T04:59:59Z'), // Saturday NY: include
    app('d', 'employer_confirmed', '2026-11-29T05:00:00Z'), // Next Sunday NY: exclude
  ];
  const report = buildWeeklyApplicationReport(values, project, options);
  assert.deepEqual(report.entries.map(e => e.opportunityId), ['b', 'c']);
  assert.equal(report.counts.employerConfirmed, 1);
  assert.equal(report.counts.userConfirmedOnly, 1);
  assert.equal(report.denominator, 4);
  assert.match(formatWeeklyApplicationReport(report), /OPERATOR|Review against source receipts/);
  assert.doesNotMatch(formatWeeklyApplicationReport(report), /0\. Fixture/);
  const dst = { ...options, weekStart: '2026-03-08', asOfUtc: '2026-03-20T00:00:00Z' };
  assert.deepEqual(buildWeeklyApplicationReport([
    app('before', 'employer_confirmed', '2026-03-08T04:59:59Z'),
    app('start', 'employer_confirmed', '2026-03-08T05:00:00Z'),
    app('end', 'employer_confirmed', '2026-03-15T03:59:59Z'),
    app('after', 'employer_confirmed', '2026-03-15T04:00:00Z'),
  ], project, dst).entries.map(e => e.opportunityId), ['start', 'end']);
});

test('pending, legacy undated, unknown and future evidence do not become completed applications', () => {
  const report = buildWeeklyApplicationReport([
    app('legacy', 'legacy_recorded', null),
    app('attempt', 'confirmation_pending', null),
    app('unknown', 'not_recorded', null),
    app('future', 'employer_confirmed', '2026-12-01T00:00:00Z'),
    app('confirmed', 'employer_confirmed', '2026-11-23T11:00:00Z'),
  ], project, options);
  assert.equal(report.entries.length, 1);
  assert.deepEqual(report.counts, { employerConfirmed: 1, userConfirmedOnly: 0, notAssignableToWeekLegacy: 1,
    unconfirmedAttemptRecords: 1, futureEvidenceExcluded: 1 });
  assert.equal(report.certification, 'OPERATOR_REVIEW_REQUIRED');
  assert.equal(report.schema, 'escapehatch/weekly-application-report/v1');
});

test('order stable, duplicate identity fails, invalid week/timezone/future missing proof fail closed', () => {
  const rows = [app('z', 'user_confirmed', '2026-11-24T00:00:00Z'), app('a', 'employer_confirmed', '2026-11-24T00:00:00Z')];
  const report = buildWeeklyApplicationReport(rows, project, options);
  assert.deepEqual(report, buildWeeklyApplicationReport([...rows].reverse(), project, options));
  assert.deepEqual(report.entries.map(e => e.opportunityId), ['a', 'z']);
  assert.throws(() => buildWeeklyApplicationReport([rows[0], rows[0]], project, options), /IDENTITY_CONFLICT/);
  assert.throws(() => buildWeeklyApplicationReport([], project, { ...options, weekStart: '2026-11-23' }), /START_MUST_BE_SUNDAY/);
  assert.throws(() => buildWeeklyApplicationReport([], project, { ...options, weekStart: '2026-11-32' }), /START_MUST_BE_SUNDAY/);
  assert.throws(() => buildWeeklyApplicationReport([], project, { ...options, timeZone: 'Imaginary/Place' }), /Invalid time zone/);
  assert.throws(() => buildWeeklyApplicationReport([app('x', 'employer_confirmed', null)], project, options), /WITHOUT_DATE/);
  assert.equal(previousCompleteWeekStart('2026-11-30T19:00:00Z', options.timeZone), '2026-11-22');
  assert.equal(previousCompleteWeekStart('2026-11-29T04:59:59Z', options.timeZone), '2026-11-15');
});

test('real canonical event projection selects employer-received evidence without counting an unproven click', () => {
  const pending = { ...base, id: 'fixture-confirmed', status: 'preparing' as const };
  const receipt = { opportunityId: pending.id, sessionId: 'fixture-session', attemptId: 'fixture-attempt',
    applicationOrigin: 'https://jobs.ashbyhq.com', applicationPath: '/fixture/job/application',
    observedAt: '2026-11-24T10:00:00Z', source: 'same_session_page_confirmation' as const,
    evidenceCode: 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT' as const };
  const application: Application = { ...pending, url: 'https://jobs.ashbyhq.com/fixture/job' };
  const before = buildWeeklyApplicationReport([application], projectApplicationEvents, options);
  assert.equal(before.entries.length, 0);
  const [confirmed] = reconcileSubmissionReceipts([application], [receipt]);
  const report = buildWeeklyApplicationReport([confirmed], projectApplicationEvents, options);
  assert.equal(report.entries.length, 1);
  assert.equal(report.entries[0].evidence, 'EMPLOYER_CONFIRMED');
  assert.equal(report.counts.employerConfirmed, 1);
});
