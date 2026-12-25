import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  WORKDAY_SKILL_PILLS,
  planWorkdayProfilePopulation,
  type WorkdayApplicantProfileInput,
} from './workday-profile-population.ts';

function syntheticProfile(overrides: Partial<WorkdayApplicantProfileInput> = {}): WorkdayApplicantProfileInput {
  return {
    resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    experiences: [
      {
        employer: 'Synthetic Employer A',
        title: 'Synthetic Coordinator',
        location: 'Synthetic Metro',
        current: true,
        from: '01/2026',
        description: 'Synthetic duty one.',
      },
      {
        employer: 'Synthetic Employer B',
        title: 'Synthetic Lead',
        current: false,
        from: '08/2023',
        to: '01/2026',
      },
    ],
    education: [
      { school: 'Synthetic College', degree: 'BS', fieldOfStudy: 'Mathematics', to: '2016' },
    ],
    skills: ['Python', 'SQL', 'JavaScript', 'PowerShell', 'Project Management', 'Stakeholder Management', 'Risk Management', 'Technical Documentation'],
    websites: ['https://synthetic.example.test'],
    linkedinUrl: 'https://www.linkedin.com/in/synthetic-profile',
    questions: [
      { key: 'work_authorization', required: true, approvedAnswer: 'Yes' },
      { key: 'sponsorship', required: true, approvedAnswer: 'No' },
      { key: 'preferred_pronouns', required: false },
    ],
    voluntaryDisclosureFields: ['veteranStatus', 'gender', 'hispanicOrLatino', 'race'],
    termsAttestationAuthorized: true,
    ...overrides,
  };
}

test('complete MY_EXPERIENCE profile plans actions with observed Workday skill pills and no holds', () => {
  const plan = planWorkdayProfilePopulation('MY_EXPERIENCE', syntheticProfile());
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.holds, []);
  assert.deepEqual(plan.operatorGates, []);
  assert.ok(plan.actions.some(a => a.kind === 'UPLOAD_REVIEWED_RESUME' && a.fileName === 'synthetic-resume.pdf'));
  assert.ok(plan.actions.some(a => a.kind === 'SELECT_CURRENT' && a.target === 'experience[0].current' && a.current));
  assert.ok(plan.actions.some(a => a.kind === 'FILL_DATE' && a.target === 'experience[1].to' && a.value === '01/2026'));
  assert.ok(plan.actions.some(a => a.kind === 'FILL_TEXT' && a.target === 'education[0].fieldOfStudy' && a.value === 'Mathematics'));
  assert.equal(plan.actions.some(a => a.kind === 'FILL_DATE' && a.target === 'education[0].from'), false, 'missing start year is omitted, not invented');
  const skills = plan.actions.filter(a => a.kind === 'ADD_SKILL');
  assert.equal(skills.length, 8);
  assert.ok(skills.some(a => a.kind === 'ADD_SKILL' && a.query === 'Python' && a.pill === 'Python (Programming Language)'));
  assert.ok(skills.some(a => a.kind === 'ADD_SKILL' && a.query === 'SQL' && a.pill === 'Structured Query Language (SQL)'));
  assert.ok(skills.some(a => a.kind === 'ADD_SKILL' && a.query === 'Technical Documentation' && a.pill === 'Technical Documents'));
  assert.ok(plan.actions.some(a => a.kind === 'FILL_LINK' && a.target === 'websites'));
  assert.ok(plan.actions.some(a => a.kind === 'FILL_LINK' && a.target === 'linkedin'));
});

test('MY_EXPERIENCE holds instead of inventing missing or contradictory facts', () => {
  const plan = planWorkdayProfilePopulation('MY_EXPERIENCE', syntheticProfile({
    resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: false },
    experiences: [
      { employer: 'Synthetic Employer', title: '', current: true, from: '13/2026', to: '12/2026' },
      { employer: 'Synthetic Past', title: 'Synthetic Role', current: false, from: '2023-08' },
    ],
    education: [{ school: 'Synthetic College', degree: 'BS', to: '16' }],
    skills: ['Python', 'Unmapped Fictional Skill'],
    websites: ['http://insecure.example.test', 'https://user:pass@example.test'],
    linkedinUrl: 'https://example.test/not-linkedin',
  }));
  assert.equal(plan.blocked, true);
  const codes = plan.holds.map(h => h.code);
  assert.ok(codes.includes('RESUME_NOT_REVIEWED'));
  assert.ok(codes.includes('MISSING_EXPERIENCE_REQUIRED'));
  assert.ok(codes.includes('INVALID_WORKDAY_MONTH'));
  assert.ok(codes.includes('CURRENT_ROLE_HAS_END_MONTH'));
  assert.ok(codes.includes('INVALID_EDUCATION_YEAR'));
  assert.ok(codes.includes('UNSUPPORTED_SKILL'));
  assert.ok(codes.includes('INVALID_LINK'));
  assert.equal(plan.actions.filter(a => a.kind === 'ADD_SKILL').length, 1);
});

