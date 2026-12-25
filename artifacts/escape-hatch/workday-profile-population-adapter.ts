/**
 * Live Workday adapter for the deterministic profile population planner.
 *
 * Converts reviewed EscapeHatch profile records into planner input, classifies
 * the current BetMGM Workday step, and executes only the observed skill-pill
 * action. Missing facts, dates, attestations and final Submit remain holds or
 * operator gates. Nothing here navigates, saves a step, or submits.
 */
import type { Page } from '@playwright/test';
import { parseAssistProfile } from './src/lib/assist-contract.ts';
import {
  planWorkdayProfilePopulation,
  type WorkdayApplicantProfileInput,
  type WorkdayEducationInput,
  type WorkdayExperienceInput,
  type WorkdayOperatorGate,
  type WorkdayPopulationHold,
  type WorkdayPopulationPlan,
  type WorkdayQuestionInput,
} from './workday-profile-population.ts';
import {
  classifyWorkdayTraversal,
  isWorkdayBetMGMApplicationUrl,
  WORKDAY_CONTROLS,
  type WorkdayPageSignals,
  type WorkdayStep,
} from './workday-traversal.ts';

export const WORKDAY_PLANNER_STEPS: readonly WorkdayStep[] = [
  'MY_EXPERIENCE',
  'APPLICATION_QUESTIONS',
  'VOLUNTARY_DISCLOSURES',
  'REVIEW',
];

export type WorkdayResumeEvidence = {
  fileName?: string;
  approved?: boolean;
  reviewed?: boolean;
};

export type WorkdayProfileSources = {
  careerProfile?: unknown;
  profile?: { linkedin_url?: unknown } | null;
  resume?: WorkdayResumeEvidence | null;
  questions?: WorkdayQuestionInput[];
  voluntaryDisclosureFields?: string[];
  termsAttestationAuthorized?: boolean;
};

export type WorkdayPopulationObservation = {
  applicable: boolean;
  owned: boolean;
  step: WorkdayStep | null;
  plan: WorkdayPopulationPlan | null;
  classificationHold: string | null;
};

export type WorkdaySkillExecutionSummary = {
  added: number;
  present: number;
  skipped: number;
};

export type WorkdayPopulationSummary = {
  applicable: boolean;
  owned: boolean;
  step: WorkdayStep | null;
  blocked: boolean;
  actionCount: number;
  actionKinds: Record<string, number>;
  holds: WorkdayPopulationHold[];
  operatorGates: WorkdayOperatorGate[];
  classificationHold: string | null;
  skillExecution: WorkdaySkillExecutionSummary | null;
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function parseMonthYear(value: string): string {
  const text = clean(value);
  let month = 0, year = '';
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{1,2})$/.exec(text);
  const named = /^([A-Za-z]{3,9})\.?\s+(\d{4})$/.exec(text);
  if (slash) {
    month = Number(slash[1]);
    year = slash[2];
  } else if (iso) {
    year = iso[1];
    month = Number(iso[2]);
  } else if (named) {
    month = MONTHS[named[1].slice(0, 3).toLowerCase()] ?? 0;
    year = named[2];
  }
  return month >= 1 && month <= 12 && /^(?:19|20)\d{2}$/.test(year)
    ? `${String(month).padStart(2, '0')}/${year}`
    : '';
}

function splitDateRange(value: unknown): string[] {
  return clean(value).split(/\s*(?:–|—|-|\bto\b)\s*/i).map(clean).filter(Boolean);
}

function parseExperienceDates(value: unknown): Pick<WorkdayExperienceInput, 'current' | 'from' | 'to'> {
  const parts = splitDateRange(value);
  if (!parts.length) return { current: false, from: '', to: '' };
  if (parts.length === 1) {
    if (/^(?:present|current|now)$/i.test(parts[0])) return { current: true, from: '', to: '' };
    return { current: false, from: '', to: '' };
  }
  const [fromPart, toPart] = parts;
  if (/^(?:present|current|now)$/i.test(toPart)) {
    return { current: true, from: parseMonthYear(fromPart), to: '' };
  }
  return { current: false, from: parseMonthYear(fromPart), to: parseMonthYear(toPart) };
}

function parseYear(value: unknown): string {
  const match = /\b((?:19|20)\d{2})\b/.exec(clean(value));
  return match ? match[1] : '';
}

