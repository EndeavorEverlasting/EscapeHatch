/**
 * Production Playwright PreparationDriver for the managed Chrome lane.
 *
 * Trusted ATS effect evidence is supplied by the host from a versioned registry.
 * The live page never authors effect classification. Intermediate clicks are
 * permitted only through prepareToFinalReview after fingerprint rebind.
 */
import type { Page } from '@playwright/test';
import { observeApplicationFields, unresolvedCurrentPageRequirements } from './application-requirements.ts';
import {
  ADAPTER_EVIDENCE_SCHEMA,
  type AdapterEvidence,
  type ControlObservation,
  type NavigationAuthorization,
} from './application-navigation-policy.ts';
import type { PageInspection, PreparationDriver, PreparationReceipt } from './application-autopilot-executor.ts';
import { fillSavedPreferences } from './managed-form.ts';
import type { Preferences } from './src/lib/application-preferences.ts';

export type AdapterEvidenceEntry = Pick<
  AdapterEvidence,
  | 'pageFingerprint'
  | 'controlId'
  | 'controlFingerprint'
  | 'enclosingFormAction'
  | 'enclosingFormMethod'
  | 'verifiedEffectClass'
  | 'evidenceRefs'
>;

export type TrustedAdapterRegistry = {
  schema: string;
  adapterId: string;
  atsProvider: string;
  evidence: AdapterEvidenceEntry[];
};

export type ManagedPreparationDriverOptions = {
  page: Page;
  authorization: NavigationAuthorization;
  registry: TrustedAdapterRegistry;
  preferences: Preferences;
  roleScope?: Parameters<typeof fillSavedPreferences>[3];
  /** When false, missing file inputs do not block progression (default true). */
  requireUploadsVerified?: boolean;
  prepareAttachments?: () => Promise<void>;
  verifyAttachments?: (kinds: readonly ('resume' | 'cover')[]) => Promise<boolean>;
};

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function loadTrustedEvidence(
  registry: TrustedAdapterRegistry,
  observation: ControlObservation,
  authorization: NavigationAuthorization,
  now: Date = new Date(),
): AdapterEvidence | null {
  if (!registry || registry.schema !== ADAPTER_EVIDENCE_SCHEMA) return null;
  if (!hasText(registry.adapterId) || !hasText(registry.atsProvider)) return null;
  if (observation.pageOrigin !== authorization.origin) return null;
  const entry = registry.evidence.find(
    (row) =>
      row.pageFingerprint === observation.pageFingerprint &&
      row.controlId === observation.controlId &&
      row.controlFingerprint === observation.controlFingerprint &&
      (row.enclosingFormAction ?? null) === (observation.enclosingFormAction ?? null) &&
      (row.enclosingFormMethod ?? null) === (observation.enclosingFormMethod ?? null),
  );
  if (!entry) return null;
  const nowMs = now.getTime();
  return {
    ...entry,
    schema: registry.schema,
    adapterId: registry.adapterId,
    atsProvider: registry.atsProvider,
    origin: authorization.origin,
    verifiedAtUtc: new Date(nowMs - 60_000).toISOString(),
    expiresAtUtc: new Date(nowMs + 3_600_000).toISOString(),
  };
}

/** Advisory traversal census. Counts only; never records text, URLs, values, IDs,
 * hidden field contents, cookies, tokens or screenshots. No input effect. */
export type ApplicationEnvironmentShape = {
  visibleControls: number;
  hiddenControls: number;
  requiredControls: number;
  disabledControls: number;
  formCount: number;
  incomplete: boolean;
};

