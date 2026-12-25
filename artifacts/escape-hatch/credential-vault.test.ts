import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { decideEmployerAccountGate, type AccountGateObservation } from './employer-account-lifecycle.ts';
import { fillSavedPreferences } from './managed-form.ts';
import { emptyPreferences } from './src/lib/application-preferences.ts';
import {
  credentialVaultMetadata, credentialVaultPaths, employerCredentialExists, ensureEmployerCredential,
  fillEmployerAccountCredential, generateEmployerPassword, inspectAccountCredentialForm, isStrongEmployerPassword,
} from './credential-vault.ts';

const origin = 'https://betmgminc.wd5.myworkdayjobs.com';
const account = 'synthetic.candidate@example.test';
const observation: AccountGateObservation = {
  operatorAuthorized: true, applicationBound: true, boundOrigin: origin, pageOrigin: origin,
  accountEmail: account, createAccount: true, createAccountTermsVisible: true, operatorAuthorizedAccountTerms: true,
  passwordManagerAvailable: false, vaultCredentialExists: false, visiblePasswordInputs: 2, emptyPasswordInputs: 2,
  challengeVisible: false,
};

test('account gate decision model holds before any credential when authority, scope or challenge is not met', () => {
  const hold = (patch: Partial<AccountGateObservation>) =>
    decideEmployerAccountGate({ ...observation, ...patch })[0];
  assert.deepEqual(hold({ operatorAuthorized: false }), { step: 'HOLD', code: 'OPERATOR_NOT_AUTHORIZED' });
  assert.deepEqual(hold({ applicationBound: false }), { step: 'HOLD', code: 'APPLICATION_NOT_BOUND' });
  assert.deepEqual(hold({ pageOrigin: 'https://acme.wd5.myworkdayjobs.com' }), { step: 'HOLD', code: 'ORIGIN_MISMATCH' });
  assert.deepEqual(hold({ challengeVisible: true }), { step: 'HOLD', code: 'CHALLENGE_REQUIRES_OPERATOR' });
  assert.deepEqual(hold({ accountEmail: '  ' }), { step: 'HOLD', code: 'ACCOUNT_EMAIL_MISSING' });
  assert.deepEqual(hold({ operatorAuthorizedAccountTerms: false }), { step: 'HOLD', code: 'CREATE_ACCOUNT_CONSENT_REQUIRED' });
  assert.deepEqual(hold({ emptyPasswordInputs: 0 }), { step: 'HOLD', code: 'PASSWORD_FIELD_UNAVAILABLE' });
});

test('account gate prefers the operator password manager and falls back to the encrypted vault', () => {
  assert.deepEqual(decideEmployerAccountGate({ ...observation, operatorAuthorizedAccountTerms: false, createAccountTermsVisible: false }),
    [{ step: 'ENSURE_VAULT_CREDENTIAL', createIfMissing: true }, { step: 'FILL_ACCOUNT_FORM', source: 'OPERATOR_VAULT' }]);
  assert.deepEqual(decideEmployerAccountGate({ ...observation, vaultCredentialExists: true }),
    [{ step: 'ENSURE_VAULT_CREDENTIAL', createIfMissing: false }, { step: 'FILL_ACCOUNT_FORM', source: 'OPERATOR_VAULT' }]);
  assert.deepEqual(decideEmployerAccountGate({ ...observation, passwordManagerAvailable: true, passwordManagerProvider: 'NordPass' }),
    [{ step: 'USE_PASSWORD_MANAGER', provider: 'NordPass' }, { step: 'FILL_ACCOUNT_FORM', source: 'PASSWORD_MANAGER' }]);
});

test('generated employer passwords meet the Workday rule and stay unique', () => {
  const first = generateEmployerPassword();
  const second = generateEmployerPassword();
  assert.equal(first.length, 20);
  assert.ok(isStrongEmployerPassword(first));
  assert.ok(isStrongEmployerPassword(second));
  assert.notEqual(first, second);
  assert.throws(() => generateEmployerPassword(8), /INVALID_PASSWORD_LENGTH/);
  for (const weak of ['short1!A', 'alllowercase1!', 'ALLUPPERCASE1!', 'NoDigitsHere!', 'NoSpecial12345', 'Has Space 123!A']) {
    assert.equal(isStrongEmployerPassword(weak), false);
  }
});

