/**
 * Workday (BetMGM) traversal — deterministic page/step model.
 *
 * Non-deterministic reasoning (live operator/agent exploration) produced the
 * before-state model in
 * docs/agent/WORKDAY_BETMGM_TRAVERSAL_RECONCILIATION_2026-12-25.md.
 * This module freezes that model into pure deterministic code: no browser, no
 * filesystem, no secrets. Selectors are data; capability adapters consume them.
 *
 * Issue: #267 · Parent: #69
 */

export const WORKDAY_BETMGM_ORIGIN = 'https://betmgminc.wd5.myworkdayjobs.com';
export const WORKDAY_BETMGM_JOB_PATH =
  '/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply';
export const WORKDAY_BETMGM_CONFIRMATION_PATH = '/en-US/BetMGM/jobTasks/completed/application';

export const WORKDAY_STEPS = [
  'ACCOUNT_GATE',
  'MY_INFORMATION',
  'MY_EXPERIENCE',
  'APPLICATION_QUESTIONS',
  'VOLUNTARY_DISCLOSURES',
  'REVIEW',
  'CONFIRMATION',
] as const;
export type WorkdayStep = (typeof WORKDAY_STEPS)[number];

export const WORKDAY_STEP_TITLES: Record<WorkdayStep, string> = {
  ACCOUNT_GATE: 'Create Account or Sign In',
  MY_INFORMATION: 'My Information',
  MY_EXPERIENCE: 'My Experience',
  APPLICATION_QUESTIONS: 'Application Questions',
  VOLUNTARY_DISCLOSURES: 'Voluntary Disclosures',
  REVIEW: 'Review',
  CONFIRMATION: 'Application submitted (confirmation path)',
};

/** Host-owned selector anchors observed on the Workday tenant. */
export const WORKDAY_CONTROLS = {
  createAccountSubmit: 'button[data-automation-id="createAccountSubmitButton"]',
  signInSubmit: 'button[data-automation-id="signInSubmitButton"]',
  next: 'button[data-automation-id="bottom-navigation-next-button"], button[data-automation-id="pageFooterNextButton"]',
  submit: 'button[data-automation-id="pageFooterSubmitButton"]',
  botTrap: '[data-automation-id="beecatcher"]',
  noCaptchaWrapper: '[data-automation-id="noCaptchaWrapper"]',
  thankYouMessage: '[data-automation-id="thankYouMessage"]',
} as const;

export type WorkdayScope = 'APPLICATION' | 'CONFIRMATION' | 'OUT_OF_SCOPE';

export type WorkdayHoldCode =
  | 'OUT_OF_SCOPE'
  | 'UNKNOWN_STEP'
  | 'AMBIGUOUS_STEP'
  | 'CHALLENGE_REQUIRES_OPERATOR';

export type WorkdayTransitionHoldCode =
  | 'STEP_ORDER_VIOLATION'
  | 'OPERATOR_SUBMIT_REQUIRED'
  | 'ALREADY_CONFIRMED';

export type WorkdayPageSignals = {
  origin: string;
  pathname: string;
  headingText?: string;
  hasAccountEmailInput: boolean;
  hasPasswordInput: boolean;
  hasCreateAccountSubmit: boolean;
  hasSignInSubmit: boolean;
  hasResumeFileInput: boolean;
  hasNextControl: boolean;
  hasSubmitControl: boolean;
  hasThankYouMessage: boolean;
  /** A real CAPTCHA, MFA or verification-code challenge is visible. Never set this for noCaptchaWrapper. */
  challengeVisible: boolean;
};

export type WorkdayClassification = {
  scope: WorkdayScope;
  step: WorkdayStep | null;
  title: string;
  nextStep: WorkdayStep | null;
  automatedAdvanceAllowed: boolean;
  hold: WorkdayHoldCode | null;
  reason: string;
};

export type WorkdayTransitionDecision =
  | { allowed: true; from: WorkdayStep; to: WorkdayStep; reason: string }
  | {
      allowed: false;
      from: WorkdayStep;
      to: WorkdayStep;
      hold: WorkdayTransitionHoldCode;
      reason: string;
    };

/** True only for the exact job's saved apply URL or a declared descendant step. */
export function isWorkdayBetMGMApplicationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === WORKDAY_BETMGM_ORIGIN &&
      (parsed.pathname === WORKDAY_BETMGM_JOB_PATH ||
        parsed.pathname.startsWith(WORKDAY_BETMGM_JOB_PATH + '/'))
    );
  } catch {
    return false;
  }
}

function scopeFor(origin: string, pathname: string): WorkdayScope {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' || parsed.origin !== WORKDAY_BETMGM_ORIGIN) return 'OUT_OF_SCOPE';
  } catch {
    return 'OUT_OF_SCOPE';
  }
  if (pathname === WORKDAY_BETMGM_CONFIRMATION_PATH) return 'CONFIRMATION';
  if (pathname === WORKDAY_BETMGM_JOB_PATH || pathname.startsWith(WORKDAY_BETMGM_JOB_PATH + '/')) {
    return 'APPLICATION';
  }
  return 'OUT_OF_SCOPE';
}

