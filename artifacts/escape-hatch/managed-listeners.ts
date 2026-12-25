import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { updatePreferences } from './preference-file.ts';
import { installAnswerMemory, mergeCapturedAnswer, mergeQuestionCatalog, readReviewedAnswerSnapshot, scanQuestionCatalog } from './managed-answer-memory.ts';
import { syncReviewedApplicationAnswers } from './reviewed-application-answers.ts';
import { installManagedSubmissionObserver, type LeverAttemptEvent, type ManagedSubmissionReceipt } from './managed-submission-observer.ts';
import { parseSubmissionEvidence, type SubmissionEvidence } from './src/lib/submission-reconciliation.ts';
import { userDataRoot, legacyPrivateRoots } from './user-data.ts';

export type ListenerScope = { opportunityId: string; applicationUrl: string; opportunityUrl?: string; employerName: string };
export const submissionReceiptFile = () => path.join(userDataRoot(), 'managed-submission-receipts.json');

export async function readSubmissionReceipts(file = submissionReceiptFile()): Promise<SubmissionEvidence[]> {
  try {
    if ((await fs.stat(file)).size > 2 * 1024 * 1024) throw new Error('Receipt store oversized.');
    const bytes = await fs.readFile(file);
    if (bytes.length > 2 * 1024 * 1024) throw new Error('Receipt store oversized.');
    const data = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(data) || data.length > 1000 || data.some(value => !parseSubmissionEvidence(value))) {
      throw new Error('Invalid receipt store');
    }
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('Submission receipts unavailable; existing evidence preserved.');
  }
}

/**
 * Append one evidence receipt without modifying any existing receipt object.
 * Used by the operator-evidence reconcile step; keeps old receipts and their
 * extra provenance fields intact. Idempotent for an identical attempt id.
 */