function parseEducationDates(value: unknown): Pick<WorkdayEducationInput, 'from' | 'to'> {
  const parts = splitDateRange(value);
  if (!parts.length) return { from: '', to: '' };
  if (parts.length === 1) return { from: '', to: parseYear(parts[0]) };
  return { from: parseYear(parts[0]), to: parseYear(parts[1]) };
}

function isLinkedInUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com'));
  } catch { return false; }
}

/** Map reviewed records to planner input. Absent profile data stays absent; dates never invent a month. */
export function workdayProfileInputFromSources(sources: WorkdayProfileSources): WorkdayApplicantProfileInput {
  const resumeName = clean(sources.resume?.fileName);
  const input: WorkdayApplicantProfileInput = {
    ...(resumeName ? {
      resume: {
        fileName: resumeName,
        approved: sources.resume?.approved === true,
        reviewed: sources.resume?.reviewed === true,
      },
    } : {}),
    ...(sources.questions ? { questions: sources.questions } : {}),
    ...(sources.voluntaryDisclosureFields ? { voluntaryDisclosureFields: sources.voluntaryDisclosureFields } : {}),
    ...(sources.termsAttestationAuthorized !== undefined
      ? { termsAttestationAuthorized: sources.termsAttestationAuthorized } : {}),
  };
  const rawProfile = sources.profile && typeof sources.profile === 'object'
    ? sources.profile as Record<string, unknown> : null;
  const rawLinkedIn = clean(rawProfile?.linkedin_url);
  const profile = parseAssistProfile(sources.careerProfile);
  if (!profile) {
    if (rawLinkedIn) input.linkedinUrl = rawLinkedIn;
    return input;
  }
  input.experiences = (profile.experience ?? []).map((item): WorkdayExperienceInput => ({
    employer: clean(item.company),
    title: clean(item.title),
    location: clean(item.location),
    ...parseExperienceDates(item.dates),
    description: Array.isArray(item.bullets)
      ? item.bullets.map(clean).filter(Boolean).join('\n') : '',
  }));
  input.education = (profile.education ?? []).map((item): WorkdayEducationInput => ({
    school: clean(item.institution),
    degree: clean(item.credential),
    fieldOfStudy: clean(item.fieldOfStudy),
    ...parseEducationDates(item.dates),
  }));
  input.skills = (profile.skills ?? []).map(clean).filter(Boolean);
  const websites: string[] = [];
  let linkedin = clean(profile.contact?.linkedin_url) || rawLinkedIn;
  for (const link of profile.links ?? []) {
    const url = clean(link?.url);
    if (!url) continue;
    if (isLinkedInUrl(url)) {
      if (!linkedin) linkedin = url;
    } else {
      websites.push(url);
    }
  }
  if (websites.length) input.websites = [...new Set(websites)];
  if (linkedin) input.linkedinUrl = linkedin;
  return input;
}

/** Read only classification signals from the current managed page; no clicks or writes. */
export async function observeWorkdayPageSignals(page: Page): Promise<WorkdayPageSignals> {
  const selectors = WORKDAY_CONTROLS;
  const signals = await page.evaluate((controls) => {
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const anyVisible = (selector: string) => Array.from(document.querySelectorAll(selector)).some(visible);
    const headings = Array.from(document.querySelectorAll('h1, h2, [data-automation-id="pageHeader"] h1'));
    const headingText = headings
      .map(element => (element.textContent || '').replace(/\s+/g, ' ').trim())
      .find(text => /^(?:my information|my experience|application questions|voluntary disclosures?|review)\b/i.test(text))
      || (headings[0]?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      origin: location.origin,
      pathname: location.pathname,
      headingText,
      hasAccountEmailInput: anyVisible('input[type="email"], input[data-automation-id*="email" i]'),
      hasPasswordInput: anyVisible('input[type="password"]'),
      hasCreateAccountSubmit: anyVisible(controls.createAccountSubmit),
      hasSignInSubmit: anyVisible(controls.signInSubmit),
      hasResumeFileInput: anyVisible('input[type="file"]'),
      hasNextControl: anyVisible(controls.next),
      hasSubmitControl: anyVisible(controls.submit),
      hasThankYouMessage: anyVisible(controls.thankYouMessage),
      challengeVisible: anyVisible('iframe[title*="challenge" i], iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], input[autocomplete="one-time-code"]'),
    };
  }, selectors);
  return signals as WorkdayPageSignals;
}

