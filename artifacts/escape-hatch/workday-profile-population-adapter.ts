/**
 * Live Workday adapter for the deterministic profile population planner.
 *
 * Converts reviewed EscapeHatch profile records into planner input, classifies
 * the current BetMGM Workday step, and executes supported actions against the
 * observed Workday controls. Every planned action receives an explicit outcome:
 * executed or unexecuted with a reason. Nothing here navigates, saves a step,
 * attests, or submits.
 */
import type { Locator, Page } from '@playwright/test';
import { parseAssistProfile } from './src/lib/assist-contract.ts';
import {
  planWorkdayProfilePopulation,
  type WorkdayApplicantProfileInput,
  type WorkdayEducationInput,
  type WorkdayExperienceInput,
  type WorkdayOperatorGate,
  type WorkdayPopulationAction,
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

export type WorkdayActionOutcome = {
  kind: WorkdayPopulationAction['kind'];
  target: string;
  status: 'executed' | 'unexecuted';
  reason?: string;
  effect?: 'filled' | 'added' | 'toggled';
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
  executedActions: WorkdayActionOutcome[];
  unexecutedActions: WorkdayActionOutcome[];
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
    const stepTitle = /^(?:my information|my experience|application questions|voluntary disclosures?|review)\b/i;
    const normalText = (element: Element) => (element.textContent || '').replace(/\s+/g, ' ').trim();
    const headings = Array.from(document.querySelectorAll(
      'h1, h2, h3, h4, h5, h6, [role="heading"], [data-automation-id="pageHeader"], [data-automation-id="pageTitle"], [data-automation-id="pageHeader"] *, [data-automation-id="pageTitle"] *',
    )).filter(visible).map(normalText);
    const progress = Array.from(document.querySelectorAll('[aria-current="step"], [data-automation-id*="progress" i] li'))
      .filter(visible)
      .map(element => normalText(element).replace(/^.*?\bcurrent step\s+\d+\s+of\s+\d+\s*/i, '').trim());
    const headingText = [...headings, ...progress].find(text => stepTitle.test(text))
      || headings[0]
      || progress[0]
      || '';
    const submitByText = Array.from(document.querySelectorAll('button, [role="button"]'))
      .some(element => visible(element) && normalText(element).toLowerCase() === 'submit');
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
      hasSubmitControl: anyVisible(controls.submit) || submitByText,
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

function actionTarget(action: WorkdayPopulationAction): string {
  switch (action.kind) {
    case 'FILL_TEXT':
    case 'SELECT_CURRENT':
    case 'FILL_DATE':
    case 'FILL_LINK':
      return action.target;
    case 'ADD_SKILL':
      return action.pill;
    case 'ANSWER_REQUIRED_QUESTION':
      return action.questionKey;
    case 'UPLOAD_REVIEWED_RESUME':
      return action.fileName;
    case 'LEAVE_VOLUNTARY_BLANK':
      return action.fields.join(',');
    case 'CHECK_TERMS_ATTESTATION':
      return 'termsAndConditions';
    case 'OPERATOR_SUBMIT':
      return 'submit';
  }
}

function executed(action: WorkdayPopulationAction, effect: WorkdayActionOutcome['effect']): WorkdayActionOutcome {
  return { kind: action.kind, target: actionTarget(action), status: 'executed', effect };
}

function unexecuted(action: WorkdayPopulationAction, reason: string): WorkdayActionOutcome {
  return { kind: action.kind, target: actionTarget(action), status: 'unexecuted', reason };
}

function normalizeDateText(value: string): string {
  return clean(value)
    .replace(/\b(?:current\s+value\s+is|current\s+value|value)\b/gi, ' ')
    .replace(/\b(\d{1,2})\/(\d{4})\b/g, (_, month: string, year: string) => `${Number(month)}/${year}`)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function dateMatches(action: Extract<WorkdayPopulationAction, { kind: 'FILL_DATE' }>, currentText: string): boolean {
  const current = normalizeDateText(currentText);
  if (!current) return false;
  if (/^(?:experience|education)\[\d+\]\.(?:from|to)$/.test(action.target) && action.target.startsWith('education')) {
    return new RegExp('(^|\\D)' + action.value + '(\\D|$)').test(current);
  }
  const match = /^(\d{2})\/(\d{4})$/.exec(action.value);
  if (!match) return false;
  const normalized = `${Number(match[1])}/${match[2]}`;
  return new RegExp('(^|\\D)' + normalized.replace('/', '\\/') + '(\\D|$)').test(current);
}

async function executeSkillAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'ADD_SKILL' }>,
): Promise<WorkdayActionOutcome> {
  const input = page.locator('[id="skills--skills"]');
  if (await input.count() !== 1) return unexecuted(action, 'skill_control_not_found');
  try {
    const exists = async () => page.evaluate((pill) =>
      Array.from(document.querySelectorAll('[id^="pill-CANDIDATE_SKILL_ITEM-"]'))
        .some(element => (element.textContent || '').includes(pill)), action.pill);
    if (await exists()) return unexecuted(action, 'already_satisfied');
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
      await input.fill('');
      return unexecuted(action, 'skill_option_disabled');
    }
    await target.click({ timeout: 4000 });
    await page.waitForTimeout(150);
    await input.fill('');
    return await exists() ? executed(action, 'added') : unexecuted(action, 'skill_not_confirmed');
  } catch {
    try { await input.fill(''); } catch { /* keep the original failure reason */ }
    return unexecuted(action, 'skill_execution_error');
  }
}

