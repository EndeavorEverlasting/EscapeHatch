import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { fillEmployerAccountCredential } from './credential-vault.ts';
import {
  classifyWorkdayLoginHandoff,
  decideWorkdaySubmissionRecovery,
} from './workday-submission-session.ts';

const applicationUrl = 'https://betmgminc.wd5.myworkdayjobs.com/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply';
const observedLoginUrl = 'https://betmgminc.wd5.myworkdayjobs.com/en-US/BetMGM/login?redirect=%2Fen-US%2FBetMGM%2FjobTasks%2Fcompleted%2Fapplication';
const loginRoute = 'https://betmgminc.wd5.myworkdayjobs.com/en-US/BetMGM/login';

test('the observed expired-session Submit redirect is a bound sign-in handoff, never a confirmation', () => {
  const handoff = classifyWorkdayLoginHandoff(observedLoginUrl, applicationUrl);
  assert.deepEqual(handoff, {
    applicable: true, bound: true, redirectPath: '/en-US/BetMGM/jobTasks/completed/application',
    reason: 'Workday sign-in handoff for the bound application.',
  });
  const decision = decideWorkdaySubmissionRecovery({
    loginHandoff: handoff, pageKind: 'LOGIN', accountSubmission: 'UNKNOWN',
  });
  assert.equal(decision.action, 'OPERATOR_SIGN_IN');
  assert.equal(decision.code, 'WORKDAY_SIGN_IN_REQUIRED');
  assert.equal(decision.operatorSubmitReady, false);
  assert.equal(decision.armListenerAllowed, false);
});

test('login handoff rejects other redirect targets, other origins, and missing redirect state', () => {
  for (const url of [
    loginRoute,
    loginRoute + '?redirect=%2Fen-US%2FBetMGM%2Fjob%2FOther_JR1%2Fapply',
    loginRoute + '?redirect=https%3A%2F%2Fexample.test%2FjobTasks%2Fcompleted%2Fapplication',
    loginRoute + '?redirect=%2Fen-US%2FBetMGM%2FjobTasks%2Fcompleted%2Fapplication%3Fnext%3D1',
    loginRoute + '?redirect=%2Fen-US%2FBetMGM%2FjobTasks%2Fcompleted%2Fapplication&redirect=%2Fen-US%2FBetMGM%2Flogin',
  ]) {
    const handoff = classifyWorkdayLoginHandoff(url, applicationUrl);
    assert.equal(handoff.applicable, true, url);
    assert.equal(handoff.bound, false, url);
    const decision = decideWorkdaySubmissionRecovery({
      loginHandoff: handoff, pageKind: 'LOGIN', accountSubmission: 'UNKNOWN',
    });
    assert.equal(decision.action, 'HOLD', url);
    assert.equal(decision.code, 'LOGIN_REDIRECT_OUT_OF_SCOPE', url);
  }
  assert.equal(classifyWorkdayLoginHandoff(loginRoute, 'https://other.wd5.myworkdayjobs.com/en-US/BetMGM/job/x/apply').applicable, false);
  assert.equal(classifyWorkdayLoginHandoff(applicationUrl, applicationUrl).applicable, false);
});

test('signed-in recovery never resubmits an already-submitted account and repopulates only an editable application', () => {
  const handoff = classifyWorkdayLoginHandoff(applicationUrl, applicationUrl);
  const draft = decideWorkdaySubmissionRecovery({ loginHandoff: handoff, pageKind: 'APPLICATION', accountSubmission: 'DRAFT' });
  assert.equal(draft.action, 'AUTO_POPULATE_AND_ARM');
  assert.equal(draft.operatorSubmitReady, true);
  assert.equal(draft.armListenerAllowed, true);

  const submitted = decideWorkdaySubmissionRecovery({
    loginHandoff: handoff, pageKind: 'APPLICATION', accountSubmission: 'SUBMITTED_VERIFIED',
  });
  assert.equal(submitted.action, 'RECONCILE_EXISTING_SUBMISSION');
  assert.equal(submitted.operatorSubmitReady, false);
  assert.equal(submitted.armListenerAllowed, false);

  const unverifiedConfirmation = decideWorkdaySubmissionRecovery({
    loginHandoff: handoff, pageKind: 'CONFIRMATION', accountSubmission: 'UNKNOWN',
  });
  assert.equal(unverifiedConfirmation.action, 'VERIFY_ACCOUNT_STATE');
  assert.equal(unverifiedConfirmation.operatorSubmitReady, false);
  assert.equal(unverifiedConfirmation.armListenerAllowed, false);

  const verifiedConfirmation = decideWorkdaySubmissionRecovery({
    loginHandoff: handoff, pageKind: 'CONFIRMATION', accountSubmission: 'SUBMITTED_VERIFIED',
  });
  assert.equal(verifiedConfirmation.action, 'RECONCILE_EXISTING_SUBMISSION');

  const otherPage = decideWorkdaySubmissionRecovery({ loginHandoff: handoff, pageKind: 'OTHER', accountSubmission: 'DRAFT' });
  assert.equal(otherPage.action, 'HOLD');
});

test('the account gate fills only the empty sign-in email and password fields on the bound login page', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://betmgminc.wd5.myworkdayjobs.com/**', route =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><h1>Sign In</h1><label>Email Address<input data-automation-id="email"></label><label>Password<input type="password"></label><button data-automation-id="signInSubmitButton">Sign In</button></body></html>',
      }));
    const page = await context.newPage();
    await page.goto(observedLoginUrl);
    const filled = await fillEmployerAccountCredential(page, {
      origin: 'https://betmgminc.wd5.myworkdayjobs.com',
      accountEmail: 'synthetic@example.test',
      password: 'Synthetic-Passw0rd!Aa',
    });
    assert.deepEqual(filled, ['email', 'password']);
    assert.equal(await page.locator('input[data-automation-id="email"]').inputValue(), 'synthetic@example.test');
    assert.equal(await page.locator('input[type="password"]').inputValue(), 'Synthetic-Passw0rd!Aa');
  } finally { await browser.close(); }
});
