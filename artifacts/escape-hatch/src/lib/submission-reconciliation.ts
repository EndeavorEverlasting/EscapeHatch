import type { Application } from './storage';
import { appendApplicationEvent, applicationEventUrl, eventFromSubmissionReceipt } from './application-events.ts';

export type OperatorAccountEvidence = {
  kind: 'workday_account_my_applications';
  pagePath: string;
  jobTitle: string;
  requisition: string;
  applicationStatus: string;
  submittedDate: string;
};

export type SubmissionEvidence = {
  opportunityId: string; sessionId: string; attemptId: string;
  applicationOrigin: string; applicationPath: string; observedAt: string;
  opportunityPath?: string;
  source: 'same_session_page_confirmation' | 'operator_confirmed_account_evidence';
  evidenceCode: 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT' | 'OPERATOR_CONFIRMED_SUBMITTED_IN_ACCOUNT';
  operatorEvidence?: OperatorAccountEvidence;
};

function validCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function cleanText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

function parseOperatorAccountEvidence(value: unknown): OperatorAccountEvidence | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as OperatorAccountEvidence;
  const keys = ['kind', 'pagePath', 'jobTitle', 'requisition', 'applicationStatus', 'submittedDate'];
  if (Object.keys(item).some(key => !keys.includes(key)) || item.kind !== 'workday_account_my_applications' ||
      !cleanText(item.pagePath, 256) || !item.pagePath.startsWith('/') || /[?#\\]/.test(item.pagePath) ||
      !cleanText(item.jobTitle, 160) || !cleanText(item.requisition, 32) || !/^[A-Z0-9-]{2,32}$/.test(item.requisition) ||
      !cleanText(item.applicationStatus, 80) || !validCalendarDate(item.submittedDate)) return null;
  return { kind: item.kind, pagePath: item.pagePath, jobTitle: item.jobTitle, requisition: item.requisition,
    applicationStatus: item.applicationStatus, submittedDate: item.submittedDate };
}

export function parseSubmissionEvidence(value: unknown): SubmissionEvidence | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as SubmissionEvidence;
  const sameSession = item.source === 'same_session_page_confirmation' &&
    item.evidenceCode === 'APPLICATION_RECEIVED_AFTER_USER_SUBMIT' && item.operatorEvidence === undefined;
  const operatorEvidence = parseOperatorAccountEvidence(item.operatorEvidence);
  const operatorConfirmed = item.source === 'operator_confirmed_account_evidence' &&
    item.evidenceCode === 'OPERATOR_CONFIRMED_SUBMITTED_IN_ACCOUNT' && operatorEvidence !== null;
  if (!sameSession && !operatorConfirmed) return null;
  if (![item.opportunityId, item.sessionId, item.attemptId].every(text => typeof text === 'string' && text.length > 0 && text.length < 256) ||
    typeof item.observedAt !== 'string' || Number.isNaN(Date.parse(item.observedAt)) ||
    typeof item.applicationPath !== 'string' || !item.applicationPath.startsWith('/') || /[?#]/.test(item.applicationPath)) return null;
  try {
    const origin = new URL(item.applicationOrigin);
    if (origin.protocol !== 'https:' || origin.origin !== item.applicationOrigin) return null;
    if (item.opportunityPath !== undefined && (typeof item.opportunityPath !== 'string' ||
        !item.opportunityPath.startsWith('/') || /[?#\\]/.test(item.opportunityPath) ||
        new URL(item.opportunityPath, origin).origin !== origin.origin ||
        new URL(item.opportunityPath, origin).pathname !== item.opportunityPath)) return null;
  } catch { return null; }
  return { opportunityId: item.opportunityId, sessionId: item.sessionId, attemptId: item.attemptId,
    applicationOrigin: item.applicationOrigin, applicationPath: item.applicationPath, observedAt: item.observedAt,
    ...(item.opportunityPath !== undefined ? { opportunityPath: item.opportunityPath } : {}),
    source: item.source, evidenceCode: item.evidenceCode,
    ...(operatorConfirmed && operatorEvidence ? { operatorEvidence } : {}) };
}

/** Only a controller-proven posting binding may bridge a hosted questionnaire path. */
export function submissionMatchesApplication(receipt: SubmissionEvidence, applicationUrl: string): boolean {
  try {
    const identity = applicationEventUrl(applicationUrl);
    if (!identity) return false;
    // Legacy receipts prove paths, not query/hash requisitions. Unknown identity
    // parameters require a future controller-proven binding, never a guess.
    const bound = new URL(identity);
    if (bound.search || bound.hash) return false;
    const url = new URL(applicationUrl);
    return receipt.applicationOrigin === url.origin && (receipt.applicationPath === url.pathname ||
      url.hostname === 'jobs.ashbyhq.com' && receipt.applicationPath === url.pathname.replace(/\/$/, '') + '/application' ||
      url.hostname === 'jobs.lever.co' && /^\/[^/]+\/[^/]+\/?$/.test(url.pathname) && receipt.applicationPath === url.pathname.replace(/\/$/, '') + '/apply' ||
      /^[a-z0-9-]+\.hiringplatform\.com$/i.test(url.hostname) && receipt.opportunityPath === url.pathname &&
      (/^\/questionnaires\/\d+\/people\/[a-z0-9_-]+\/?$/i.test(receipt.applicationPath) ||
       /^\/\d+-[a-z0-9-]+\/\d+\/[a-z]{2}(?:-[a-z]{2})?\/?$/i.test(receipt.applicationPath)));
  } catch { return false; }
}

export function reconcileSubmissionReceipts(applications: Application[], values: unknown[]): Application[] {
  const receipts = values.map(parseSubmissionEvidence).filter((value): value is SubmissionEvidence => !!value);
  const next = applications.map(application => {
    const bound = [...receipts, ...(application.submissionEvidence ? [application.submissionEvidence] : [])].filter(item => {
      if (item.opportunityId !== application.id) return false;
      return submissionMatchesApplication(item, application.url);
    }).sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt));
    let recorded = application;
    for (const receipt of bound) {
      const event = eventFromSubmissionReceipt(receipt, application.url);
      if (event) recorded = appendApplicationEvent(recorded, event);
    }
    const receipt = bound.at(-1);
    if (!receipt || application.submissionEvidence && Date.parse(application.submissionEvidence.observedAt) >= Date.parse(receipt.observedAt)) return recorded;
    const canAdvance = application.status === 'saved' || application.status === 'preparing';
    const newer = Date.parse(receipt.observedAt) >= Date.parse(application.updatedAt);
    return { ...recorded, status: canAdvance ? 'applied' as const : application.status, submissionEvidence: receipt,
      nextAction: canAdvance && newer ? 'Application received by employer — follow up when appropriate' : application.nextAction,
      updatedAt: canAdvance && newer ? receipt.observedAt : application.updatedAt };
  });
  return next.some((item, index) => item !== applications[index]) ? next : applications;
}