export async function planWorkdayProfileForPage(
  page: Page,
  sources: WorkdayProfileSources,
): Promise<WorkdayPopulationObservation> {
  if (!isWorkdayBetMGMApplicationUrl(page.url())) {
    return { applicable: false, owned: false, step: null, plan: null, classificationHold: null };
  }
  const classification = classifyWorkdayTraversal(await observeWorkdayPageSignals(page));
  if (classification.scope !== 'APPLICATION' || !classification.step) {
    return {
      applicable: true, owned: false, step: null, plan: null,
      classificationHold: classification.hold ?? 'UNKNOWN_STEP',
    };
  }
  if (classification.hold) {
    return {
      applicable: true, owned: false, step: classification.step, plan: null,
      classificationHold: classification.hold,
    };
  }
  if (!WORKDAY_PLANNER_STEPS.includes(classification.step)) {
    return { applicable: true, owned: false, step: classification.step, plan: null, classificationHold: null };
  }
  const plan = planWorkdayProfilePopulation(
    classification.step,
    workdayProfileInputFromSources(sources),
  );
  return { applicable: true, owned: true, step: classification.step, plan, classificationHold: null };
}

export function workdayPopulationBlockers(observation: WorkdayPopulationObservation): string[] {
  const blockers: string[] = [];
  if (observation.classificationHold) blockers.push('workday:' + observation.classificationHold);
  if (observation.plan) {
    for (const hold of observation.plan.holds) {
      blockers.push('workday:' + hold.code + ':' + (hold.field || 'step'));
    }
    for (const gate of observation.plan.operatorGates) blockers.push('workday_operator_gate:' + gate);
  }
  return [...new Set(blockers)];
}

/** Execute only ADD_SKILL actions. Existing pills are preserved; no skill is removed or overwritten. */
export async function applyWorkdaySkillPlan(
  page: Page,
  plan: WorkdayPopulationPlan,
): Promise<WorkdaySkillExecutionSummary> {
  const summary: WorkdaySkillExecutionSummary = { added: 0, present: 0, skipped: 0 };
  const actions = plan.actions.filter(action => action.kind === 'ADD_SKILL');
  if (!actions.length) return summary;
  const input = page.locator('[id="skills--skills"]');
  if (await input.count() !== 1) {
    summary.skipped = actions.length;
    return summary;
  }
  for (const action of actions) {
    if (action.kind !== 'ADD_SKILL') continue;
    try {
      const exists = async () => page.evaluate((pill) =>
        Array.from(document.querySelectorAll('[id^="pill-CANDIDATE_SKILL_ITEM-"]'))
          .some(element => (element.textContent || '').includes(pill)), action.pill);
      if (await exists()) {
        summary.present++;
        continue;
      }
      await input.click();
      await input.fill('');
      await input.pressSequentially(action.query, { delay: 15 });
      await input.press('Enter');
      const escaped = action.pill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const name = new RegExp('^\\s*' + escaped + '(?:\\s+not checked)?\\s*$', 'i');
      const option = page.getByRole('option', { name }).first();
      const fallback = page.locator('li').filter({ hasText: name }).first();
      const target = (await option.count()) ? option : fallback;
      await target.waitFor({ state: 'visible', timeout: 4000 });
      if (await target.getAttribute('aria-disabled') === 'true') {
        summary.skipped++;
        await input.fill('');
        continue;
      }
      await target.click({ timeout: 4000 });
      await page.waitForTimeout(150);
      if (await exists()) summary.added++;
      else summary.skipped++;
      await input.fill('');
    } catch {
      summary.skipped++;
      try { await input.fill(''); } catch { /* keep the original failure count */ }
    }
  }
  return summary;
}

export function summarizeWorkdayPopulation(
  observation: WorkdayPopulationObservation,
  skillExecution: WorkdaySkillExecutionSummary | null = null,
): WorkdayPopulationSummary {
  const actionKinds: Record<string, number> = {};
  for (const action of observation.plan?.actions ?? []) {
    actionKinds[action.kind] = (actionKinds[action.kind] ?? 0) + 1;
  }
  return {
    applicable: observation.applicable,
    owned: observation.owned,
    step: observation.step,
    blocked: observation.plan ? observation.plan.blocked : Boolean(observation.classificationHold),
    actionCount: observation.plan?.actions.length ?? 0,
    actionKinds,
    holds: observation.plan?.holds ?? [],
    operatorGates: observation.plan?.operatorGates ?? [],
    classificationHold: observation.classificationHold,
    skillExecution,
  };
}