function normalizeOptionText(value: string): string {
  return clean(value).toLowerCase().replace(/[\u2019']/g, '').replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

const DEGREE_LEVEL_ALIASES: Record<string, string> = {
  associate: 'associate', associates: 'associate', aa: 'associate', aas: 'associate',
  bachelor: 'bachelor', bachelors: 'bachelor', bs: 'bachelor', bsc: 'bachelor', ba: 'bachelor', ab: 'bachelor', bba: 'bachelor',
  master: 'master', masters: 'master', ms: 'master', msc: 'master', ma: 'master', mba: 'master', meng: 'master',
  doctor: 'doctorate', doctorate: 'doctorate', doctoral: 'doctorate', phd: 'doctorate', edd: 'doctorate', dphil: 'doctorate',
  diploma: 'highschool', ged: 'highschool', hs: 'highschool',
  certificate: 'certificate', certification: 'certificate', cert: 'certificate',
};
const DEGREE_STOP_WORDS = new Set(['of', 'in', 'and', 'the', 'degree', 'program']);

function degreeTokens(value: string) {
  const levels = new Set<string>();
  const subjects = new Set<string>();
  for (const token of normalizeOptionText(value).split(' ').filter(Boolean)) {
    const level = DEGREE_LEVEL_ALIASES[token];
    if (level) levels.add(level);
    else if (!DEGREE_STOP_WORDS.has(token)) subjects.add(token);
  }
  return { levels, subjects };
}

/** Same degree level and compatible subject words; a bare level never guesses a subject. */
function degreeOptionMatches(value: string, option: string): boolean {
  const left = normalizeOptionText(value), right = normalizeOptionText(option);
  if (!left || !right) return false;
  if (left === right) return true;
  const a = degreeTokens(value), b = degreeTokens(option);
  if (a.levels.size === 0 || a.levels.size !== b.levels.size) return false;
  if (![...a.levels].every(level => b.levels.has(level))) return false;
  if (a.subjects.size && b.subjects.size && ![...a.subjects].some(subject => b.subjects.has(subject))) return false;
  return true;
}

async function clickVisibleOptionByText(page: Page, text: string): Promise<boolean> {
  const options = page.locator('[role="option"]:visible, [data-automation-id="promptOption"]:visible');
  const count = await options.count();
  for (let index = 0; index < count; index++) {
    const option = options.nth(index);
    try {
      if (clean(await option.innerText()) === text) {
        await option.click();
        return true;
      }
    } catch { /* keep scanning the remaining options */ }
  }
  return false;
}

async function fillDegreeAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'FILL_TEXT' }>,
  index: number,
): Promise<WorkdayActionOutcome> {
  let button = page.locator('[id^="education-"][id$="--degree"]').nth(index);
  if (await button.count() !== 1) {
    const wrapper = page.locator('[data-automation-id="formField-degree"]').nth(index);
    if (await wrapper.count() === 1) button = wrapper.locator('button, [role="button"]').first();
  }
  if (await button.count() !== 1) return unexecuted(action, 'field_not_found');
  try {
    const isClickTarget = await button.evaluate(element => element.matches('button, input[type="button"], [role="button"]'));
    if (!isClickTarget) {
      const inner = button.locator('button, [role="button"]').first();
      if (await inner.count() === 1) button = inner;
    }
    const current = clean(await button.textContent());
    if (current && normalizeOptionText(current) !== 'select one') {
      return degreeOptionMatches(action.value, current)
        ? unexecuted(action, 'already_satisfied')
        : unexecuted(action, 'existing_value_conflict');
    }
    await button.click();
    const options = page.locator('[role="option"]:visible, [data-automation-id="promptOption"]:visible');
    await options.first().waitFor({ state: 'visible', timeout: 4000 });
    const texts = (await options.allInnerTexts()).map(clean)
      .filter(text => text && normalizeOptionText(text) !== 'select one');
    const candidates = [...new Set(texts.filter(text => degreeOptionMatches(action.value, text)))];
    if (!candidates.length) {
      await page.keyboard.press('Escape');
      return unexecuted(action, 'degree_option_not_found');
    }
    let chosen = candidates.find(text => normalizeOptionText(text) === normalizeOptionText(action.value)) || '';
    if (!chosen) {
      const wanted = degreeTokens(action.value).subjects;
      const shared = (text: string) => [...degreeTokens(text).subjects].filter(token => wanted.has(token)).length;
      const bestShared = Math.max(...candidates.map(shared));
      const best = candidates.filter(text => shared(text) === bestShared);
      if (best.length !== 1) {
        await page.keyboard.press('Escape');
        return unexecuted(action, 'degree_option_ambiguous');
      }
      chosen = best[0];
    }
    if (!await clickVisibleOptionByText(page, chosen)) {
      await page.keyboard.press('Escape');
      return unexecuted(action, 'degree_selection_not_confirmed');
    }
    await page.waitForTimeout(150);
    const after = clean(await button.textContent());
    return after && normalizeOptionText(after) === normalizeOptionText(chosen)
      ? executed(action, 'filled')
      : unexecuted(action, 'degree_selection_not_confirmed');
  } catch {
    try { await page.keyboard.press('Escape'); } catch { /* keep the original failure reason */ }
    return unexecuted(action, 'degree_selection_error');
  }
}

async function fieldOfStudySelectedText(input: Locator): Promise<string[]> {
  return input.evaluate((element) => {
    const scope = element.closest('[data-automation-id*="fieldOfStudy" i], [data-automation-id*="field-of-study" i]')
      || element.closest('section') || element.parentElement;
    if (!scope) return [];
    return Array.from(scope.querySelectorAll('[data-automation-id="selectedItem"], [id^="pill-"]'))
      .map(node => (node.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  });
}

async function fillFieldOfStudyAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'FILL_TEXT' }>,
  index: number,
): Promise<WorkdayActionOutcome> {
  let input = page.locator('[id^="education-"][id$="--fieldOfStudy"]').nth(index);
  if (await input.count() !== 1) {
    const wrapper = page.locator('[data-automation-id="formField-field-of-study"], [data-automation-id="formField-fieldOfStudy"]').nth(index);
    if (await wrapper.count() === 1) input = wrapper.locator('input[role="combobox"], input').first();
  }
  if (await input.count() !== 1) return unexecuted(action, 'field_not_found');
  const wanted = normalizeOptionText(action.value);
  try {
    const picked = await fieldOfStudySelectedText(input);
    if (picked.some(text => normalizeOptionText(text).includes(wanted))) return unexecuted(action, 'already_satisfied');
    if (picked.length) return unexecuted(action, 'existing_value_conflict');
    await input.click();
    await input.fill('');
    await input.pressSequentially(action.value, { delay: 15 });
    await input.press('Enter');
    const options = page.locator('[role="option"]:visible, [data-automation-id="promptOption"]:visible');
    let chosen = '';
    try {
      await options.first().waitFor({ state: 'visible', timeout: 4000 });
      const texts = (await options.allInnerTexts()).map(clean);
      chosen = texts.find(text => normalizeOptionText(text) === wanted) || '';
      if (chosen) await clickVisibleOptionByText(page, chosen);
    } catch { /* the field may have selected the single match on Enter */ }
    await page.waitForTimeout(150);
    const after = await fieldOfStudySelectedText(input);
    if (after.some(text => normalizeOptionText(text).includes(wanted))) return executed(action, 'added');
    try { await input.fill(''); await page.keyboard.press('Escape'); } catch { /* leave the field unchanged */ }
    return unexecuted(action, chosen ? 'field_of_study_not_confirmed' : 'field_of_study_option_not_found');
  } catch {
    try { await input.fill(''); } catch { /* keep the original failure reason */ }
    return unexecuted(action, 'field_of_study_execution_error');
  }
}

async function fillTextAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'FILL_TEXT' }>,
): Promise<WorkdayActionOutcome> {
  const experience = /^experience\[(\d+)\]\.(employer|title|location|description)$/.exec(action.target);
  const education = /^education\[(\d+)\]\.(school|degree|fieldOfStudy|gpa)$/.exec(action.target);
  if (!experience && !education) return unexecuted(action, 'unsupported_field_target');
  if (education && education[2] === 'degree') return fillDegreeAction(page, action, Number(education[1]));
  if (education && education[2] === 'fieldOfStudy') return fillFieldOfStudyAction(page, action, Number(education[1]));
  const index = Number(experience?.[1] ?? education?.[1]);
  const suffix = experience
    ? ({ employer: '--companyName', title: '--jobTitle', location: '--location', description: '--roleDescription' } as const)[experience[2] as 'employer' | 'title' | 'location' | 'description']
    : ({ school: '--schoolName', gpa: '--gradeAverage' } as const)[education![2] as 'school' | 'gpa'];
  const prefix = experience ? '[id^="workExperience-"][id$="' : '[id^="education-"][id$="';
  const locator = page.locator(`${prefix}${suffix}"]`).nth(index);
  if (await locator.count() !== 1) return unexecuted(action, 'field_not_found');
  const current = clean(await locator.inputValue());
  if (current === action.value) return unexecuted(action, 'already_satisfied');
  if (current) return unexecuted(action, 'existing_value_conflict');
  try {
    await locator.fill(action.value);
    const after = clean(await locator.inputValue());
    return after === action.value ? executed(action, 'filled') : unexecuted(action, 'fill_not_confirmed');
  } catch { return unexecuted(action, 'fill_failed'); }
}

