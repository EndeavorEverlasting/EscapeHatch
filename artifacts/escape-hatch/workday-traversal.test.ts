import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  WORKDAY_BETMGM_CONFIRMATION_PATH,
  WORKDAY_BETMGM_JOB_PATH,
  WORKDAY_BETMGM_ORIGIN,
  WORKDAY_CONTROLS,
  WORKDAY_STEPS,
  classifyWorkdayTraversal,
  decideWorkdayTransition,
  isWorkdayBetMGMApplicationUrl,
  nextWorkdayStep,
  type WorkdayPageSignals,
  type WorkdayStep,
} from './workday-traversal.ts';
import { submissionAdapter } from './managed-listeners.ts';

const APPLY = WORKDAY_BETMGM_ORIGIN + WORKDAY_BETMGM_JOB_PATH;
const APPLY_MANUALLY = APPLY + '/applyManually';

function signals(overrides: Partial<WorkdayPageSignals> = {}): WorkdayPageSignals {
  return {
    origin: WORKDAY_BETMGM_ORIGIN,
    pathname: WORKDAY_BETMGM_JOB_PATH + '/applyManually',
    headingText: '',
    hasAccountEmailInput: false,
    hasPasswordInput: false,
    hasCreateAccountSubmit: false,
    hasSignInSubmit: false,
    hasResumeFileInput: false,
    hasNextControl: false,
    hasSubmitControl: false,
    hasThankYouMessage: false,
    challengeVisible: false,
    ...overrides,
  };
}

test('exact Workday BetMGM scope only', () => {
  assert.equal(isWorkdayBetMGMApplicationUrl(APPLY), true);
  assert.equal(isWorkdayBetMGMApplicationUrl(APPLY_MANUALLY), true);
  assert.equal(isWorkdayBetMGMApplicationUrl(APPLY.replace('https:', 'http:')), false);
  assert.equal(isWorkdayBetMGMApplicationUrl(APPLY.replace('betmgminc.wd5', 'other.wd5')), false);
  assert.equal(
    isWorkdayBetMGMApplicationUrl(APPLY.replace('Project-Manager_JR100818', 'Project-Manager_JR999999')),
    false,
  );
  assert.equal(isWorkdayBetMGMApplicationUrl('not a url'), false);
});

test('out-of-scope pages hold', () => {
  const result = classifyWorkdayTraversal(
    signals({ pathname: '/en-US/BetMGM/job/Other/Other_JR1/apply', headingText: 'My Information' }),
  );
  assert.equal(result.scope, 'OUT_OF_SCOPE');
  assert.equal(result.hold, 'OUT_OF_SCOPE');
  assert.equal(result.automatedAdvanceAllowed, false);
});

test('account gate classifies from controls and not from noCaptchaWrapper', () => {
  const result = classifyWorkdayTraversal(
    signals({
      hasAccountEmailInput: true,
      hasPasswordInput: true,
      hasCreateAccountSubmit: true,
      challengeVisible: false,
    }),
  );
  assert.equal(result.step, 'ACCOUNT_GATE');
  assert.equal(result.nextStep, 'MY_INFORMATION');
  assert.equal(result.hold, null);
  assert.equal(result.automatedAdvanceAllowed, true);
  assert.ok(WORKDAY_CONTROLS.noCaptchaWrapper.includes('noCaptchaWrapper'));
  assert.notEqual(WORKDAY_CONTROLS.noCaptchaWrapper, WORKDAY_CONTROLS.botTrap);
});

test('each observed step classifies by heading and controls', () => {
  const rows: Array<[WorkdayStep, Partial<WorkdayPageSignals>]> = [
    ['MY_INFORMATION', { headingText: 'My Information', hasNextControl: true }],
    ['MY_EXPERIENCE', { headingText: 'My Experience', hasResumeFileInput: true, hasNextControl: true }],
    ['APPLICATION_QUESTIONS', { headingText: 'Application Questions', hasNextControl: true }],
    ['VOLUNTARY_DISCLOSURES', { headingText: 'Voluntary Disclosures', hasNextControl: true }],
    ['REVIEW', { headingText: 'Review', hasSubmitControl: true }],
  ];
  for (const [step, overrides] of rows) {
    const result = classifyWorkdayTraversal(signals(overrides));
    assert.equal(result.step, step, step);
    assert.equal(result.hold, null, step);
    assert.equal(result.automatedAdvanceAllowed, step !== 'REVIEW', step);
  }
});

