import { PROFILE_KEY, ANSWERS_KEY, APPLICATIONS_KEY, emptyProfile, parseProfileStorage, parseAnswersStorage, parseApplicationsStorage, type Profile } from './storage.ts';
import { ASSIST_KEY, ASSIST_ANSWERS_KEY, parseAssistProfile, parseAssistAnswers } from './assist-contract.ts';
import { JOURNEY_RESUME_KEY, parseJourneyResume, type JourneyResume } from './application-journey-projection.ts';
import { SOURCE_BINDINGS_KEY, parseSourceBindings } from './source-bridge.ts';
import { reconcileSubmissionReceipts } from './submission-reconciliation.ts';
import { checkOwnerBoundary } from './context-owner-boundary.ts';
import { INTERVIEW_KEY, parseInterviewBank, belongsTo } from './interview-practice.ts';

export const WORKSPACE_SCHEMA = 'escapehatch-local-workspace/v1';
export const workspaceParsers = {
  [PROFILE_KEY]: parseProfileStorage,
  [ANSWERS_KEY]: parseAnswersStorage,
  [APPLICATIONS_KEY]: parseApplicationsStorage,
  [ASSIST_KEY]: parseAssistProfile,
  [ASSIST_ANSWERS_KEY]: parseAssistAnswers,
  [SOURCE_BINDINGS_KEY]: parseSourceBindings,
  [JOURNEY_RESUME_KEY]: parseJourneyResume,
  [INTERVIEW_KEY]: parseInterviewBank,
};
export type WorkspaceValues = Record<string, unknown>;
export type SavedWorkspace = { schema: typeof WORKSPACE_SCHEMA; values: WorkspaceValues };
export type BootstrapResponse = { managed: boolean; revision: string | null; workspace: SavedWorkspace | null; state: 'READY' | 'NEEDS_CONTEXT' | 'RECOVERY_REQUIRED'; message: string };

export function parseSavedWorkspace(value: unknown): SavedWorkspace | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (item.schema !== WORKSPACE_SCHEMA || !item.values || typeof item.values !== 'object' || Array.isArray(item.values)) return null;
  const values: WorkspaceValues = {};
  for (const [key, raw] of Object.entries(item.values)) {
    if (!Object.hasOwn(workspaceParsers, key)) return null;
    const parser = workspaceParsers[key as keyof typeof workspaceParsers];
    const parsed = parser?.(raw);
    if (parsed === null || parsed === undefined) return null;
    values[key] = parsed;
  }
  return { schema: WORKSPACE_SCHEMA, values };
}

export function hasContext(values: WorkspaceValues): boolean {
  const profile = parseProfileStorage(values[PROFILE_KEY]);
  const assist = parseAssistProfile(values[ASSIST_KEY]);
  return Boolean(parseInterviewBank(values[INTERVIEW_KEY]) || profile && Object.values(profile).some(value => value.trim()) ||
    assist && (assist.summary.trim() || Object.values(assist.contact).some(value => value.trim()) ||
      assist.links.length || assist.skills.length || assist.projects.length || assist.experience.length || assist.education.length || assist.proposals.length) ||
    [ANSWERS_KEY, APPLICATIONS_KEY, ASSIST_ANSWERS_KEY, SOURCE_BINDINGS_KEY].some(key => Array.isArray(values[key]) && (values[key] as unknown[]).length));
}

/** Only previously explicit contact answers contribute. Legal/EEO never become profile facts. */
export function profileFromPreferences(preferences: Record<string, { value: string }>): Profile {
  const profile = { ...emptyProfile };
  const fields: Partial<Record<keyof Profile, string>> = { first_name: 'first_name', last_name: 'last_name', email: 'email', phone: 'phone',
    linkedin_url: 'linkedin', street_address: 'street_address', city: 'city', region: 'region', postal_code: 'postal_code', country: 'country' };
  for (const [field, id] of Object.entries(fields)) {
    const answer = preferences['identity.' + id];
    if (answer) profile[field as keyof Profile] = answer.value;
  }
  if (profile.phone) profile.phone_authority = 'user_confirmed_primary';
  return profile;
}