async function selectCurrentAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'SELECT_CURRENT' }>,
): Promise<WorkdayActionOutcome> {
  const match = /^experience\[(\d+)\]\.current$/.exec(action.target);
  if (!match) return unexecuted(action, 'unsupported_field_target');
  const locator = page.locator('[id^="workExperience-"][id$="--currentlyWorkHere"]').nth(Number(match[1]));
  if (await locator.count() !== 1) return unexecuted(action, 'field_not_found');
  try {
    const current = await locator.isChecked();
    if (current === action.current) return unexecuted(action, 'already_satisfied');
    await locator.click();
    const after = await locator.isChecked();
    return after === action.current ? executed(action, 'toggled') : unexecuted(action, 'toggle_not_confirmed');
  } catch { return unexecuted(action, 'toggle_failed'); }
}

async function readFieldValue(locator: Locator): Promise<{ isField: boolean; value: string }> {
  try {
    return await locator.evaluate((element) => {
      if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
        return { isField: true, value: (element as HTMLInputElement | HTMLTextAreaElement).value };
      }
      return { isField: false, value: '' };
    });
  } catch { return { isField: false, value: '' }; }
}

function expectedMonthYear(action: Extract<WorkdayPopulationAction, { kind: 'FILL_DATE' }>): { month: string; year: string } | null {
  const match = /^(\d{2})\/(\d{4})$/.exec(action.value);
  return match ? { month: String(Number(match[1])), year: match[2] } : null;
}

