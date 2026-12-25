/**
 * Workday (BetMGM) operator-evidence reconciliation — deterministic decision model.
 *
 * The listener stays the authority for same-session page confirmations. When a
 * session-expiry redirect prevents that capture but the signed-in employer
 * account proves the submission, an operator can confirm the live account
 * page. This module freezes that evidence and its safe recording order.
 * It never resubmits, never opens a form and never reads secrets.
 */
import type { Page } from '@playwright/test';
import type { OperatorAccountEvidence, SubmissionEvidence } from './src/lib/submission-reconciliation.ts';

export const WORKDAY_BETMGM_ORIGIN = 'https://betmgminc.wd5.myworkdayjobs.com';
export const WORKDAY_BETMGM_USER_HOME_PATH = '/en-US/BetMGM/userHome';
export const WORKDAY_OPERATOR_SESSION_ID = 'operator-evidence-workday';

export type WorkdayApplicationRowObservation = {
  title: string;
  href: string;
  cells: string[];
  text: string;
};

export type WorkdayAccountPageEvidence =
  | { kind: 'account_my_applications'; origin: string; pagePath: string; rows: WorkdayApplicationRowObservation[] }
  | { kind: 'other'; origin: string; pagePath: string };

export type WorkdayOperatorEvidenceInput = {
  operatorConfirmed: boolean;
  saved: { id: string; url: string; role: string; status: string; reconciliationConflict?: string | null };
  liveUrl: string;
  pageEvidence: WorkdayAccountPageEvidence;
  existingReceipts: Pick<SubmissionEvidence, 'attemptId' | 'opportunityId' | 'source'>[];
  now: string;
};

export type WorkdayOperatorEvidenceDecision =
  | { ok: true; evidence: OperatorAccountEvidence; attemptId: string; sessionId: string }
  | { ok: false; code: string; reason: string };

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
const normalizedKey = (value: string) => normalize(value).toLowerCase();
const hold = (code: string, reason: string): WorkdayOperatorEvidenceDecision => ({ ok: false, code, reason });

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

/** Parse the employer-account display date (for example "December 25, 2026"). */
export function parseWorkdayDisplayDate(value: string): string | null {
  const text = normalize(value);
  const monthDayYear = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const year = monthDayYear ? Number(monthDayYear[3]) : iso ? Number(iso[1]) : NaN;
  const month = monthDayYear ? MONTHS[monthDayYear[1].toLowerCase()] : iso ? Number(iso[2]) : NaN;
  const day = monthDayYear ? Number(monthDayYear[2]) : iso ? Number(iso[3]) : NaN;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseWorkdayJobIdentity(savedUrl: string): { origin: string; applyPath: string; postingPath: string; jobSlug: string; requisition: string } | null {
  try {
    const url = new URL(savedUrl);
    if (url.protocol !== 'https:' || url.origin !== WORKDAY_BETMGM_ORIGIN) return null;
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length !== 6 || segments[0] !== 'en-US' || segments[1] !== 'BetMGM' ||
        segments[2] !== 'job' || segments[5] !== 'apply') return null;
    const jobSlug = segments[4];
    const match = /^(.+)_(JR\d+)$/.exec(jobSlug);
    if (!match) return null;
    return {
      origin: url.origin, applyPath: url.pathname,
      postingPath: '/en-US/BetMGM/job/' + jobSlug, jobSlug, requisition: match[2],
    };
  } catch { return null; }
}

/**
 * Accept only the bound employer account page showing this exact saved job as
 * submitted. A post-login login/confirmation page alone is not enough; the
 * durable My Applications row supplies job, requisition, status and date.
 */