export function readBrowserWorkspace(storage: Pick<Storage, 'getItem'>): SavedWorkspace {
  const values: WorkspaceValues = {};
  for (const [key, parser] of Object.entries(workspaceParsers)) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    const value: unknown = JSON.parse(raw);
    const parsed = parser(value);
    if (parsed === null) throw new Error('Existing browser data needs recovery. Nothing has been replaced.');
    values[key] = parsed;
  }
  return { schema: WORKSPACE_SCHEMA, values };
}

export function rawBrowserWorkspace(storage: Pick<Storage, 'getItem'>): Record<string, string | null> {
  return Object.fromEntries(Object.keys(workspaceParsers).map(key => [key, storage.getItem(key)]));
}

/** Merge only empty areas. Divergent nonempty copies remain intact until reviewed. */
export function reconcileWorkspace(local: SavedWorkspace, saved: SavedWorkspace): { workspace: SavedWorkspace; conflicts: string[] } {
  const ownerContext = (workspace: SavedWorkspace) => {
    const values = workspace.values;
    const assist = parseAssistProfile(values[ASSIST_KEY]);
    const dependent = Boolean(parseInterviewBank(values[INTERVIEW_KEY])) || [ANSWERS_KEY, APPLICATIONS_KEY, ASSIST_ANSWERS_KEY, SOURCE_BINDINGS_KEY]
      .some(key => Array.isArray(values[key]) && (values[key] as unknown[]).length > 0) ||
      Boolean(assist && (assist.summary.trim() || assist.links.length || assist.skills.length ||
        assist.projects.length || assist.experience.length || assist.education.length || assist.proposals.length));
    return {
      profile: parseProfileStorage(values[PROFILE_KEY]),
      assistContact: assist?.contact,
      hasContext: hasContext(values),
      hasDependentData: dependent,
    };
  };
  const localBank = parseInterviewBank(local.values[INTERVIEW_KEY]);
  const savedBank = parseInterviewBank(saved.values[INTERVIEW_KEY]);
  if (localBank && savedBank && !belongsTo(localBank, savedBank)) return { workspace: local, conflicts: ['OWNER_CONTEXT_CONFLICT'] };
  const ownerBoundary = checkOwnerBoundary(ownerContext(local), ownerContext(saved));
  const values = { ...local.values };
  const conflicts: string[] = [];
  const empty = (key: string, value: unknown) => value === undefined ||
    (key === JOURNEY_RESUME_KEY ? !(value as JourneyResume).opportunityId && !(value as JourneyResume).applicationUrl :
      key === PROFILE_KEY ? !Object.values(value as Profile).some(item => item.trim()) :
      key === ASSIST_KEY ? !hasContext({ [ASSIST_KEY]: value }) : Array.isArray(value) && !value.length);
  const same = (key: string, left: unknown, right: unknown) => {
    if (key === JOURNEY_RESUME_KEY) {
      const a = parseJourneyResume(left), b = parseJourneyResume(right);
      return Boolean(a && b && a.opportunityId === b.opportunityId && a.applicationUrl === b.applicationUrl);
    }
    if (key === ASSIST_KEY) {
      const { updatedAt: _left, ...a } = left as Record<string, unknown>;
      const { updatedAt: _right, ...b } = right as Record<string, unknown>;
      return JSON.stringify(a) === JSON.stringify(b);
    }
    if ([APPLICATIONS_KEY, ANSWERS_KEY].includes(key)) {
      const content = (items: unknown) => (items as Record<string, unknown>[])
        .map(({ updatedAt: _time, ...item }) => item).sort((a, b) => String(a.id).localeCompare(String(b.id)));
      return JSON.stringify(content(left)) === JSON.stringify(content(right));
    }
    return JSON.stringify(left) === JSON.stringify(right);
  };
  // Metadata-only snapshots carry no new applicant assertions. Preserve the
  // prior timestamp-tolerant no-op behavior, but never excuse contradictory
  // profile/assist identities, even when both copies have identical bytes.
  const keys = new Set([...Object.keys(local.values), ...Object.keys(saved.values)]);
  const contentEquivalent = [...keys].every(key =>
    Object.hasOwn(local.values, key) && Object.hasOwn(saved.values, key) &&
    same(key, local.values[key], saved.values[key]));
  if (ownerBoundary && !(ownerBoundary === 'OWNER_CONTEXT_UNVERIFIED' && contentEquivalent)) {
    return { workspace: local, conflicts: [ownerBoundary] };
  }
  for (const [key, value] of Object.entries(saved.values)) {
    if (empty(key, values[key])) values[key] = value;
    else if (!empty(key, value) && !same(key, values[key], value)) conflicts.push(key);
  }
  const profile = parseProfileStorage(values[PROFILE_KEY]);
  const assist = parseAssistProfile(values[ASSIST_KEY]);
  if (profile && assist) {
    const contact = { ...assist.contact };
    for (const key of Object.keys(profile) as (keyof Profile)[]) {
      if (!contact[key]?.trim()) contact[key] = profile[key];
    }
    values[ASSIST_KEY] = { ...assist, contact };
  }
  return { workspace: { schema: WORKSPACE_SCHEMA, values }, conflicts };
}