async function fillDateAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'FILL_DATE' }>,
): Promise<WorkdayActionOutcome> {
  const experience = /^experience\[(\d+)\]\.(from|to)$/.exec(action.target);
  const education = /^education\[(\d+)\]\.(from|to)$/.exec(action.target);
  if (!experience && !education) return unexecuted(action, 'unsupported_field_target');
  const index = Number(experience?.[1] ?? education?.[1]);
  const suffix = experience
    ? (experience[2] === 'from' ? '--startDate' : '--endDate')
    : (education![2] === 'from' ? '--firstYearAttended' : '--lastYearAttended');
  const prefix = experience ? '[id^="workExperience-"][id$="' : '[id^="education-"][id$="';
  const container = page.locator(`${prefix}${suffix}"]`).nth(index);
  if (await container.count() !== 1) return unexecuted(action, 'field_not_found');
  if (dateMatches(action, clean(await container.textContent()))) return unexecuted(action, 'already_satisfied');

  const direct = await readFieldValue(container);
  if (direct.isField) {
    if (clean(direct.value)) return unexecuted(action, 'existing_value_conflict');
    try {
      await container.focus();
      await container.fill(action.value);
      await container.press('Tab');
      await page.waitForTimeout(100);
      return dateMatches(action, await container.inputValue())
        ? executed(action, 'filled')
        : unexecuted(action, 'date_fill_not_confirmed');
    } catch { return unexecuted(action, 'date_fill_failed'); }
  }

  const monthInput = container.locator('[data-automation-id="dateSectionMonth-input"]').first();
  const yearInput = container.locator('[data-automation-id="dateSectionYear-input"]').first();
  const hasMonth = await monthInput.count() === 1;
  const hasYear = await yearInput.count() === 1;
  if (!hasYear) return unexecuted(action, 'date_picker_not_executed');

  if (experience) {
    const expected = expectedMonthYear(action);
    if (!hasMonth || !expected) return unexecuted(action, 'date_control_not_mapped');
    const monthValue = await readFieldValue(monthInput);
    const yearValue = await readFieldValue(yearInput);
    if (!monthValue.isField || !yearValue.isField) return unexecuted(action, 'date_control_not_mapped');
    if (clean(monthValue.value) || clean(yearValue.value)) {
      return dateMatches(action, `${clean(monthValue.value) || '0'}/${clean(yearValue.value) || '0'}`)
        ? unexecuted(action, 'already_satisfied')
        : unexecuted(action, 'existing_value_conflict');
    }
    try {
      await monthInput.focus();
      await monthInput.fill(expected.month);
      await yearInput.focus();
      await yearInput.fill(expected.year);
      await yearInput.press('Tab');
      await page.waitForTimeout(100);
      const afterMonth = clean(await monthInput.inputValue());
      const afterYear = clean(await yearInput.inputValue());
      return dateMatches(action, `${afterMonth}/${afterYear}`)
        ? executed(action, 'filled')
        : unexecuted(action, 'date_fill_not_confirmed');
    } catch { return unexecuted(action, 'date_fill_failed'); }
  }

  if (hasMonth) {
    const monthValue = await readFieldValue(monthInput);
    if (monthValue.isField && clean(monthValue.value)) return unexecuted(action, 'existing_value_conflict');
  }
  const yearValue = await readFieldValue(yearInput);
  if (!yearValue.isField) return unexecuted(action, 'date_control_not_mapped');
  if (clean(yearValue.value)) {
    return dateMatches(action, clean(yearValue.value))
      ? unexecuted(action, 'already_satisfied')
      : unexecuted(action, 'existing_value_conflict');
  }
  try {
    await yearInput.focus();
    await yearInput.fill(action.value);
    await yearInput.press('Tab');
    await page.waitForTimeout(100);
    return dateMatches(action, await yearInput.inputValue())
      ? executed(action, 'filled')
      : unexecuted(action, 'date_fill_not_confirmed');
  } catch { return unexecuted(action, 'date_fill_failed'); }
}