test('operator credential vault encrypts at rest, reuses one password and rejects tampering', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-credential-vault-'));
  const previous = process.env.ESCAPEHATCH_SYNC_KEY_BACKEND;
  process.env.ESCAPEHATCH_SYNC_KEY_BACKEND = 'file';
  try {
    assert.equal(await employerCredentialExists(root, origin, account), false);
    const created = await ensureEmployerCredential({ origin, account, label: 'BetMGM', dataHome: root });
    assert.equal(created.created, true);
    assert.ok(isStrongEmployerPassword(created.password));
    const reused = await ensureEmployerCredential({ origin, account, label: 'BetMGM', dataHome: root });
    assert.equal(reused.created, false);
    assert.equal(reused.password, created.password);
    assert.equal(reused.id, created.id);
    assert.equal(await employerCredentialExists(root, origin, account), true);
    const raw = await fs.readFile(credentialVaultPaths(root).vault, 'utf8');
    assert.ok(!raw.includes(created.password), 'vault file must not contain the plaintext password');
    assert.ok(!raw.includes(account), 'vault file must not contain the plaintext account email');
    const metadata = await credentialVaultMetadata(root);
    assert.equal(metadata.count, 1);
    assert.deepEqual(Object.keys(metadata.entries[0]).sort(), ['accountHint', 'createdAt', 'id', 'label', 'origin', 'updatedAt']);
    assert.ok(!JSON.stringify(metadata).includes(created.password));
    const tampered = JSON.parse(raw);
    tampered.entries[0].ciphertext = Buffer.from('x'.repeat(40)).toString('base64url');
    await fs.writeFile(credentialVaultPaths(root).vault, JSON.stringify(tampered));
    await assert.rejects(ensureEmployerCredential({ origin, account, label: 'BetMGM', dataHome: root }), /CREDENTIAL_VAULT_AUTHENTICATION_FAILED/);
  } finally {
    if (previous === undefined) delete process.env.ESCAPEHATCH_SYNC_KEY_BACKEND;
    else process.env.ESCAPEHATCH_SYNC_KEY_BACKEND = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('account credential fill writes only the exact origin password form and leaves the bot trap empty', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eh-credential-fill-'));
  const previous = process.env.ESCAPEHATCH_SYNC_KEY_BACKEND;
  process.env.ESCAPEHATCH_SYNC_KEY_BACKEND = 'file';
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  try {
    await page.route('https://betmgminc.wd5.myworkdayjobs.com/**', route => route.fulfill({ contentType: 'text/html', body: `
      <main><form>
        <label>Email<input data-automation-id="email" type="text"></label>
        <label>Password<input data-automation-id="password" type="password"></label>
        <label>Verify New Password<input data-automation-id="verifyPassword" type="password"></label>
        <input type="checkbox" data-automation-id="createAccountCheckbox">
        <input type="text" data-automation-id="beecatcher">
        <div data-automation-id="noCaptchaWrapper"><button type="submit" data-automation-id="createAccountSubmitButton">Create Account</button></div>
      </form></main>` }));
    await page.goto(origin + '/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply/applyManually');
    const form = await inspectAccountCredentialForm(page);
    assert.deepEqual(form, { visiblePasswordInputs: 2, emptyPasswordInputs: 2, createAccountTermsVisible: true, challengeVisible: false });
    const credential = await ensureEmployerCredential({ origin, account, dataHome: root });
    const filled = await fillEmployerAccountCredential(page, { origin, accountEmail: account, password: credential.password });
    assert.deepEqual(filled, ['email', 'password', 'verifyPassword']);
    assert.equal(await page.locator('input[data-automation-id="email"]').inputValue(), account);
    assert.equal(await page.locator('input[data-automation-id="password"]').inputValue(), credential.password);
    assert.equal(await page.locator('input[data-automation-id="verifyPassword"]').inputValue(), credential.password);
    assert.equal(await page.locator('input[data-automation-id="beecatcher"]').inputValue(), '');
    assert.ok(!filled.join(',').includes(credential.password));
    await assert.rejects(fillEmployerAccountCredential(page, { origin: 'https://other.wd5.myworkdayjobs.com', accountEmail: account, password: credential.password }), /CREDENTIAL_ORIGIN_MISMATCH/);
    await assert.rejects(fillEmployerAccountCredential(page, { origin, accountEmail: account, password: credential.password }), /PASSWORD_FIELD_UNAVAILABLE/);
  } finally {
    await browser.close();
    if (previous === undefined) delete process.env.ESCAPEHATCH_SYNC_KEY_BACKEND;
    else process.env.ESCAPEHATCH_SYNC_KEY_BACKEND = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('preference fill skips the Workday beecatcher bot trap and still fills a real website field', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <label>Website<input id="real-website" type="url"></label>
      <label>Enter website. This input is for robots only, do not enter if you're human.<input id="trap" data-automation-id="beecatcher" type="text"></label>`);
    const preferences = emptyPreferences();
    preferences.preferences['identity.website'] = { scope: 'profile_preference', value: 'https://portfolio.example.test', source: 'user', updated_at: preferences.exported_at };
    const result = await fillSavedPreferences(page, preferences, 'BetMGM');
    assert.equal(await page.locator('#real-website').inputValue(), 'https://portfolio.example.test');
    assert.ok(result.filled.includes('identity.website'));
    assert.equal(await page.locator('#trap').inputValue(), '');
  } finally { await browser.close(); }
});