export function applyBrowserWorkspace(storage: Storage, workspace: SavedWorkspace, replace = false) {
  const prior = new Map<string, string | null>();
  try {
    for (const key of replace ? Object.keys(workspaceParsers) : Object.keys(workspace.values)) {
      prior.set(key, storage.getItem(key));
      if (Object.hasOwn(workspace.values, key)) storage.setItem(key, JSON.stringify(workspace.values[key]));
      else storage.removeItem(key);
    }
  } catch {
    for (const [key, raw] of prior) {
      try { if (raw === null) storage.removeItem(key); else storage.setItem(key, raw); } catch { /* report below */ }
    }
    throw new Error('Browser storage could not save the workspace. Your private artifact is unchanged.');
  }
}

/**
 * Accept precisely one class of external workspace writer: confirmed receipts.
 * All other concurrent modifications remain ordinary protected conflicts.
 * The caller must independently read receipts from the current local service.
 */
export function mergeConfirmedReceiptWorkspace(
  savedAtRevision: SavedWorkspace | null, providerNow: SavedWorkspace | null,
  browserNow: SavedWorkspace, receipts: unknown[],
): SavedWorkspace | null {
  if (!savedAtRevision || !providerNow) return null;
  const before = savedAtRevision.values, remote = providerNow.values;
  const keys = new Set([...Object.keys(before), ...Object.keys(remote)]);
  for (const key of keys) {
    if (key !== APPLICATIONS_KEY && JSON.stringify(before[key]) !== JSON.stringify(remote[key])) return null;
  }
  const priorApps = parseApplicationsStorage(before[APPLICATIONS_KEY] ?? []);
  const remoteApps = parseApplicationsStorage(remote[APPLICATIONS_KEY] ?? []);
  const localApps = parseApplicationsStorage(browserNow.values[APPLICATIONS_KEY] ?? []);
  if (!priorApps || !remoteApps || !localApps) return null;
  const confirmedApps = reconcileSubmissionReceipts(priorApps, receipts);
  if (confirmedApps === priorApps || JSON.stringify(confirmedApps) !== JSON.stringify(remoteApps)) return null;
  return { schema: WORKSPACE_SCHEMA, values: {
    ...browserNow.values,
    [APPLICATIONS_KEY]: reconcileSubmissionReceipts(localApps, receipts),
  } };
}