async function fillLinkAction(
  page: Page,
  action: Extract<WorkdayPopulationAction, { kind: 'FILL_LINK' }>,
  websites: { next: number },
): Promise<WorkdayActionOutcome> {
  const locator = action.target === 'linkedin'
    ? page.locator('[id="socialNetworkAccounts--linkedInAccount"]')
    : page.locator('[id^="webAddress-"][id$="--url"]').nth(websites.next++);
  if (await locator.count() !== 1) return unexecuted(action, 'field_not_found');
  try {
    const current = clean(await locator.inputValue());
    if (current === action.value) return unexecuted(action, 'already_satisfied');
    if (current) return unexecuted(action, 'existing_value_conflict');
    await locator.fill(action.value);
    const after = clean(await locator.inputValue());
    return after === action.value ? executed(action, 'filled') : unexecuted(action, 'fill_not_confirmed');
  } catch { return unexecuted(action, 'fill_failed'); }
}

async function executeAction(
  page: Page,
  action: WorkdayPopulationAction,
  websites: { next: number },
): Promise<WorkdayActionOutcome> {
  switch (action.kind) {
    case 'ADD_SKILL': return executeSkillAction(page, action);
    case 'FILL_TEXT': return fillTextAction(page, action);
    case 'SELECT_CURRENT': return selectCurrentAction(page, action);
    case 'FILL_DATE': return fillDateAction(page, action);
    case 'FILL_LINK': return fillLinkAction(page, action, websites);
    case 'UPLOAD_REVIEWED_RESUME': return unexecuted(action, 'resume_upload_handled_outside_adapter');
    case 'ANSWER_REQUIRED_QUESTION': return unexecuted(action, 'question_control_not_mapped');
    case 'LEAVE_VOLUNTARY_BLANK': return unexecuted(action, 'operator_gate_voluntary_disclosures');
    case 'CHECK_TERMS_ATTESTATION': return unexecuted(action, 'legal_attestation_requires_operator');
    case 'OPERATOR_SUBMIT': return unexecuted(action, 'operator_gate_final_submit');
    default: return unexecuted(action, 'unsupported_action_kind');
  }
}

