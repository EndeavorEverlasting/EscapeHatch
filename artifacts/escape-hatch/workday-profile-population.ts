/**
 * Workday (BetMGM) profile population — deterministic decision model.
 *
 * Non-deterministic exploration of the live application produced the model in
 * docs/agent/WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md.
 * This module freezes the repeatable plan: what to fill, where to hold, and
 * which gates stay operator-owned. It never touches a browser, filesystem or
 * credential. Applicant values are inputs; they are never hardcoded here.
 *
 * Issue: #267 · Parent: #69
 */
import type { WorkdayStep } from './workday-traversal.ts';

export type WorkdayPopulationStep =
  | 'MY_EXPERIENCE'
  | 'APPLICATION_QUESTIONS'
  | 'VOLUNTARY_DISCLOSURES'
  | 'REVIEW';

export type WorkdayExperienceInput = {
  employer?: string;
  title?: string;
  location?: string;
  current?: boolean;
  from?: string;
  to?: string;
  description?: string;
};

export type WorkdayEducationInput = {
  school?: string;
  degree?: string;
  fieldOfStudy?: string;
  gpa?: string;
  from?: string;
  to?: string;
};

export type WorkdayQuestionInput = {
  key: string;
  required: boolean;
  approvedAnswer?: string;
};

export type WorkdayApplicantProfileInput = {
  resume?: { fileName?: string; approved?: boolean; reviewed?: boolean };
  experiences?: WorkdayExperienceInput[];
  education?: WorkdayEducationInput[];
  skills?: string[];
  websites?: string[];
  linkedinUrl?: string;
  questions?: WorkdayQuestionInput[];
  voluntaryDisclosureFields?: string[];
  termsAttestationAuthorized?: boolean;
};

export type WorkdayPopulationHoldCode =
  | 'UNSUPPORTED_STEP'
  | 'RESUME_NOT_REVIEWED'
  | 'MISSING_EXPERIENCE_REQUIRED'
  | 'INVALID_WORKDAY_MONTH'
  | 'CURRENT_ROLE_HAS_END_MONTH'
  | 'INVALID_EDUCATION_YEAR'
  | 'UNSUPPORTED_SKILL'
  | 'INVALID_LINK'
  | 'MISSING_REQUIRED_ANSWER'
  | 'ATTESTATION_NOT_AUTHORIZED';

export type WorkdayOperatorGate =
  | 'VOLUNTARY_DISCLOSURES'
  | 'LEGAL_ATTESTATION'
  | 'FINAL_SUBMIT';

export type WorkdayPopulationHold = {
  code: WorkdayPopulationHoldCode;
  field?: string;
  reason: string;
};

export type WorkdayPopulationAction =
  | { kind: 'UPLOAD_REVIEWED_RESUME'; fileName: string }
  | { kind: 'FILL_TEXT'; target: string; value: string }
  | { kind: 'SELECT_CURRENT'; target: string; current: boolean }
  | { kind: 'FILL_DATE'; target: string; value: string }
  | { kind: 'ADD_SKILL'; query: string; pill: string }
  | { kind: 'FILL_LINK'; target: 'websites' | 'linkedin'; value: string }
  | { kind: 'ANSWER_REQUIRED_QUESTION'; questionKey: string; value: string }
  | { kind: 'LEAVE_VOLUNTARY_BLANK'; fields: string[] }
  | { kind: 'CHECK_TERMS_ATTESTATION'; reason: string }
  | { kind: 'OPERATOR_SUBMIT'; reason: string };

export type WorkdayPopulationPlan = {
  step: WorkdayStep;
  actions: WorkdayPopulationAction[];
  holds: WorkdayPopulationHold[];
  operatorGates: WorkdayOperatorGate[];
  blocked: boolean;
};

/** Cold mapping observed on the BetMGM Workday tenant. Query != displayed pill. */
export const WORKDAY_SKILL_PILLS: Readonly<Record<string, { query: string; pill: string }>> = {
  python: { query: 'Python', pill: 'Python (Programming Language)' },
  sql: { query: 'SQL', pill: 'Structured Query Language (SQL)' },
  javascript: { query: 'JavaScript', pill: 'JavaScript' },
  powershell: { query: 'PowerShell', pill: 'PowerShell' },
  'project management': { query: 'Project Management', pill: 'Project Management' },
  'stakeholder management': { query: 'Stakeholder Management', pill: 'Stakeholder Management' },
  'risk management': { query: 'Risk Management', pill: 'Risk Management' },
  'technical documentation': { query: 'Technical Documentation', pill: 'Technical Documents' },
};

