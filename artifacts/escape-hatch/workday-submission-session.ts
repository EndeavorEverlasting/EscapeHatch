/**
 * Workday (BetMGM) submission-session recovery — deterministic decision model.
 *
 * Observed live on 2026-12-25: the operator pressed Submit after the employer
 * session expired. The browser went to the exact bound Workday sign-in route
 * with a redirect to the job confirmation path. No confirmation receipt was
 * produced. This module freezes that handoff and the safe recovery order.
 * It is pure: no browser, filesystem, secrets or provider writes.
 */

export const WORKDAY_BETMGM_SUBMISSION_ORIGIN = 'https://betmgminc.wd5.myworkdayjobs.com';
export const WORKDAY_BETMGM_CONFIRMATION_PATH = '/en-US/BetMGM/jobTasks/completed/application';

export type WorkdayLoginHandoff = {
  applicable: boolean;
  bound: boolean;
  redirectPath: string | null;
  reason: string;
};

/** Recognize only the bound BetMGM Workday sign-in route with a safe redirect. */
export function classifyWorkdayLoginHandoff(pageUrl: string, applicationUrl: string): WorkdayLoginHandoff {
  try {
    const page = new URL(pageUrl);
    const application = new URL(applicationUrl);
    if (application.protocol !== 'https:' || application.origin !== WORKDAY_BETMGM_SUBMISSION_ORIGIN) {
      return { applicable: false, bound: false, redirectPath: null, reason: 'Not the exact BetMGM Workday application.' };
    }
    const segments = application.pathname.split('/').filter(Boolean);
    if (segments.length < 3 || segments[0] !== 'en-US' || segments[1] !== 'BetMGM') {
      return { applicable: false, bound: false, redirectPath: null, reason: 'Not the exact BetMGM Workday job path.' };
    }
    const loginPath = '/' + segments[0] + '/' + segments[1] + '/login';
    if (page.origin !== application.origin || (page.pathname !== loginPath && page.pathname !== loginPath + '/')) {
      return { applicable: false, bound: false, redirectPath: null, reason: 'Not the exact bound employer login route.' };
    }
    const redirectValues = page.searchParams.getAll('redirect');
    const raw = redirectValues.length === 1 ? redirectValues[0] : '';
    if (!raw) {
      return { applicable: true, bound: false, redirectPath: null, reason: 'Login route has no single redirect target.' };
    }
    const target = new URL(raw, page.origin);
    if (target.origin !== application.origin || target.username || target.password || target.search || target.hash) {
      return {
        applicable: true, bound: false, redirectPath: null,
        reason: 'Login redirect leaves the exact bound employer origin or carries extra state.',
      };
    }
    const applicationRoot = application.pathname.replace(/\/$/, '');
    const inApplication = target.pathname === applicationRoot || target.pathname.startsWith(applicationRoot + '/');
    if (!inApplication && target.pathname !== WORKDAY_BETMGM_CONFIRMATION_PATH) {
      return {
        applicable: true, bound: false, redirectPath: target.pathname,
        reason: 'Login redirect is outside this application and its confirmation path.',
      };
    }
    return {
      applicable: true, bound: true, redirectPath: target.pathname,
      reason: 'Workday sign-in handoff for the bound application.',
    };
  } catch {
    return { applicable: false, bound: false, redirectPath: null, reason: 'Invalid URL.' };
  }
}

export type WorkdayPageKind = 'LOGIN' | 'APPLICATION' | 'CONFIRMATION' | 'OTHER';
export type WorkdayAccountSubmissionState = 'SUBMITTED_VERIFIED' | 'DRAFT' | 'UNKNOWN';
export type WorkdaySessionRecoveryAction =
  | 'HOLD'
  | 'OPERATOR_SIGN_IN'
  | 'VERIFY_ACCOUNT_STATE'
  | 'RECONCILE_EXISTING_SUBMISSION'
  | 'AUTO_POPULATE_AND_ARM';

export type WorkdaySessionDecision = {
  action: WorkdaySessionRecoveryAction;
  code: string;
  /** True only when the operator may submit after deterministic population and listener arming. */
  operatorSubmitReady: boolean;
  armListenerAllowed: boolean;
  reason: string;
};

/**
 * Safe order after an expired-session Submit attempt. A login redirect is never
 * submission proof. Automated resubmission is never allowed; final Submit stays
 * with the operator inside a fresh, signed-in session.
 */
export function decideWorkdaySubmissionRecovery(input: {
  loginHandoff: WorkdayLoginHandoff;
  pageKind: WorkdayPageKind;
  accountSubmission: WorkdayAccountSubmissionState;
}): WorkdaySessionDecision {
  if (input.loginHandoff.applicable && !input.loginHandoff.bound) {
    return {
      action: 'HOLD', code: 'LOGIN_REDIRECT_OUT_OF_SCOPE', operatorSubmitReady: false, armListenerAllowed: false,
      reason: input.loginHandoff.reason,
    };
  }
  if (input.pageKind === 'LOGIN' || input.loginHandoff.applicable) {
    return {
      action: 'OPERATOR_SIGN_IN', code: 'WORKDAY_SIGN_IN_REQUIRED', operatorSubmitReady: false, armListenerAllowed: false,
      reason: 'The employer session expired. A login redirect is not submission proof. Sign in, then verify the application state.',
    };
  }
  if (input.pageKind === 'APPLICATION') {
    if (input.accountSubmission === 'SUBMITTED_VERIFIED') {
      return {
        action: 'RECONCILE_EXISTING_SUBMISSION', code: 'DO_NOT_RESUBMIT', operatorSubmitReady: false, armListenerAllowed: false,
        reason: 'The signed-in account already proves submission. Reconcile evidence; never resubmit.',
      };
    }
    return {
      action: 'AUTO_POPULATE_AND_ARM', code: 'REPOPULATE_DRAFT_AND_ARM', operatorSubmitReady: true, armListenerAllowed: true,
      reason: 'A signed-in application form is editable. Populate it deterministically and arm the listener before operator Submit.',
    };
  }
  if (input.pageKind === 'CONFIRMATION') {
    if (input.accountSubmission === 'SUBMITTED_VERIFIED') {
      return {
        action: 'RECONCILE_EXISTING_SUBMISSION', code: 'RECONCILE_VERIFIED_CONFIRMATION',
        operatorSubmitReady: false, armListenerAllowed: false,
        reason: 'An explicit confirmation plus verified account state proves the existing submission.',
      };
    }
    return {
      action: 'VERIFY_ACCOUNT_STATE', code: 'CONFIRMATION_UNVERIFIED_AFTER_LOGIN',
      operatorSubmitReady: false, armListenerAllowed: false,
      reason: 'A confirmation after sign-in without same-session attempt evidence needs account-state verification; never resubmit.',
    };
  }
  return {
    action: 'HOLD', code: 'UNKNOWN_PAGE', operatorSubmitReady: false, armListenerAllowed: false,
    reason: 'Unrecognized page; review before continuing.',
  };
}