/** Execute every planner action or return an explicit unexecuted outcome with a reason. */
export async function executeWorkdayProfilePlan(
  page: Page,
  plan: WorkdayPopulationPlan,
): Promise<WorkdayActionOutcome[]> {
  const websites = { next: 0 };
  const outcomes: WorkdayActionOutcome[] = [];
  for (const action of plan.actions) {
    try {
      outcomes.push(await executeAction(page, action, websites));
    } catch {
      outcomes.push(unexecuted(action, 'execution_error'));
    }
  }
  return outcomes;
}

const nonBlockingUnexecutedReasons = new Set([
  'already_satisfied',
  'resume_upload_handled_outside_adapter',
  'operator_gate_voluntary_disclosures',
  'legal_attestation_requires_operator',
  'operator_gate_final_submit',
]);

/** Holds, operator gates, and truly unresolved action outcomes. Final Submit is never a prep blocker. */
export function workdayPopulationBlockers(
  observation: WorkdayPopulationObservation,
  outcomes: readonly WorkdayActionOutcome[] = [],
): string[] {
  const blockers: string[] = [];
  if (observation.classificationHold) blockers.push('workday:' + observation.classificationHold);
  if (observation.plan) {
    for (const hold of observation.plan.holds) {
      blockers.push('workday:' + hold.code + ':' + (hold.field || 'step'));
    }
    for (const gate of observation.plan.operatorGates) {
      if (gate !== 'FINAL_SUBMIT') blockers.push('workday_operator_gate:' + gate);
    }
  }
  for (const outcome of outcomes) {
    if (outcome.status !== 'unexecuted' || !outcome.reason || nonBlockingUnexecutedReasons.has(outcome.reason)) continue;
    blockers.push('workday_unexecuted:' + outcome.kind + ':' + outcome.target + ':' + outcome.reason);
  }
  return [...new Set(blockers)];
}

