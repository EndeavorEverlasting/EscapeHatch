/**
 * Employer account-gate decision model — deterministic lifecycle code.
 *
 * Philosophy: non-deterministic reasoning (operator and agent judgement) writes
 * the decision model once. Deterministic code then executes the repeatable
 * lifecycle the same way every time. This module is pure: no browser, no
 * filesystem, no secrets. Browser work stays in capability adapters.
 */

export type AccountGateHoldCode =
  | 'OPERATOR_NOT_AUTHORIZED'
  | 'APPLICATION_NOT_BOUND'
  | 'ORIGIN_MISMATCH'
  | 'CHALLENGE_REQUIRES_OPERATOR'
  | 'ACCOUNT_EMAIL_MISSING'
  | 'CREATE_ACCOUNT_CONSENT_REQUIRED'
  | 'PASSWORD_FIELD_UNAVAILABLE';

export type AccountGateStep =
  | { step: 'HOLD'; code: AccountGateHoldCode }
  | { step: 'USE_PASSWORD_MANAGER'; provider: string }
  | { step: 'ENSURE_VAULT_CREDENTIAL'; createIfMissing: boolean }
  | { step: 'FILL_ACCOUNT_FORM'; source: 'PASSWORD_MANAGER' | 'OPERATOR_VAULT' };

export type AccountGateObservation = {
  /** Operator explicitly authorized this account-creation run. */
  operatorAuthorized: boolean;
  /** Live page belongs to the selected saved application. */
  applicationBound: boolean;
  boundOrigin: string;
  pageOrigin: string;
  accountEmail: string;
  createAccount: boolean;
  createAccountTermsVisible: boolean;
  /** Operator explicitly authorized the account terms checkbox in this run. */
  operatorAuthorizedAccountTerms: boolean;
  passwordManagerAvailable: boolean;
  passwordManagerProvider?: string;
  vaultCredentialExists: boolean;
  visiblePasswordInputs: number;
  emptyPasswordInputs: number;
  /** Visible CAPTCHA, MFA or verification-code challenge. */
  challengeVisible: boolean;
};

/**
 * Ordered deterministic steps for one observed employer account form.
 * Every hold stops before any credential is generated, stored or filled.
 */
export function decideEmployerAccountGate(input: AccountGateObservation): AccountGateStep[] {
  if (!input.operatorAuthorized) return [{ step: 'HOLD', code: 'OPERATOR_NOT_AUTHORIZED' }];
  if (!input.applicationBound) return [{ step: 'HOLD', code: 'APPLICATION_NOT_BOUND' }];
  if (input.boundOrigin !== input.pageOrigin) return [{ step: 'HOLD', code: 'ORIGIN_MISMATCH' }];
  if (input.challengeVisible) return [{ step: 'HOLD', code: 'CHALLENGE_REQUIRES_OPERATOR' }];
  if (!input.accountEmail.trim()) return [{ step: 'HOLD', code: 'ACCOUNT_EMAIL_MISSING' }];
  if (input.createAccount && input.createAccountTermsVisible && !input.operatorAuthorizedAccountTerms) {
    return [{ step: 'HOLD', code: 'CREATE_ACCOUNT_CONSENT_REQUIRED' }];
  }
  if (input.emptyPasswordInputs < 1) return [{ step: 'HOLD', code: 'PASSWORD_FIELD_UNAVAILABLE' }];
  if (input.passwordManagerAvailable) {
    return [
      { step: 'USE_PASSWORD_MANAGER', provider: input.passwordManagerProvider || 'operator-password-manager' },
      { step: 'FILL_ACCOUNT_FORM', source: 'PASSWORD_MANAGER' },
    ];
  }
  return [
    { step: 'ENSURE_VAULT_CREDENTIAL', createIfMissing: !input.vaultCredentialExists },
    { step: 'FILL_ACCOUNT_FORM', source: 'OPERATOR_VAULT' },
  ];
}