function stepFromHeading(headingText: string | undefined): WorkdayStep | null {
  if (!headingText) return null;
  const text = headingText.replace(/\s+/g, ' ').trim();
  if (/^my information\b/i.test(text)) return 'MY_INFORMATION';
  if (/^my experience\b/i.test(text)) return 'MY_EXPERIENCE';
  if (/^application questions\b/i.test(text)) return 'APPLICATION_QUESTIONS';
  if (/^voluntary disclosures?\b/i.test(text)) return 'VOLUNTARY_DISCLOSURES';
  if (/^review\b/i.test(text)) return 'REVIEW';
  return null;
}

function stepFromSignals(input: WorkdayPageSignals): WorkdayStep | null {
  if (
    input.hasAccountEmailInput &&
    (input.hasPasswordInput || input.hasCreateAccountSubmit || input.hasSignInSubmit)
  ) {
    return 'ACCOUNT_GATE';
  }
  if (input.hasCreateAccountSubmit || input.hasSignInSubmit) return 'ACCOUNT_GATE';
  if (input.hasSubmitControl) return 'REVIEW';
  if (input.hasResumeFileInput && input.hasNextControl) return 'MY_EXPERIENCE';
  return null;
}

export function nextWorkdayStep(step: WorkdayStep): WorkdayStep | null {
  // Review has no automated next step: Submit is operator-only. Confirmation is terminal.
  if (step === 'REVIEW' || step === 'CONFIRMATION') return null;
  const index = WORKDAY_STEPS.indexOf(step);
  if (index < 0 || index >= WORKDAY_STEPS.length - 1) return null;
  return WORKDAY_STEPS[index + 1];
}

/**
 * Deterministic classification of one observed Workday page.
 * Conflicting heading/control signals hold instead of guessing.
 */
export function classifyWorkdayTraversal(input: WorkdayPageSignals): WorkdayClassification {
  const scope = scopeFor(input.origin, input.pathname);
  if (scope === 'OUT_OF_SCOPE') {
    return {
      scope,
      step: null,
      title: 'Out of scope',
      nextStep: null,
      automatedAdvanceAllowed: false,
      hold: 'OUT_OF_SCOPE',
      reason: 'Origin, job or path outside the exact BetMGM Workday scope.',
    };
  }
  if (scope === 'CONFIRMATION' || input.hasThankYouMessage) {
    return {
      scope: 'CONFIRMATION',
      step: 'CONFIRMATION',
      title: WORKDAY_STEP_TITLES.CONFIRMATION,
      nextStep: null,
      automatedAdvanceAllowed: false,
      hold: null,
      reason: 'Employer confirmation observed; reconcile submission evidence instead of advancing.',
    };
  }
  const headingStep = stepFromHeading(input.headingText);
  const signalStep = stepFromSignals(input);
  if (headingStep && signalStep && headingStep !== signalStep) {
    return {
      scope,
      step: null,
      title: 'Ambiguous step',
      nextStep: null,
      automatedAdvanceAllowed: false,
      hold: 'AMBIGUOUS_STEP',
      reason: `Heading indicates ${headingStep} but controls indicate ${signalStep}.`,
    };
  }
  const step = headingStep ?? signalStep;
  if (!step) {
    return {
      scope,
      step: null,
      title: 'Unknown step',
      nextStep: null,
      automatedAdvanceAllowed: false,
      hold: 'UNKNOWN_STEP',
      reason: 'No known Workday step heading or control anchor was observed.',
    };
  }
  if (input.challengeVisible) {
    return {
      scope,
      step,
      title: WORKDAY_STEP_TITLES[step],
      nextStep: nextWorkdayStep(step),
      automatedAdvanceAllowed: false,
      hold: 'CHALLENGE_REQUIRES_OPERATOR',
      reason: 'CAPTCHA, MFA or verification code is visible; the operator must complete it.',
    };
  }
  const next = nextWorkdayStep(step);
  return {
    scope,
    step,
    title: WORKDAY_STEP_TITLES[step],
    nextStep: next,
    automatedAdvanceAllowed: step !== 'REVIEW' && step !== 'CONFIRMATION',
    hold: null,
    reason: step === 'REVIEW'
      ? 'Review step reached; final Submit is operator-only.'
      : `Observed ${step}; next allowed step is ${next}.`,
  };
}

/** Deterministic advance gate: only the next declared step, never past Review. */
export function decideWorkdayTransition(
  from: WorkdayStep,
  to: WorkdayStep,
): WorkdayTransitionDecision {
  if (from === 'REVIEW') {
    return {
      allowed: false,
      from,
      to,
      hold: 'OPERATOR_SUBMIT_REQUIRED',
      reason: 'Submit is operator-only on the Review step.',
    };
  }
  if (from === 'CONFIRMATION') {
    return {
      allowed: false,
      from,
      to,
      hold: 'ALREADY_CONFIRMED',
      reason: 'Application is already on the confirmation path.',
    };
  }
  const expected = nextWorkdayStep(from);
  if (expected !== to) {
    return {
      allowed: false,
      from,
      to,
      hold: 'STEP_ORDER_VIOLATION',
      reason: `Only ${expected} may follow ${from}.`,
    };
  }
  return { allowed: true, from, to, reason: `Ordered transition ${from} -> ${to}.` };
}