export function decideWorkdayOperatorEvidence(input: WorkdayOperatorEvidenceInput): WorkdayOperatorEvidenceDecision {
  if (input.operatorConfirmed !== true) return hold('OPERATOR_CONFIRMATION_REQUIRED', 'The operator must confirm the verified employer-account evidence.');
  if (input.saved.reconciliationConflict) return hold('APPLICATION_RECONCILIATION_CONFLICT', 'Resolve the existing local application conflict before recording new evidence.');
  const identity = parseWorkdayJobIdentity(input.saved.url);
  if (!identity) return hold('SAVED_WORKDAY_APPLICATION_REQUIRED', 'The saved opportunity is not the exact BetMGM Workday apply URL.');
  if (typeof input.saved.id !== 'string' || !input.saved.id || typeof input.saved.role !== 'string' || !normalize(input.saved.role)) {
    return hold('SAVED_APPLICATION_IDENTITY_REQUIRED', 'The saved opportunity identity is incomplete.');
  }
  let live: URL;
  try { live = new URL(input.liveUrl); } catch { return hold('LIVE_PAGE_UNREADABLE', 'The live employer page URL is invalid.'); }
  if (live.origin !== identity.origin || live.pathname !== WORKDAY_BETMGM_USER_HOME_PATH) {
    return hold('EMPLOYER_ACCOUNT_PAGE_REQUIRED', 'Open the signed-in employer account Candidate Home / My Applications page to verify the saved job.');
  }
  if (input.pageEvidence.kind !== 'account_my_applications' || input.pageEvidence.origin !== live.origin ||
      input.pageEvidence.pagePath !== live.pathname) {
    return hold('EMPLOYER_ACCOUNT_EVIDENCE_REQUIRED', 'The live employer account page did not expose a readable My Applications table.');
  }
  const matches = input.pageEvidence.rows.filter(row => {
    try {
      if (!row || typeof row.href !== 'string' || !row.href) return false;
      const href = new URL(row.href, identity.origin);
      if (href.origin !== identity.origin || href.pathname !== identity.postingPath) return false;
      const cells = Array.isArray(row.cells) ? row.cells.map(value => normalize(String(value))) : [];
      if (normalizedKey(row.title || cells[0] || '') !== normalizedKey(input.saved.role)) return false;
      return cells.includes(identity.requisition) || normalize(row.text || '').includes(identity.requisition);
    } catch { return false; }
  });
  if (matches.length === 0) return hold('ACCOUNT_APPLICATION_NOT_FOUND', 'The signed-in employer account does not show the saved job and requisition.');
  if (matches.length > 1) return hold('ACCOUNT_APPLICATION_AMBIGUOUS', 'The signed-in employer account shows more than one matching application row.');
  const row = matches[0];
  const cells = row.cells.map(value => normalize(String(value))).filter(Boolean);
  const statuses = cells.filter(cell => /^(under review|submitted)$/i.test(cell));
  if (statuses.length !== 1) {
    return hold(statuses.length > 1 ? 'ACCOUNT_STATUS_AMBIGUOUS' : 'APPLICATION_STATUS_NOT_SUBMITTED',
      'The signed-in employer account must show exactly one submitted status (Submitted or Under Review) for this job.');
  }
  const dates = cells.map(parseWorkdayDisplayDate).filter((value): value is string => value !== null);
  if (dates.length !== 1) {
    return hold(dates.length > 1 ? 'ACCOUNT_SUBMITTED_DATE_AMBIGUOUS' : 'ACCOUNT_SUBMITTED_DATE_REQUIRED',
      'The signed-in employer account must show one valid Date Submitted for this job.');
  }
  const submittedDate = dates[0];
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) return hold('OBSERVATION_TIME_INVALID', 'The observation time is invalid.');
  if (Date.parse(submittedDate + 'T00:00:00Z') > nowMs + 86400000) {
    return hold('SUBMITTED_DATE_IN_FUTURE', 'The employer-account Date Submitted is in the future.');
  }
  const attemptId = `operator-workday-${identity.requisition}-${submittedDate}`;
  const prior = input.existingReceipts.filter(item => item.opportunityId === input.saved.id);
  if (prior.some(item => item.attemptId !== attemptId)) {
    return hold('SUBMISSION_ALREADY_RECORDED', 'A different submission receipt already exists for this saved opportunity; preserved evidence is not replaced.');
  }
  if (prior.some(item => item.attemptId === attemptId && item.source !== 'operator_confirmed_account_evidence')) {
    return hold('SUBMISSION_ALREADY_RECORDED', 'A same-session listener receipt already exists for this saved opportunity.');
  }
  const applicationStatus = statuses[0].toLowerCase() === 'under review' ? 'Under Review' : 'Submitted';
  return {
    ok: true,
    evidence: {
      kind: 'workday_account_my_applications',
      pagePath: WORKDAY_BETMGM_USER_HOME_PATH,
      jobTitle: normalize(row.title || input.saved.role),
      requisition: identity.requisition,
      applicationStatus,
      submittedDate,
    },
    attemptId,
    sessionId: WORKDAY_OPERATOR_SESSION_ID,
  };
}