test('review step never allows an automated advance', () => {
  const result = classifyWorkdayTraversal(signals({ headingText: 'Review', hasSubmitControl: true }));
  assert.equal(result.step, 'REVIEW');
  assert.equal(result.nextStep, null);
  assert.equal(result.automatedAdvanceAllowed, false);
  const blocked = decideWorkdayTransition('REVIEW', 'CONFIRMATION');
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.hold, 'OPERATOR_SUBMIT_REQUIRED');
});

test('confirmation path or thank-you message classifies as confirmation', () => {
  const byPath = classifyWorkdayTraversal(signals({ pathname: WORKDAY_BETMGM_CONFIRMATION_PATH }));
  assert.equal(byPath.scope, 'CONFIRMATION');
  assert.equal(byPath.step, 'CONFIRMATION');
  assert.equal(byPath.automatedAdvanceAllowed, false);
  assert.equal(byPath.hold, null);
  const byMessage = classifyWorkdayTraversal(signals({ hasThankYouMessage: true }));
  assert.equal(byMessage.step, 'CONFIRMATION');
});

test('unknown and conflicting steps hold instead of guessing', () => {
  const unknown = classifyWorkdayTraversal(signals({ hasNextControl: true }));
  assert.equal(unknown.step, null);
  assert.equal(unknown.hold, 'UNKNOWN_STEP');
  const ambiguous = classifyWorkdayTraversal(
    signals({ headingText: 'My Information', hasResumeFileInput: true, hasNextControl: true }),
  );
  assert.equal(ambiguous.step, null);
  assert.equal(ambiguous.hold, 'AMBIGUOUS_STEP');
});

test('visible challenge holds for the operator and blocks advance', () => {
  const result = classifyWorkdayTraversal(
    signals({
      hasAccountEmailInput: true,
      hasPasswordInput: true,
      hasCreateAccountSubmit: true,
      challengeVisible: true,
    }),
  );
  assert.equal(result.step, 'ACCOUNT_GATE');
  assert.equal(result.hold, 'CHALLENGE_REQUIRES_OPERATOR');
  assert.equal(result.automatedAdvanceAllowed, false);
});

test('ordered transitions only advance one declared step at a time', () => {
  for (let index = 0; index < WORKDAY_STEPS.length - 2; index += 1) {
    const from = WORKDAY_STEPS[index];
    const to = WORKDAY_STEPS[index + 1];
    assert.equal(nextWorkdayStep(from), to);
    assert.equal(decideWorkdayTransition(from, to).allowed, true, `${from} -> ${to}`);
  }
  const skip = decideWorkdayTransition('ACCOUNT_GATE', 'MY_EXPERIENCE');
  assert.equal(skip.allowed, false);
  if (!skip.allowed) assert.equal(skip.hold, 'STEP_ORDER_VIOLATION');
  const back = decideWorkdayTransition('REVIEW', 'VOLUNTARY_DISCLOSURES');
  assert.equal(back.allowed, false);
  const confirmed = decideWorkdayTransition('CONFIRMATION', 'REVIEW');
  assert.equal(confirmed.allowed, false);
  if (!confirmed.allowed) assert.equal(confirmed.hold, 'ALREADY_CONFIRMED');
});

test('model parity with the live submission adapter and reconciliation document', async () => {
  const adapter = submissionAdapter(APPLY);
  assert.equal(adapter.scopeApplicationUrl, APPLY);
  assert.deepEqual(adapter.confirmationPaths, [WORKDAY_BETMGM_CONFIRMATION_PATH]);
  assert.ok(adapter.submitSelector.includes(WORKDAY_CONTROLS.submit));
  assert.ok(adapter.submitSelector.includes('createAccountSubmitButton'));
  assert.ok(adapter.acceptAnySubmitLabel);
  assert.deepEqual(adapter.continuationPathPrefixes, [WORKDAY_BETMGM_JOB_PATH + '/']);

  const doc = await fs.readFile(
    new URL('../../docs/agent/WORKDAY_BETMGM_TRAVERSAL_RECONCILIATION_2026-12-25.md', import.meta.url),
    'utf8',
  );
  for (const step of WORKDAY_STEPS) assert.ok(doc.includes(step), `document names ${step}`);
  assert.ok(doc.includes('pageFooterSubmitButton'));
  assert.ok(doc.includes('Submit'));
});