/** Skill-only helper retained for callers that only want pill counts. */
export async function applyWorkdaySkillPlan(
  page: Page,
  plan: WorkdayPopulationPlan,
): Promise<WorkdaySkillExecutionSummary> {
  const summary: WorkdaySkillExecutionSummary = { added: 0, present: 0, skipped: 0 };
  for (const action of plan.actions) {
    if (action.kind !== 'ADD_SKILL') continue;
    const outcome = await executeSkillAction(page, action);
    if (outcome.status === 'executed') summary.added++;
    else if (outcome.reason === 'already_satisfied') summary.present++;
    else summary.skipped++;
  }
  return summary;
}

function skillSummaryFromOutcomes(outcomes: readonly WorkdayActionOutcome[]): WorkdaySkillExecutionSummary {
  const summary: WorkdaySkillExecutionSummary = { added: 0, present: 0, skipped: 0 };
  for (const outcome of outcomes) {
    if (outcome.kind !== 'ADD_SKILL') continue;
    if (outcome.status === 'executed') summary.added++;
    else if (outcome.reason === 'already_satisfied') summary.present++;
    else summary.skipped++;
  }
  return summary;
}

export function summarizeWorkdayPopulation(
  observation: WorkdayPopulationObservation,
  actionOutcomes: readonly WorkdayActionOutcome[] = [],
): WorkdayPopulationSummary {
  const actionKinds: Record<string, number> = {};
  const actions = observation.plan?.actions ?? [];
  for (const action of actions) actionKinds[action.kind] = (actionKinds[action.kind] ?? 0) + 1;
  const outcomes = actionOutcomes.length
    ? [...actionOutcomes]
    : actions.map(action => unexecuted(action, 'not_attempted'));
  return {
    applicable: observation.applicable,
    owned: observation.owned,
    step: observation.step,
    blocked: observation.plan ? observation.plan.blocked : Boolean(observation.classificationHold),
    actionCount: actions.length,
    actionKinds,
    holds: observation.plan?.holds ?? [],
    operatorGates: observation.plan?.operatorGates ?? [],
    classificationHold: observation.classificationHold,
    executedActions: outcomes.filter(outcome => outcome.status === 'executed'),
    unexecutedActions: outcomes.filter(outcome => outcome.status === 'unexecuted'),
    skillExecution: summarySkillExecution(outcomes),
  };
}

function summarySkillExecution(outcomes: readonly WorkdayActionOutcome[]): WorkdaySkillExecutionSummary | null {
  return outcomes.some(outcome => outcome.kind === 'ADD_SKILL') ? skillSummaryFromOutcomes(outcomes) : null;
}