const MONTH_YEAR = /^(0[1-9]|1[0-2])\/\d{4}$/;
const YEAR = /^(19|20)\d{2}$/;

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function isHttpsLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isLinkedInLink(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com'))
    );
  } catch {
    return false;
  }
}

/**
 * Deterministic plan for one Workday step. Missing facts and ambiguous skill
 * names hold instead of inventing values. Voluntary disclosures, attestations
 * and final Submit remain explicit operator gates.
 */
export function planWorkdayProfilePopulation(
  step: WorkdayStep,
  input: WorkdayApplicantProfileInput,
): WorkdayPopulationPlan {
  const actions: WorkdayPopulationAction[] = [];
  const holds: WorkdayPopulationHold[] = [];
  const operatorGates: WorkdayOperatorGate[] = [];

  if (
    step !== 'MY_EXPERIENCE' &&
    step !== 'APPLICATION_QUESTIONS' &&
    step !== 'VOLUNTARY_DISCLOSURES' &&
    step !== 'REVIEW'
  ) {
    holds.push({
      code: 'UNSUPPORTED_STEP',
      reason: `Profile population does not own the ${step} step.`,
    });
    return { step, actions, holds, operatorGates, blocked: true };
  }

  if (step === 'MY_EXPERIENCE') {
    const resume = input.resume;
    if (resume?.approved === true && resume.reviewed === true && clean(resume.fileName)) {
      actions.push({ kind: 'UPLOAD_REVIEWED_RESUME', fileName: clean(resume.fileName) });
    } else {
      holds.push({
        code: 'RESUME_NOT_REVIEWED',
        field: 'resume',
        reason: 'An approved and reviewed résumé document is required before upload planning.',
      });
    }

    (input.experiences ?? []).forEach((experience, index) => {
      const prefix = `experience[${index}]`;
      const employer = clean(experience.employer);
      const title = clean(experience.title);
      const location = clean(experience.location);
      const from = clean(experience.from);
      const to = clean(experience.to);
      const current = experience.current === true;
      if (!employer) {
        holds.push({ code: 'MISSING_EXPERIENCE_REQUIRED', field: `${prefix}.employer`, reason: 'Employer is required.' });
      } else {
        actions.push({ kind: 'FILL_TEXT', target: `${prefix}.employer`, value: employer });
      }
      if (!title) {
        holds.push({ code: 'MISSING_EXPERIENCE_REQUIRED', field: `${prefix}.title`, reason: 'Job title is required.' });
      } else {
        actions.push({ kind: 'FILL_TEXT', target: `${prefix}.title`, value: title });
      }
      if (location) actions.push({ kind: 'FILL_TEXT', target: `${prefix}.location`, value: location });
      if (!from) {
        holds.push({ code: 'MISSING_EXPERIENCE_REQUIRED', field: `${prefix}.from`, reason: 'Start month is required.' });
      } else if (!MONTH_YEAR.test(from)) {
        holds.push({ code: 'INVALID_WORKDAY_MONTH', field: `${prefix}.from`, reason: 'Use Workday month format MM/YYYY.' });
      } else {
        actions.push({ kind: 'FILL_DATE', target: `${prefix}.from`, value: from });
      }
      if (current) {
        actions.push({ kind: 'SELECT_CURRENT', target: `${prefix}.current`, current: true });
        if (to) {
          holds.push({ code: 'CURRENT_ROLE_HAS_END_MONTH', field: `${prefix}.to`, reason: 'A current role must not carry an end month.' });
        }
      } else {
        actions.push({ kind: 'SELECT_CURRENT', target: `${prefix}.current`, current: false });
        if (!to) {
          holds.push({ code: 'MISSING_EXPERIENCE_REQUIRED', field: `${prefix}.to`, reason: 'End month is required for a past role.' });
        } else if (!MONTH_YEAR.test(to)) {
          holds.push({ code: 'INVALID_WORKDAY_MONTH', field: `${prefix}.to`, reason: 'Use Workday month format MM/YYYY.' });
        } else {
          actions.push({ kind: 'FILL_DATE', target: `${prefix}.to`, value: to });
        }
      }
      const description = clean(experience.description);
      if (description) actions.push({ kind: 'FILL_TEXT', target: `${prefix}.description`, value: description });
    });

    (input.education ?? []).forEach((education, index) => {
      const prefix = `education[${index}]`;
      const school = clean(education.school);
      const degree = clean(education.degree);
      const fieldOfStudy = clean(education.fieldOfStudy);
      const gpa = clean(education.gpa);
      const from = clean(education.from);
      const to = clean(education.to);
      if (!school) {
        holds.push({ code: 'MISSING_EXPERIENCE_REQUIRED', field: `${prefix}.school`, reason: 'School is required.' });
      } else {
        actions.push({ kind: 'FILL_TEXT', target: `${prefix}.school`, value: school });
      }
      if (!degree) {
        holds.push({ code: 'MISSING_EXPERIENCE_REQUIRED', field: `${prefix}.degree`, reason: 'Degree is required.' });
      } else {
        actions.push({ kind: 'FILL_TEXT', target: `${prefix}.degree`, value: degree });
      }
      if (fieldOfStudy) actions.push({ kind: 'FILL_TEXT', target: `${prefix}.fieldOfStudy`, value: fieldOfStudy });
      if (gpa) actions.push({ kind: 'FILL_TEXT', target: `${prefix}.gpa`, value: gpa });
      if (from) {
        if (!YEAR.test(from)) {
          holds.push({ code: 'INVALID_EDUCATION_YEAR', field: `${prefix}.from`, reason: 'Education year must be four digits.' });
        } else {
          actions.push({ kind: 'FILL_DATE', target: `${prefix}.from`, value: from });
        }
      }
      if (to) {
        if (!YEAR.test(to)) {
          holds.push({ code: 'INVALID_EDUCATION_YEAR', field: `${prefix}.to`, reason: 'Education year must be four digits.' });
        } else {
          actions.push({ kind: 'FILL_DATE', target: `${prefix}.to`, value: to });
        }
      }
    });

    const seenPills = new Set<string>();
    for (const raw of input.skills ?? []) {
      const skill = clean(raw);
      if (!skill) continue;
      const mapped = WORKDAY_SKILL_PILLS[skill.toLowerCase()];
      if (!mapped) {
        holds.push({ code: 'UNSUPPORTED_SKILL', field: skill, reason: 'No cold Workday pill mapping exists for this skill.' });
        continue;
      }
      if (seenPills.has(mapped.pill)) continue;
      seenPills.add(mapped.pill);
      actions.push({ kind: 'ADD_SKILL', query: mapped.query, pill: mapped.pill });
    }

    (input.websites ?? []).forEach((raw, index) => {
      const value = clean(raw);
      if (!value) return;
      if (!isHttpsLink(value)) {
        holds.push({ code: 'INVALID_LINK', field: `websites[${index}]`, reason: 'Website must be an https URL without credentials.' });
      } else {
        actions.push({ kind: 'FILL_LINK', target: 'websites', value });
      }
    });
    const linkedin = clean(input.linkedinUrl);
    if (linkedin) {
      if (!isLinkedInLink(linkedin)) {
        holds.push({ code: 'INVALID_LINK', field: 'linkedinUrl', reason: 'LinkedIn must be an https linkedin.com URL without credentials.' });
      } else {
        actions.push({ kind: 'FILL_LINK', target: 'linkedin', value: linkedin });
      }
    }
  }

  if (step === 'APPLICATION_QUESTIONS') {
    for (const question of input.questions ?? []) {
      const key = clean(question.key);
      const answer = clean(question.approvedAnswer);
      if (!answer) {
        if (question.required) {
          holds.push({
            code: 'MISSING_REQUIRED_ANSWER',
            field: key,
            reason: 'Required question has no approved answer.',
          });
        }
        continue;
      }
      actions.push({ kind: 'ANSWER_REQUIRED_QUESTION', questionKey: key, value: answer });
    }
  }

  if (step === 'VOLUNTARY_DISCLOSURES') {
    const fields = (input.voluntaryDisclosureFields ?? []).map(clean).filter(Boolean);
    if (fields.length) {
      actions.push({ kind: 'LEAVE_VOLUNTARY_BLANK', fields });
    }
    operatorGates.push('VOLUNTARY_DISCLOSURES');
    if (input.termsAttestationAuthorized === true) {
      operatorGates.push('LEGAL_ATTESTATION');
      actions.push({
        kind: 'CHECK_TERMS_ATTESTATION',
        reason: 'Operator explicitly authorized this legal attestation for this application.',
      });
    } else {
      holds.push({
        code: 'ATTESTATION_NOT_AUTHORIZED',
        field: 'termsAndConditions',
        reason: 'A legal attestation needs explicit current operator authorization.',
      });
    }
  }

  if (step === 'REVIEW') {
    operatorGates.push('FINAL_SUBMIT');
    actions.push({ kind: 'OPERATOR_SUBMIT', reason: 'Review page only; final Submit stays with the operator.' });
  }

  return { step, actions, holds, operatorGates, blocked: holds.length > 0 };
}
