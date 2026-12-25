/**
 * Operator-local employer-account credential vault — password-manager-agnostic.
 *
 * Each entry is encrypted with AES-256-GCM under a random 32-byte vault key.
 * On Windows the vault key is protected with the operator's DPAPI CurrentUser
 * scope; a raw key file exists only for non-Windows hosts and synthetic tests.
 * Passwords never enter responses, receipts, logs or repository files.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { userDataRoot } from './user-data.ts';
import { preferWindowsDpapi, protectWithDpapi, unprotectWithDpapi } from './private-sync-keystore.ts';

export const CREDENTIAL_VAULT_SCHEMA = 'escapehatch/operator-credential-vault/v1';
const ENTRY_AAD_SCHEMA = 'escapehatch/operator-credential-vault/v1/entry';
const KEY_FILE = 'credential-vault.key';
const KEY_FILE_DPAPI = 'credential-vault.key.dpapi';
const VAULT_FILE = 'credential-vault.v1.json';
const MAX_ENTRIES = 500;
const MAX_FILE = 1024 * 1024;
const hex32 = /^[a-f0-9]{32}$/;
const b64urlLength = (value: string, min: number, max: number) => {
  if (typeof value !== 'string' || value.length < min || value.length > max || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error('INVALID_VAULT_ENTRY');
  }
  return Buffer.from(value, 'base64url');
};

export function isStrongEmployerPassword(value: string): boolean {
  return typeof value === 'string' && value.length >= 12 && value.length <= 64 &&
    /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value) &&
    !/\s/.test(value);
}

/** Satisfies the common Workday rule: upper, lower, digit, special, 8+ chars. */
export function generateEmployerPassword(length = 20): string {
  if (!Number.isInteger(length) || length < 14 || length > 64) throw new Error('INVALID_PASSWORD_LENGTH');
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const special = '!@#$%^&*-_=+?';
  const all = lower + upper + digits + special;
  const pick = (set: string) => set[randomBytes(1)[0] % set.length];
  const chars = [pick(lower), pick(upper), pick(digits), pick(special)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBytes(1)[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const password = chars.join('');
  if (!isStrongEmployerPassword(password)) throw new Error('PASSWORD_GENERATION_FAILED');
  return password;
}

export function credentialVaultPaths(dataHome: string = userDataRoot()) {
  const root = path.resolve(dataHome);
  return { root, raw: path.join(root, KEY_FILE), dpapi: path.join(root, KEY_FILE_DPAPI), vault: path.join(root, VAULT_FILE) };
}

type VaultKey = { key: Buffer; backend: 'windows-dpapi' | 'file-prototype' };

async function writeAtomic(file: string, bytes: Buffer | string) {
  const temp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function loadOrCreateVaultKey(dataHome: string): Promise<VaultKey> {
  const p = credentialVaultPaths(dataHome);
  await fs.mkdir(p.root, { recursive: true, mode: 0o700 });
  try {
    const blob = await fs.readFile(p.dpapi);
    if (blob.length < 16 || blob.length > 4096) throw new Error('INVALID_VAULT_KEY_BLOB');
    const key = await unprotectWithDpapi(blob);
    if (key.length !== 32) throw new Error('INVALID_VAULT_KEY');
    return { key, backend: 'windows-dpapi' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (preferWindowsDpapi()) {
    const key = randomBytes(32);
    await writeAtomic(p.dpapi, await protectWithDpapi(key));
    return { key, backend: 'windows-dpapi' };
  }
  try {
    const raw = await fs.readFile(p.raw);
    if (raw.length !== 32) throw new Error('INVALID_VAULT_KEY');
    return { key: raw, backend: 'file-prototype' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const key = randomBytes(32);
  await writeAtomic(p.raw, key);
  return { key, backend: 'file-prototype' };
}

type SealedCredential = {
  id: string;
  origin: string;
  accountKey: string;
  accountHint: string;
  label: string;
  createdAt: string;
  updatedAt: string;
  nonce: string;
  ciphertext: string;
  tag: string;
};
type VaultFile = { schema: typeof CREDENTIAL_VAULT_SCHEMA; vaultId: string; entries: SealedCredential[] };

const vaultIdForKey = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 32);
const accountKeyFor = (origin: string, account: string) =>
  createHash('sha256').update(origin.toLowerCase() + '\n' + account.trim().toLowerCase()).digest('hex').slice(0, 32);

function maskAccount(account: string): string {
  const [local, domain] = account.trim().split('@');
  if (!local || !domain) return 'account';
  return `${local.slice(0, 1)}***@${domain}`;
}

function entryKey(key: Buffer, vaultId: string, id: string): Buffer {
  return Buffer.from(hkdfSync('sha256', key, Buffer.from(vaultId, 'hex'),
    Buffer.from('escapehatch/operator-credential-vault/v1/entry/' + id), 32));
}

function entryAad(entry: Omit<SealedCredential, 'nonce' | 'ciphertext' | 'tag'>): Buffer {
  return Buffer.from(JSON.stringify([ENTRY_AAD_SCHEMA, entry.id, entry.origin, entry.accountKey, entry.createdAt, entry.updatedAt]));
}

function validateVault(input: unknown): VaultFile {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_CREDENTIAL_VAULT');
  const vault = input as Partial<VaultFile>;
  if (vault.schema !== CREDENTIAL_VAULT_SCHEMA || typeof vault.vaultId !== 'string' || !hex32.test(vault.vaultId) ||
      !Array.isArray(vault.entries) || vault.entries.length > MAX_ENTRIES || Object.keys(vault).length !== 3) {
    throw new Error('INVALID_CREDENTIAL_VAULT');
  }
  for (const entry of vault.entries) {
    if (!entry || typeof entry !== 'object' || !/^[a-f0-9]{32}$/.test(entry.id) ||
        typeof entry.origin !== 'string' || !entry.origin || typeof entry.accountKey !== 'string' || !hex32.test(entry.accountKey) ||
        typeof entry.nonce !== 'string' || typeof entry.ciphertext !== 'string' || typeof entry.tag !== 'string') {
      throw new Error('INVALID_VAULT_ENTRY');
    }
    b64urlLength(entry.nonce, 16, 24); b64urlLength(entry.tag, 20, 32); b64urlLength(entry.ciphertext, 20, MAX_FILE);
  }
  return vault as VaultFile;
}

async function readVaultFile(dataHome: string): Promise<VaultFile | null> {
  const p = credentialVaultPaths(dataHome);
  try {
    const stat = await fs.stat(p.vault);
    if (stat.size > MAX_FILE) throw new Error('CREDENTIAL_VAULT_OVERSIZED');
    return validateVault(JSON.parse(await fs.readFile(p.vault, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeVaultFile(dataHome: string, vault: VaultFile) {
  await writeAtomic(credentialVaultPaths(dataHome).vault, JSON.stringify(vault));
}

function sealEntry(key: Buffer, vaultId: string, base: Omit<SealedCredential, 'nonce' | 'ciphertext' | 'tag'>, password: string): SealedCredential {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', entryKey(key, vaultId, base.id), nonce);
  cipher.setAAD(entryAad(base));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify({ password }), 'utf8'), cipher.final()]);
  return { ...base, nonce: nonce.toString('base64url'), ciphertext: ciphertext.toString('base64url'), tag: cipher.getAuthTag().toString('base64url') };
}

function openEntry(key: Buffer, vaultId: string, entry: SealedCredential): string {
  try {
    const decipher = createDecipheriv('aes-256-gcm', entryKey(key, vaultId, entry.id), b64urlLength(entry.nonce, 16, 24));
    decipher.setAAD(entryAad({ id: entry.id, origin: entry.origin, accountKey: entry.accountKey, accountHint: entry.accountHint, label: entry.label, createdAt: entry.createdAt, updatedAt: entry.updatedAt }));
    decipher.setAuthTag(b64urlLength(entry.tag, 20, 32));
    const plaintext = Buffer.concat([decipher.update(b64urlLength(entry.ciphertext, 20, MAX_FILE)), decipher.final()]);
    const parsed = JSON.parse(plaintext.toString('utf8')) as { password?: unknown };
    if (typeof parsed.password !== 'string' || !isStrongEmployerPassword(parsed.password)) throw new Error('INVALID_VAULT_SECRET');
    return parsed.password;
  } catch (error) {
    if ((error as Error).message === 'INVALID_VAULT_SECRET') throw error;
    throw new Error('CREDENTIAL_VAULT_AUTHENTICATION_FAILED');
  }
}

/** Creates or reuses one generated password for this exact employer origin and account. */
export async function ensureEmployerCredential(input: {
  origin: string; account: string; label?: string; dataHome?: string;
}): Promise<{ created: boolean; id: string; password: string }> {
  const origin = new URL(input.origin).origin;
  if (new URL(origin).protocol !== 'https:') throw new Error('HTTPS_ORIGIN_REQUIRED');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.account.trim())) throw new Error('ACCOUNT_EMAIL_INVALID');
  const dataHome = input.dataHome || userDataRoot();
  const { key } = await loadOrCreateVaultKey(dataHome);
  const vaultId = vaultIdForKey(key);
  const vault = (await readVaultFile(dataHome)) || { schema: CREDENTIAL_VAULT_SCHEMA, vaultId, entries: [] } as VaultFile;
  if (vault.vaultId !== vaultId) throw new Error('CREDENTIAL_VAULT_KEY_MISMATCH');
  const accountKey = accountKeyFor(origin, input.account);
  const existing = vault.entries.find(entry => entry.origin === origin && entry.accountKey === accountKey);
  if (existing) return { created: false, id: existing.id, password: openEntry(key, vaultId, existing) };
  if (vault.entries.length >= MAX_ENTRIES) throw new Error('CREDENTIAL_VAULT_FULL');
  const now = new Date().toISOString();
  const password = generateEmployerPassword();
  const base = {
    id: randomBytes(16).toString('hex'), origin, accountKey, accountHint: maskAccount(input.account),
    label: (input.label || '').slice(0, 80), createdAt: now, updatedAt: now,
  };
  vault.entries.push(sealEntry(key, vaultId, base, password));
  await writeVaultFile(dataHome, vault);
  return { created: true, id: base.id, password };
}

/** Operator-visible metadata only. Never returns ciphertext, account key or password. */
export async function credentialVaultMetadata(dataHome: string = userDataRoot()) {
  const vault = await readVaultFile(dataHome);
  if (!vault) return { schema: CREDENTIAL_VAULT_SCHEMA, count: 0, entries: [] as Array<{ id: string; origin: string; accountHint: string; label: string; createdAt: string; updatedAt: string }> };
  return {
    schema: CREDENTIAL_VAULT_SCHEMA,
    count: vault.entries.length,
    entries: vault.entries.map(entry => ({ id: entry.id, origin: entry.origin, accountHint: entry.accountHint,
      label: entry.label, createdAt: entry.createdAt, updatedAt: entry.updatedAt })),
  };
}

export async function employerCredentialExists(dataHome: string | undefined, origin: string, account: string): Promise<boolean> {
  const vault = await readVaultFile(dataHome || userDataRoot());
  if (!vault) return false;
  const accountKey = accountKeyFor(new URL(origin).origin, account);
  return vault.entries.some(entry => entry.origin === new URL(origin).origin && entry.accountKey === accountKey);
}

/** Read-only account-form inspection for the decision model. */
export async function inspectAccountCredentialForm(page: Page) {
  const passwordInputs = page.locator('input[type="password"]');
  let visiblePasswordInputs = 0;
  let emptyPasswordInputs = 0;
  const count = await passwordInputs.count();
  for (let i = 0; i < count; i++) {
    const input = passwordInputs.nth(i);
    if (!(await input.isVisible().catch(() => false)) || !(await input.isEnabled().catch(() => false))) continue;
    visiblePasswordInputs++;
    if ((await input.inputValue().catch(() => 'x')) === '') emptyPasswordInputs++;
  }
  const terms = page.locator('input[type="checkbox"][data-automation-id="createAccountCheckbox"]');
  const createAccountTermsVisible = await terms.count() === 1 && await terms.first().isVisible().catch(() => false);
  // Workday's data-automation-id="noCaptchaWrapper" wraps the normal submit
  // button and is not a challenge. Detect only real CAPTCHA iframes or OTP inputs.
  const challenge = page.locator('iframe[title*="reCAPTCHA" i], iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], input[data-automation-id="verificationCode"], input[autocomplete="one-time-code"]');
  let challengeVisible = false;
  const challengeCount = await challenge.count();
  for (let i = 0; i < challengeCount; i++) {
    if (await challenge.nth(i).isVisible().catch(() => false)) { challengeVisible = true; break; }
  }
  return { visiblePasswordInputs, emptyPasswordInputs, createAccountTermsVisible, challengeVisible };
}

/**
 * Fill only empty visible email/password fields on the exact bound origin.
 * Returns field labels only. Never returns, logs or snapshots the secret.
 */
export async function fillEmployerAccountCredential(page: Page, input: {
  origin: string; accountEmail: string; password: string;
}): Promise<string[]> {
  if (new URL(page.url()).origin !== new URL(input.origin).origin) throw new Error('CREDENTIAL_ORIGIN_MISMATCH');
  if (!isStrongEmployerPassword(input.password)) throw new Error('WEAK_EMPLOYER_PASSWORD');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.accountEmail.trim())) throw new Error('ACCOUNT_EMAIL_INVALID');
  const filled: string[] = [];
  const email = page.locator('input[data-automation-id="email"]');
  if (await email.count() === 1 && await email.isVisible().catch(() => false) && await email.isEnabled().catch(() => false) &&
      (await email.inputValue()) === '') {
    await email.fill(input.accountEmail.trim());
    filled.push('email');
  }
  const passwordInputs = page.locator('input[type="password"]');
  const count = await passwordInputs.count();
  let passwordFilled = 0;
  for (let i = 0; i < count; i++) {
    const input_ = passwordInputs.nth(i);
    if (!(await input_.isVisible().catch(() => false)) || !(await input_.isEnabled().catch(() => false))) continue;
    if ((await input_.inputValue()) !== '') continue;
    await input_.fill(input.password);
    const automationId = await input_.getAttribute('data-automation-id').catch(() => null);
    filled.push(automationId || (passwordFilled === 0 ? 'password' : 'verifyPassword'));
    passwordFilled++;
  }
  if (passwordFilled === 0) throw new Error('PASSWORD_FIELD_UNAVAILABLE');
  return filled;
}