export function buildWorkdayOperatorEvidenceReceipt(input: {
  opportunityId: string;
  savedUrl: string;
  evidence: OperatorAccountEvidence;
  observedAt: string;
}): SubmissionEvidence {
  const identity = parseWorkdayJobIdentity(input.savedUrl);
  if (!identity) throw new Error('SAVED_WORKDAY_APPLICATION_REQUIRED');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.evidence.submittedDate) || Number.isNaN(Date.parse(input.evidence.submittedDate + 'T00:00:00Z'))) {
    throw new Error('ACCOUNT_SUBMITTED_DATE_REQUIRED');
  }
  return {
    opportunityId: input.opportunityId,
    sessionId: WORKDAY_OPERATOR_SESSION_ID,
    attemptId: `operator-workday-${input.evidence.requisition}-${input.evidence.submittedDate}`,
    applicationOrigin: identity.origin,
    applicationPath: identity.applyPath,
    observedAt: input.observedAt,
    source: 'operator_confirmed_account_evidence',
    evidenceCode: 'OPERATOR_CONFIRMED_SUBMITTED_IN_ACCOUNT',
    operatorEvidence: input.evidence,
  };
}

/** Read only the matching My Applications row from the bound employer account page. */
export async function inspectWorkdayAccountEvidence(page: Page, savedUrl: string): Promise<WorkdayAccountPageEvidence> {
  let live: URL;
  try { live = new URL(page.url()); } catch { return { kind: 'other', origin: '', pagePath: '' }; }
  const identity = parseWorkdayJobIdentity(savedUrl);
  if (!identity || live.origin !== identity.origin || live.pathname !== WORKDAY_BETMGM_USER_HOME_PATH) {
    return { kind: 'other', origin: live.origin, pagePath: live.pathname };
  }
  const observed = await page.evaluate(({ postingPath, requisition }) => {
    const rows: { title: string; href: string; cells: string[]; text: string }[] = [];
    const tables = Array.from(document.querySelectorAll('table')).slice(0, 8);
    for (const table of tables) {
      for (const row of Array.from(table.querySelectorAll('tr')).slice(0, 100)) {
        const cells = Array.from(row.querySelectorAll('td, th'))
          .map(cell => (cell.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160))
          .filter(Boolean);
        if (cells.length < 2 || !cells.some(cell => cell.includes(requisition))) continue;
        const link = row.querySelector('a[href]');
        let href = '';
        let title = '';
        if (link) {
          const raw = link.getAttribute('href') || '';
          try { href = new URL(raw, location.origin).href; } catch { href = ''; }
          title = (link.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        }
        if (!href) continue;
        try { if (new URL(href).pathname !== postingPath) continue; } catch { continue; }
        const text = (row.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 600);
        rows.push({ title, href, cells, text });
      }
    }
    return { origin: location.origin, pagePath: location.pathname, rows: rows.slice(0, 4) };
  }, { postingPath: identity.postingPath, requisition: identity.requisition });
  return { kind: 'account_my_applications', origin: observed.origin, pagePath: observed.pagePath, rows: observed.rows };
}
