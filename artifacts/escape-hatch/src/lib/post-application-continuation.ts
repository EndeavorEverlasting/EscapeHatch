import { allowsAutomaticRecommendation, effectiveOpportunityDecision, localApplicationPreparationRank, type RecommendationWorkMode } from './opportunity-fit.ts';
import type { Application } from './storage.ts';
import { directIndeedPostingUrl, indeedPostingKey, isLockedIndeedPosting, lockedIndeedPostingKeys } from './indeed-posting-identity.ts';

export type OutcomeBinding = { opportunityId: string; applicationUrl: string };
export type LiveWorkplaceContradictionState = 'non_remote_workplace' | 'required_commute';

/** A pending workflow may act only on its original, still-actionable saved job (or unchanged unlocked manual URL). */
export function isActiveApplicationBinding(binding: OutcomeBinding, selected: OutcomeBinding, applications: readonly Application[]): boolean {
  if (binding.opportunityId !== selected.opportunityId || binding.applicationUrl !== selected.applicationUrl || !binding.applicationUrl.trim()) {
    return false;
  }
  if (!binding.opportunityId) {
    const locked = lockedIndeedPostingKeys(
      applications
        .filter(item => item.status === 'applied' || item.status === 'closed' || item.status === 'follow_up' || Boolean(item.submissionEvidence) || Boolean(item.reconciliationConflict))
        .map(item => item.url),
    );
    return !isLockedIndeedPosting(binding.applicationUrl, locked);
  }
  return applications.some(item => item.id === binding.opportunityId && item.url === binding.applicationUrl &&
    (item.status === 'saved' || item.status === 'preparing') && !item.submissionEvidence && !item.reconciliationConflict);
}

/** Record a live-posting workplace contradiction on the bound job and select the next remote-confirmed candidate. */
export function reconcileLiveWorkplaceContradiction(
  applications: readonly Application[],
  binding: OutcomeBinding,
  workplaceState: LiveWorkplaceContradictionState,
  updatedAt: string,
  excludedIds: ReadonlySet<string> = new Set(),
): { applications: Application[]; updated: boolean; next: Application | null } {
  const liveWorkMode = workplaceState === 'required_commute'
    ? 'Commute required (live posting)'
    : 'On-site / Hybrid (live posting)';
  const noteLine = `Live posting workplace check: ${liveWorkMode}`;
  let updated = false;
  const nextApplications = applications.map((item) => {
    if (item.id !== binding.opportunityId || item.url !== binding.applicationUrl) return item;
    if (item.status === 'applied' || item.status === 'closed' || item.submissionEvidence) return item;
    updated = true;
    const notes = item.notes.includes(noteLine)
      ? item.notes
      : [item.notes.trim(), noteLine].filter(Boolean).join('\n');
    return {
      ...item,
      workMode: liveWorkMode,
      notes,
      updatedAt,
    };
  });
  const skipped = new Set<string>(excludedIds);
  if (binding.opportunityId) skipped.add(binding.opportunityId);
  const remaining = nextApplications.filter((item) => !skipped.has(item.id));
  const next = nextIndeedApplication(remaining, binding.opportunityId, 'remote_only');
  return { applications: nextApplications, updated, next };
}


/** A lost browser observation cannot undo an applied record; a new binding supersedes the old one. */
export function recordedApplication(binding: OutcomeBinding | null, applications: readonly Application[]): Application | null {
  if (!binding) return null;
  return applications.find(item => item.id === binding.opportunityId &&
    item.url === binding.applicationUrl && item.status === 'applied') ?? null;
}

/** Read-only, bounded allocation from the existing applicant-owned queue.
 * No provider scraping, browser launch, personal answers, attestations or Submit authority.
 * Each selected posting has an exact Indeed key and appears at most once, even
 * when the saved tracker contains multiple tracking-parameter aliases.
 */
export function planIndeedApplicationBatch(
  applications: readonly Application[],
  completedId = '',
  mode: RecommendationWorkMode = 'any',
  limit = 25,
  excludedIds: ReadonlySet<string> = new Set(),
): Application[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return [];
  const actionable = (item: Application) =>
    (item.status === 'saved' || item.status === 'preparing') &&
    !item.submissionEvidence && !item.reconciliationConflict &&
    item.id !== completedId && !excludedIds.has(item.id);
  // An opt-out on any alias protects the entire exact Indeed posting, not just one tracker row.
  const optedOut = (item: Application) => {
    const decision = effectiveOpportunityDecision(item.notes, item.opportunityDecision);
    return decision.jobDesire === 'do_not_want' || decision.purpose === 'interview_practice' ||
      decision.applicationDecision === 'do_not_apply';
  };
  const locked = lockedIndeedPostingKeys(applications.filter(item => !actionable(item) || optedOut(item)).map(item => item.url));
  const priorityOrder = { high: 0, normal: 1, low: 2 };
  const candidates = applications.flatMap((item, index) => {
    if (!actionable(item) || !allowsAutomaticRecommendation(item, mode)) return [];
    // A contradictory explicit 'apply' never overrides 'do not want' or interview practice.
    if (optedOut(item)) return [];
    const rank = localApplicationPreparationRank(item.notes, item.opportunityDecision);
    if (rank === null || !directIndeedPostingUrl(item.url)) return [];
    return [{ item, index, rank }];
  }).sort((a, b) =>
    Number(b.item.status === 'preparing') - Number(a.item.status === 'preparing') ||
    a.rank - b.rank ||
    priorityOrder[a.item.priority] - priorityOrder[b.item.priority] ||
    a.index - b.index);
  const selected: Application[] = [];
  for (const { item } of candidates) {
    const key = indeedPostingKey(item.url);
    if (!key || locked.has(key)) continue;
    locked.add(key);
    selected.push(item);
    if (selected.length === limit) break;
  }
  return selected;
}

/** Managed dispatch and ordinary-browser continuation use the same ranked queue. */
export function nextIndeedApplication(applications: readonly Application[], completedId: string, mode: RecommendationWorkMode = 'any'): Application | null {
  return planIndeedApplicationBatch(applications, completedId, mode, 1)[0] ?? null;
}

/** External links are a projection of the same candidate used for managed dispatch. */
export function nextIndeedPosting(applications: readonly Application[], completedId: string, mode: RecommendationWorkMode = 'any') {
  const item = nextIndeedApplication(applications, completedId, mode);
  const url = item && directIndeedPostingUrl(item.url);
  return item && url ? { url, company: item.company, role: item.role } : null;
}