test('APPLICATION_QUESTIONS uses approved answers only and holds missing required answers', () => {
  const plan = planWorkdayProfilePopulation('APPLICATION_QUESTIONS', syntheticProfile({
    questions: [
      { key: 'work_authorization', required: true, approvedAnswer: 'Yes' },
      { key: 'gaming_license', required: true },
      { key: 'preferred_pronouns', required: false },
    ],
  }));
  assert.equal(plan.blocked, true);
  assert.deepEqual(plan.operatorGates, []);
  const answers = plan.actions.filter(a => a.kind === 'ANSWER_REQUIRED_QUESTION');
  assert.deepEqual(answers, [{ kind: 'ANSWER_REQUIRED_QUESTION', questionKey: 'work_authorization', value: 'Yes' }]);
  assert.deepEqual(plan.holds.map(h => [h.code, h.field]), [['MISSING_REQUIRED_ANSWER', 'gaming_license']]);
});

test('VOLUNTARY_DISCLOSURES leaves EEO blank and requires explicit attestation authorization', () => {
  const allowed = planWorkdayProfilePopulation('VOLUNTARY_DISCLOSURES', syntheticProfile());
  assert.equal(allowed.blocked, false);
  assert.deepEqual(allowed.operatorGates, ['VOLUNTARY_DISCLOSURES', 'LEGAL_ATTESTATION']);
  assert.deepEqual(allowed.actions.find(a => a.kind === 'LEAVE_VOLUNTARY_BLANK'), {
    kind: 'LEAVE_VOLUNTARY_BLANK',
    fields: ['veteranStatus', 'gender', 'hispanicOrLatino', 'race'],
  });
  assert.ok(allowed.actions.some(a => a.kind === 'CHECK_TERMS_ATTESTATION'));

  const blocked = planWorkdayProfilePopulation('VOLUNTARY_DISCLOSURES', syntheticProfile({ termsAttestationAuthorized: false }));
  assert.equal(blocked.blocked, true);
  assert.ok(blocked.holds.some(h => h.code === 'ATTESTATION_NOT_AUTHORIZED'));
  assert.equal(blocked.actions.some(a => a.kind === 'CHECK_TERMS_ATTESTATION'), false);
});

test('REVIEW never plans a field fill or automated submit, and keeps final Submit operator-owned', () => {
  const plan = planWorkdayProfilePopulation('REVIEW', syntheticProfile());
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.actions, [{ kind: 'OPERATOR_SUBMIT', reason: 'Review page only; final Submit stays with the operator.' }]);
  assert.deepEqual(plan.operatorGates, ['FINAL_SUBMIT']);
  assert.equal(plan.actions.some(a => a.kind.startsWith('FILL_')), false);
});

test('unowned steps hold and the cold skill map keeps queries distinct from Workday pills', () => {
  for (const step of ['ACCOUNT_GATE', 'MY_INFORMATION', 'CONFIRMATION'] as const) {
    const plan = planWorkdayProfilePopulation(step, syntheticProfile());
    assert.equal(plan.blocked, true);
    assert.equal(plan.holds[0].code, 'UNSUPPORTED_STEP');
  }
  assert.equal(WORKDAY_SKILL_PILLS['technicalDocumentation'], undefined);
  assert.deepEqual(WORKDAY_SKILL_PILLS['technical documentation'], { query: 'Technical Documentation', pill: 'Technical Documents' });
});

test('decision model and reconciliation documents name the frozen parity surface', async () => {
  const doc = await fs.readFile(
    new URL('../../docs/agent/WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md', import.meta.url),
    'utf8',
  );
  for (const token of ['MY_EXPERIENCE', 'APPLICATION_QUESTIONS', 'VOLUNTARY_DISCLOSURES', 'REVIEW', 'skill', 'operator', 'plan']) {
    assert.ok(doc.includes(token), `document names ${token}`);
  }
});