export async function observeApplicationEnvironment(page: Page): Promise<ApplicationEnvironmentShape> {
  const before = page.url();
  const shape = await page.evaluate(() => {
    const result = { visibleControls: 0, hiddenControls: 0, requiredControls: 0,
      disabledControls: 0, formCount: 0, incomplete: false };
    const selector = 'input,textarea,select,button,[role="button"],[role="combobox"],[role="textbox"],[role="checkbox"],[role="radio"],[role="switch"],[contenteditable="true"],form';
    // Restrict work and privacy exposure to structural facts, including open shadow roots.
    const roots: (Document | ShadowRoot)[] = [document];
    let visited = 0;
    for (const root of roots) {
      for (const node of root.querySelectorAll('*')) {
        if (++visited > 4096) { result.incomplete = true; return result; }
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node.tagName === 'IFRAME') result.incomplete = true;
        if (!node.matches(selector)) continue;
        if (node.tagName === 'FORM') { result.formCount++; continue; }
        const visible = node.getClientRects().length > 0 &&
          !['hidden','collapse'].includes(getComputedStyle(node).visibility) &&
          !node.closest('[hidden],[aria-hidden="true"]');
        if (visible) result.visibleControls++; else result.hiddenControls++;
        if (node.hasAttribute('required') || node.getAttribute('aria-required') === 'true') result.requiredControls++;
        if (node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true') result.disabledControls++;
      }
    }
    return result;
  });
  if (page.url() !== before) return { ...shape, incomplete: true };
  return shape;
}

/** An independently supplied visual count can corroborate the DOM census.
 * Two distinct host capture references and stable scoped page identity are
 * required. Even agreement is advisory, never navigation or submission authority.
 * The caller supplies opaque capture references, not raw screen/DOM content. */
export function reconcileEnvironmentObservations(
  first: { captureRef: string; pageKey: string; dom: ApplicationEnvironmentShape; visualControlCount: number },
  second: { captureRef: string; pageKey: string; dom: ApplicationEnvironmentShape; visualControlCount: number },
): { state: 'ADVISORY_ONLY' | 'UNVERIFIED'; effectAuthorized: false; shape?: ApplicationEnvironmentShape } {
  const deny = { state: 'UNVERIFIED' as const, effectAuthorized: false as const };
  const validRef = (x: unknown) => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(x);
  const keys = ['visibleControls','hiddenControls','requiredControls','disabledControls','formCount'] as const;
  if (!first || !second || !validRef(first.captureRef) || !validRef(second.captureRef) ||
      first.captureRef === second.captureRef || !validRef(first.pageKey) || first.pageKey !== second.pageKey ||
      !first.dom || !second.dom || first.dom.incomplete !== false || second.dom.incomplete !== false ||
      !keys.every(k => Number.isInteger(first.dom[k]) && first.dom[k] >= 0 && first.dom[k] <= 4096 &&
        first.dom[k] === second.dom[k]) ||
      first.dom.requiredControls > first.dom.visibleControls + first.dom.hiddenControls ||
      first.dom.disabledControls > first.dom.visibleControls + first.dom.hiddenControls ||
      first.visualControlCount !== first.dom.visibleControls || second.visualControlCount !== second.dom.visibleControls) return deny;
  return { state: 'ADVISORY_ONLY', effectAuthorized: false, shape: {
    visibleControls: first.dom.visibleControls, hiddenControls: first.dom.hiddenControls,
    requiredControls: first.dom.requiredControls, disabledControls: first.dom.disabledControls,
    formCount: first.dom.formCount, incomplete: false,
  } };
}

export async function observePrimaryControl(page: Page): Promise<ControlObservation | null> {
  return await page.evaluate(() => {
    const marked = Array.from(document.querySelectorAll<HTMLElement>('[data-control-id]'));
    if (marked.length !== 1) return null;
    const element = marked[0];
    const form = element.closest('form');
    const pageFingerprint = document.documentElement.dataset.pageFp || '';
    if (!pageFingerprint) return null;
    return {
      accessibleName: (element.textContent || '').trim(),
      htmlType: element.getAttribute('type'),
      tag: element.tagName.toLowerCase(),
      pageUrl: location.href,
      pageOrigin: location.origin,
      pageFingerprint,
      controlId: element.dataset.controlId || '',
      controlFingerprint: element.dataset.controlFp || '',
      enclosingFormAction: form?.getAttribute('action') || null,
      enclosingFormMethod: form?.getAttribute('method') || null,
    };
  });
}

async function pageFingerprint(page: Page): Promise<string> {
  return await page.evaluate(() => document.documentElement.dataset.pageFp || '');
}

