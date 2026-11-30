/**
 * Deterministic, read-only weekly projection of the canonical private application ledger.
 * No second store, browser action, email access, or certification submission.
 * The caller MUST supply the canonical projectApplicationEvents projection.
 * Parent: https://github.com/EndeavorEverlasting/EscapeHatch/issues/69
 */
import type { Application } from './storage.ts';

export const WEEKLY_REPORT_SCHEMA = 'escapehatch/weekly-application-report/v1';

export type SubmissionProjection = { submission: string; submittedAt: string | null };
export type SubmissionProjector = (application: Application) => SubmissionProjection;
export type WeeklyReportOptions = { weekStart: string; timeZone: string; asOfUtc: string };
export type WeeklyReportEntry = {
  opportunityId: string;
  company: string;
  role: string;
  submittedAtUtc: string;
  evidence: 'EMPLOYER_CONFIRMED' | 'USER_CONFIRMED';
};

function validDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function calendarDate(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function utcInstant(value: string): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    throw new Error('WEEKLY_REPORT_INVALID_INSTANT');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('WEEKLY_REPORT_INVALID_INSTANT');
  return date;
}
function dateOffset(value: string, days: number): string {
  const result = new Date(`${value}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/** The previous complete Sunday–Saturday week in the explicitly chosen timezone. */
export function previousCompleteWeekStart(asOfUtc: string, timeZone: string): string {
  const localDay = calendarDate(utcInstant(asOfUtc), timeZone);
  const weekday = new Date(`${localDay}T00:00:00.000Z`).getUTCDay();
  return dateOffset(localDay, -(weekday + 7));
}

export function buildWeeklyApplicationReport(
  applications: readonly Application[],
  project: SubmissionProjector,
  options: WeeklyReportOptions,
) {
  const { weekStart, timeZone, asOfUtc } = options;
  if (!validDateKey(weekStart) || new Date(`${weekStart}T00:00:00.000Z`).getUTCDay() !== 0) {
    throw new Error('WEEKLY_REPORT_START_MUST_BE_SUNDAY');
  }
  const asOf = utcInstant(asOfUtc);
  // Validate IANA timezone once, even when the workspace is empty.
  calendarDate(asOf, timeZone);
  const endExclusive = dateOffset(weekStart, 7);
  const ids = new Set<string>();
  const entries: WeeklyReportEntry[] = [];
  let undatedLegacy = 0;
  let unconfirmedAttempts = 0;
  let futureEvidence = 0;
  for (const application of applications) {
    if (!application.id || ids.has(application.id)) throw new Error('WEEKLY_REPORT_IDENTITY_CONFLICT');
    ids.add(application.id);
    const evidence = project(application);
    if (evidence.submission === 'legacy_recorded') { undatedLegacy++; continue; }
    if (!['employer_confirmed', 'user_confirmed'].includes(evidence.submission)) {
      if (evidence.submission !== 'not_recorded') unconfirmedAttempts++;
      continue;
    }
    if (!evidence.submittedAt) throw new Error('WEEKLY_REPORT_CONFIRMED_WITHOUT_DATE');
    const submitted = utcInstant(evidence.submittedAt);
    if (submitted.getTime() > asOf.getTime()) { futureEvidence++; continue; }
    const submittedLocal = calendarDate(submitted, timeZone);
    if (submittedLocal < weekStart || submittedLocal >= endExclusive) continue;
    entries.push({
      opportunityId: application.id,
      company: application.company,
      role: application.role,
      submittedAtUtc: submitted.toISOString(),
      evidence: evidence.submission === 'employer_confirmed' ? 'EMPLOYER_CONFIRMED' : 'USER_CONFIRMED',
    });
  }
  entries.sort((a, b) => a.submittedAtUtc.localeCompare(b.submittedAtUtc) || a.opportunityId.localeCompare(b.opportunityId));
  return {
    schema: WEEKLY_REPORT_SCHEMA,
    weekStart,
    weekEndExclusive: endExclusive,
    timeZone,
    asOfUtc: asOf.toISOString(),
    source: 'CURRENT_PRIVATE_WORKSPACE' as const,
    denominator: ids.size,
    counts: {
      employerConfirmed: entries.filter(item => item.evidence === 'EMPLOYER_CONFIRMED').length,
      userConfirmedOnly: entries.filter(item => item.evidence === 'USER_CONFIRMED').length,
      notAssignableToWeekLegacy: undatedLegacy,
      unconfirmedAttemptRecords: unconfirmedAttempts,
      futureEvidenceExcluded: futureEvidence,
    },
    entries,
    certification: 'OPERATOR_REVIEW_REQUIRED' as const,
  };
}

export type WeeklyApplicationReport = ReturnType<typeof buildWeeklyApplicationReport>;

/** Explicitly labels evidentiary quality; never says pending applications were submitted. */
export function formatWeeklyApplicationReport(report: WeeklyApplicationReport): string {
  const lines = [
    `ESCAPEHATCH APPLICATIONS | ${report.weekStart} through ${dateOffset(report.weekEndExclusive, -1)} (${report.timeZone})`,
    `Source: ${report.source}; as of ${report.asOfUtc}`,
    `Employer confirmed: ${report.counts.employerConfirmed}; user confirmed only: ${report.counts.userConfirmedOnly}; workspace records: ${report.denominator}`,
  ];
  for (const [index, entry] of report.entries.entries()) {
    lines.push(`${index + 1}. ${entry.company} — ${entry.role} | ${entry.submittedAtUtc} | ${entry.evidence} | ${entry.opportunityId}`);
  }
  lines.push(`Not attributable to this week (undated legacy): ${report.counts.notAssignableToWeekLegacy}; unconfirmed attempts (any week): ${report.counts.unconfirmedAttemptRecords}; future evidence excluded: ${report.counts.futureEvidenceExcluded}`);
  lines.push('Review against source receipts before any unemployment or other legal certification. This report does not file, certify or submit anything.');
  return lines.join('\n');
}