export async function appendSubmissionReceiptFile(file: string, input: unknown): Promise<{ added: boolean; receipt: SubmissionEvidence }> {
  const receipt = parseSubmissionEvidence(input);
  if (!receipt) throw new Error('INVALID_RECEIPT');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const lock = new DatabaseSync(file + '.lock.sqlite');
  let acquired = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    try { lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE'); acquired = true; break; }
    catch (error) {
      if (attempt === 19 || !/busy|locked/i.test(String(error))) { lock.close(); throw new Error('Submission receipt store busy; recovery review required.'); }
      await new Promise(resolve => setTimeout(resolve, 30 * (attempt + 1)));
    }
  }
  if (!acquired) { lock.close(); throw new Error('Submission receipt store busy; recovery review required.'); }
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    let current: unknown[] = [];
    try {
      if ((await fs.stat(file)).size > 2 * 1024 * 1024) throw new Error('Receipt store oversized.');
      const bytes = await fs.readFile(file);
      if (bytes.length > 2 * 1024 * 1024) throw new Error('Receipt store oversized.');
      const data = JSON.parse(bytes.toString('utf8'));
      if (!Array.isArray(data) || data.length > 1000 || data.some(value => !parseSubmissionEvidence(value))) throw new Error('Invalid receipt store');
      current = data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const existingRaw = current.find(value => parseSubmissionEvidence(value)?.attemptId === receipt.attemptId);
    if (existingRaw !== undefined) {
      const existing = parseSubmissionEvidence(existingRaw)!;
      if (JSON.stringify(existing) !== JSON.stringify(receipt)) throw new Error('RECEIPT_CONFLICT');
      return { added: false, receipt: existing };
    }
    if (current.length >= 1000) throw new Error('Submission receipt archive full.');
    await fs.writeFile(temporary, JSON.stringify([...current, receipt]), { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
    return { added: true, receipt };
  } finally {
    try { await fs.rm(temporary, { force: true }); }
    finally { try { lock.exec('ROLLBACK'); } finally { lock.close(); } }
  }
}

/** Recover receipts without moving legacy evidence or replacing a newer stable store. */
export async function migrateSubmissionReceipts(destination = submissionReceiptFile(), roots = legacyPrivateRoots()) {
  try { await fs.access(destination); return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const records = new Map<string, SubmissionEvidence>();
  for (const root of [...new Set(roots)]) {
    const file = path.join(root, 'managed-submission-receipts.json');
    if (path.resolve(file) === path.resolve(destination)) continue;
    for (const receipt of await readSubmissionReceipts(file)) {
      const previous = records.get(receipt.attemptId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(receipt)) throw new Error('Conflicting legacy submission receipts need review. Existing evidence preserved.');
      records.set(receipt.attemptId, receipt);
    }
  }
  if (!records.size) return;
  if (records.size > 1000) throw new Error('Submission receipt archive needs review. Existing evidence preserved.');
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try { await fs.writeFile(destination, JSON.stringify([...records.values()]), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
}

export type SubmissionAdapter = {
  submitSelector: string;
  expectedSubmitText?: string;
  acceptAnySubmitLabel?: boolean;
  successSelector: string;
  confirmationPaths: string[];
  continuationPathPrefixes?: string[];
  /** Canonical saved apply URL when the bound live step is a descendant of it. */
  scopeApplicationUrl?: string;
};

/** Exact BetMGM Workday job on its Workday tenant; no other job, tenant or host. */
export const BETMGM_WORKDAY_APPLY_URL = 'https://betmgminc.wd5.myworkdayjobs.com/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply';

/** Exact hosted Lever scope; no arbitrary same-origin job or suffix matching. */
export function submissionAdapter(applicationUrl: string): SubmissionAdapter {
  const url = new URL(applicationUrl);
  // Workday moves the same job from /apply to /apply/applyManually and further
  // /apply steps. Bind only this exact tenant, job and apply subtree. Labels
  // change per step (Create Account, Save and Continue, Submit), so the exact
  // data-automation-id controls are the host-owned selector.
  if (url.protocol === 'https:' && url.origin === 'https://betmgminc.wd5.myworkdayjobs.com' &&
      (url.pathname === '/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply' ||
       url.pathname.startsWith('/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply/'))) {
    return {
      submitSelector: 'button[data-automation-id="createAccountSubmitButton"], button[data-automation-id="signInSubmitButton"], button[data-automation-id="bottom-navigation-next-button"], button[data-automation-id="pageFooterNextButton"], button[data-automation-id="pageFooterSubmitButton"], button[data-automation-id="submitButton"]',
      acceptAnySubmitLabel: true,
      successSelector: '[data-automation-id="thankYouMessage"], [data-automation-id="applicationSubmitted"], main h1, main h2, main [role="status"], main [role="alert"]',
      confirmationPaths: ['/en-US/BetMGM/jobTasks/completed/application'],
      continuationPathPrefixes: ['/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply/'],
      scopeApplicationUrl: BETMGM_WORKDAY_APPLY_URL,
    };
  }
  // HiringPlatform forms use a job/stage/locale path and native form submits.
  // Posting UUID routes cannot grant this adapter; bind the observed form first.
  if (url.protocol === 'https:' && /^[a-z0-9-]+\.hiringplatform\.com$/i.test(url.hostname) &&
      (/^\/\d+-[a-z0-9-]+\/\d+\/[a-z]{2}(?:-[a-z]{2})?\/?$/i.test(url.pathname) ||
       /^\/questionnaires\/\d+\/people\/[a-z0-9_-]+\/?$/i.test(url.pathname))) {
    return {
      submitSelector: '#question-page-form button[type="submit"], #question-page-form input[type="submit"]',
      acceptAnySubmitLabel: true,
      successSelector: '#tw-app [role="status"], #tw-app [role="alert"], #tw-app h1, #tw-app h2, #tw-app #question-page-form :is(h3,h4,h5,h6), #tw-app .alert-success',
      confirmationPaths: [],
      continuationPathPrefixes: [url.pathname.replace(/\/$/, '') + '/'],
    };
  }
  if (url.protocol === 'https:' && url.hostname === 'jobs.lever.co' && /^\/[^/]+\/[a-f0-9-]{36}\/apply\/?$/i.test(url.pathname)) {
    const base = url.pathname.replace(/\/apply\/?$/, '');
    return { submitSelector: '#btn-submit', successSelector: '.application-confirmation h1, .application-confirmation h2, .application-confirmation p, .application-confirmation, .content h1, .content h2', confirmationPaths: [base + '/thanks'] };
  }
  // Broadcastwell's inline career application may have multiple steps, each
  // using "Submit", "Next", or another label. Labels are NOT finality evidence.
  // Only this exact job path and its descendants may continue the same listener.
  if (url.protocol === 'https:' && ['broadcastwell.com', 'www.broadcastwell.com'].includes(url.hostname) &&
      url.pathname === '/careers/ai-automation-engineer') {
    return {
      submitSelector: 'form button[type="submit"], form button:not([type]), form input[type="submit"]',
      acceptAnySubmitLabel: true,
      successSelector: '[role="status"], [role="alert"], .application-success, .form-success, [data-submission-success], main h1, main h2',
      confirmationPaths: [],
      continuationPathPrefixes: ['/careers/ai-automation-engineer/'],
    };
  }
  return { submitSelector: '#root button', successSelector: '#root h1, #root h2, #root [role="status"], #root [role="alert"], #root div', confirmationPaths: [] };
}

export class ManagedListeners {
  // Bump when the submission adapter changes so a hot-reloaded runtime replaces
  // a stale cached collector instead of arming with old selectors.
  readonly implementationVersion = 10;
  private leverAttempt: ((event: LeverAttemptEvent) => void) | null = null;
  private page: Page | null = null;
  private stopMemory: (() => Promise<void>) | null = null;
  private observer: Awaited<ReturnType<typeof installManagedSubmissionObserver>> | null = null;
  private serial: Promise<void> = Promise.resolve();
  private generation = 0;
  private savedAnswers = 0;
  private error = '';
  private recording = true;
  private scope: ListenerScope | null = null;
  private receiptsPath: string;
  private preferencesPath?: string;
  private recoverLegacy: boolean;
  private onReceipt?: (receipt: ManagedSubmissionReceipt) => Promise<unknown>;
  constructor(receiptsPath = submissionReceiptFile(), preferencesPath?: string, onReceipt?: (receipt: ManagedSubmissionReceipt) => Promise<unknown>) {
    this.receiptsPath = receiptsPath;
    this.preferencesPath = preferencesPath;
    this.recoverLegacy = receiptsPath === submissionReceiptFile() && !process.env.ESCAPEHATCH_DATA_HOME;
    this.onReceipt = onReceipt;
  }

  async attach(page: Page, scope: ListenerScope, recording = true) {
    await this.dispose();
    this.scope = scope;
    this.page = page;
    this.savedAnswers = 0;
    this.error = '';
    this.recording = recording;
    const generation = this.generation;
    this.stopMemory = await installAnswerMemory(page, event => {
      if (!this.recording || generation !== this.generation) return;
      this.serial = this.serial.then(async () => {
        let saved = false;
        await updatePreferences(current => {
          const next = mergeCapturedAnswer(current, event);
          saved = next !== current;
          return next;
        }, this.preferencesPath);
        if (saved) this.savedAnswers++;
      }).catch(() => { this.error = 'Could not save an answer. Existing saved answers were preserved.'; });
    }, scope.employerName);
    const adapter = submissionAdapter(scope.applicationUrl);
    this.observer = await installManagedSubmissionObserver(page, {
      opportunityId: scope.opportunityId,
      sessionId: 'managed-' + randomUUID(),
      applicationUrl: adapter.scopeApplicationUrl ?? scope.applicationUrl,
      opportunityUrl: scope.opportunityUrl,
      ...adapter,
      onLeverAttempt: event => {
        if (generation !== this.generation || !this.leverAttempt) return;
        try { this.leverAttempt(event); }
        catch { this.error = 'Could not save the application attempt update. Check the existing employer tab before retrying.'; }
      },
      onChange: snapshot => {
        if (!snapshot.receipt || generation !== this.generation) return;
        const receipt = snapshot.receipt;
        this.serial = this.serial.then(async () => {
          if (this.recoverLegacy) await migrateSubmissionReceipts(this.receiptsPath);
          const directory = path.dirname(this.receiptsPath);
          await fs.mkdir(directory, { recursive: true });
          const lock = new DatabaseSync(this.receiptsPath + '.lock.sqlite');
          // Never drop an observed employer receipt on a transient concurrent
          // writer. SQLite holds the cross-process lock, async backoff permits
          // the owner to complete filesystem I/O before we retry.
          let acquired = false;
          for (let attempt = 0; attempt < 20; attempt++) {
            try { lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE'); acquired = true; break; }
            catch (error) {
              if (attempt === 19 || !/busy|locked/i.test(String(error))) { lock.close(); throw new Error('Submission receipt store busy; recovery review required.'); }
              await new Promise(resolve => setTimeout(resolve, 30 * (attempt + 1)));
            }
          }
          if (!acquired) { lock.close(); throw new Error('Submission receipt store busy; recovery review required.'); }
          const temporary = this.receiptsPath + '.' + randomUUID() + '.tmp';
          try {
            const current = await readSubmissionReceipts(this.receiptsPath);
            if (!current.some(item => item.attemptId === receipt.attemptId)) {
              if (current.length >= 1000) throw new Error('Submission receipt archive full.');
              await fs.writeFile(temporary, JSON.stringify([...current, receipt]), { flag: 'wx', mode: 0o600 });
              await fs.rename(temporary, this.receiptsPath);
            }
          } finally { try { await fs.rm(temporary, { force: true }); } finally { try { lock.exec('ROLLBACK'); } finally { lock.close(); } } }
          // Durable evidence precedes provider reconciliation; replay can recover
          // a process interruption between these two independently proven steps.
          try { await this.onReceipt?.(receipt); }
          catch { this.error = 'Employer confirmation saved; tracker synchronization is pending retry.'; }
        }).catch(() => { this.error = 'Submission was observed but its receipt could not be saved. Queue status remains unverified.'; });
      },
    });
    return this.status();
  }

  async arm() {
    try { if (!this.observer) throw new Error('No bound submission observer.'); if ((await this.observer.arm()).state === 'ARMED') this.error = ''; }
    catch { this.error = 'Submission tracking could not arm on this page. Review the current application before trying again.'; }
    return this.status();
  }
  async disarm() { await this.observer?.disarm(); return this.status(); }
  async refresh() {
    if (!this.observer || typeof this.observer.refresh !== 'function') {
      throw new Error('This legacy observer cannot replay its confirmation scan. Preserve evidence; do not resubmit.');
    }
    await this.observer.refresh();
    return this.status();
  }
  async setRecording(enabled: boolean) { this.recording = enabled; return this.status(); }
  trackLeverAttempt(onEvent: (event: LeverAttemptEvent) => void) {
    this.leverAttempt = onEvent;
  }
  isBoundTo(page: Page, opportunityId: string) {
    return this.page === page && this.scope?.opportunityId === opportunityId;
  }
  async captureReviewedAnswers(page: Page, opportunityId: string) {
    const status = await this.status();
    if (!status.recordingAnswers || status.submission?.state !== 'ARMED' || status.error ||
        !this.scope || !this.isBoundTo(page, opportunityId) || page.url() !== this.scope.applicationUrl) {
      throw new Error('Start answer recording and arm the submission listener on the existing application.');
    }
    const answers = await readReviewedAnswerSnapshot(page, this.scope.applicationUrl);
    const receipt = await syncReviewedApplicationAnswers(answers, {
      opportunityId, url: this.scope.opportunityUrl || this.scope.applicationUrl, employerName: this.scope.employerName,
    }, this.preferencesPath, () => {
      if (page.url() !== this.scope?.applicationUrl) throw new Error('REVIEWED_APPLICATION_CHANGED');
    });
    this.savedAnswers += receipt.updated;
    return receipt;
  }
  async catalog(page: Page) {
    const catalog = await scanQuestionCatalog(page);
    this.serial = this.serial.then(async () => {
      await updatePreferences(current => mergeQuestionCatalog(current, catalog), this.preferencesPath);
    }).catch(() => { this.error = 'New question discovery could not be saved.'; });
    await this.serial;
    return catalog;
  }
  async status() {
    await this.serial;
    if (this.recoverLegacy) await migrateSubmissionReceipts(this.receiptsPath);
    return { recordingAnswers: this.recording && !!this.stopMemory, savedAnswers: this.savedAnswers,
      submission: this.observer?.snapshot() || null, opportunityId: this.scope?.opportunityId || '', error: this.error,
      receipts: await readSubmissionReceipts(this.receiptsPath) };
  }
  async dispose() {
    await this.stopMemory?.();
    await this.observer?.dispose();
    await this.serial;
    this.generation++;
    this.stopMemory = null;
    this.observer = null;
    this.scope = null;
    this.page = null;
    this.leverAttempt = null;
  }
}