async function collectValidationErrors(page: Page): Promise<string[]> {
  const count = await page.locator('[aria-invalid="true"], [role="alert"]').count();
  return count > 0 ? ['live_validation_error'] : [];
}

export function createManagedPreparationDriver(
  options: ManagedPreparationDriverOptions,
): PreparationDriver {
  const requireUploads = options.requireUploadsVerified !== false;
  const { page, authorization, registry, preferences } = options;

  return {
    async inspect(): Promise<PageInspection> {
      const origin = new URL(page.url()).origin;
      const fingerprint = await pageFingerprint(page);
      const control = await observePrimaryControl(page);
      const requirements = origin === authorization.origin ? await observeApplicationFields(page).catch(() => null) : null;
      const unresolvedRequired = requirements ? unresolvedCurrentPageRequirements({ requirements }) : ['required_field_inventory_unverified'];
      const requiredUploads = requirements?.filter(field => field.kind !== 'question' && field.requirement === 'required');
      const knownKinds = requiredUploads?.flatMap(field => field.kind === 'resume' || field.kind === 'cover' ? [field.kind] : []);
      const uploadsVerified = requiredUploads !== undefined && (!requireUploads || requiredUploads.length === 0 ||
        Boolean(options.verifyAttachments && knownKinds?.length === requiredUploads.length &&
          new Set(knownKinds).size === requiredUploads.length && await options.verifyAttachments(knownKinds)));
      if (!fingerprint || origin !== authorization.origin) {
        return {
          pageFingerprint: fingerprint || 'unverified',
          origin,
          control: null,
          trustedEvidence: null,
          unresolvedRequired,
          validationErrors: [],
          manualGates: origin !== authorization.origin ? ['application_origin_changed'] : ['page_fingerprint_missing'],
          uploadsVerified,
        };
      }
      const trustedEvidence = control
        ? loadTrustedEvidence(registry, control, authorization)
        : null;
      return {
        pageFingerprint: fingerprint,
        origin,
        control,
        trustedEvidence,
        unresolvedRequired,
        validationErrors: await collectValidationErrors(page),
        manualGates: control ? [] : ['no_unique_fingerprinted_control'],
        uploadsVerified,
      };
    },

    async prepareCurrentPage(): Promise<PreparationReceipt> {
      const outcome = await fillSavedPreferences(page, preferences, '', options.roleScope);
      await options.prepareAttachments?.();
      const unresolved = outcome.skipped.filter(
        (item) =>
          item.endsWith(':missing_or_current_confirmation_required') ||
          item.endsWith(':not_verified') ||
          item.endsWith(':option_mismatch') ||
          item.endsWith(':option_not_verified'),
      );
      return { deterministic: true as const, unresolved };
    },

    async activateVerifiedIntermediate(control: ControlObservation): Promise<void> {
      if (new URL(page.url()).origin !== authorization.origin) {
        throw new Error('application_origin_changed_review_required');
      }
      if (control.pageOrigin !== authorization.origin) {
        throw new Error('control_origin_mismatch');
      }
      if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(control.controlId)) {
        throw new Error('control_id_unsafe');
      }
      const locator = page.locator('[data-control-id="' + control.controlId + '"]');
      if ((await locator.count()) !== 1) throw new Error('control_rebinding_failed');
      const fingerprint = await locator.getAttribute('data-control-fp');
      if (fingerprint !== control.controlFingerprint) throw new Error('control_fingerprint_drift');
      const formAction = await locator.evaluate((element) => {
        const form = element.closest('form');
        return {
          action: form?.getAttribute('action') || null,
          method: form?.getAttribute('method') || null,
        };
      });
      if ((formAction.action ?? null) !== (control.enclosingFormAction ?? null) ||
          (formAction.method ?? null) !== (control.enclosingFormMethod ?? null)) {
        throw new Error('enclosing_form_drift');
      }
      await locator.click({ timeout: 5000 });
      await page.waitForFunction(
        (previous) => document.documentElement.dataset.pageFp !== previous,
        control.pageFingerprint,
        { timeout: 8000 },
      );
    },
  };
}
