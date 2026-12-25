import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import {
  applyWorkdaySkillPlan,
  executeWorkdayProfilePlan,
  planWorkdayProfileForPage,
  summarizeWorkdayPopulation,
  workdayProfileInputFromSources,
  workdayPopulationBlockers,
  type WorkdayPopulationObservation,
} from './workday-profile-population-adapter.ts';
import { planWorkdayProfilePopulation } from './workday-profile-population.ts';

const provenance = { source: 'resume', label: 'Synthetic reviewed resume', capturedAt: '2026-12-24T00:00:00.000Z' };

function reviewPageHtml() {
  return `<!doctype html><html><body>
    <div>Application Progress</div>
    <ul>
      <li>My Experience</li>
      <li aria-current="step">current step 5 of 5Review</li>
    </ul>
    <div>Review</div>
    <div role="button">Submit</div>
  </body></html>`;
}

function syntheticCareerProfile() {
  return {
    schema: 'escape-hatch-assist',
    version: 1,
    updatedAt: '2026-12-24T00:00:00.000Z',
    contact: { first_name: 'Synthetic', last_name: 'Applicant', email: 'synthetic@example.test' },
    links: [{ label: 'Portfolio', url: 'https://synthetic.example.test', provenance }],
    summary: '',
    skills: ['Python', 'SQL', 'JavaScript', 'Unmapped Fictional Skill'],
    projects: [],
    experience: [
      {
        id: 'exp-1', company: 'Synthetic Employer A', title: 'Synthetic Coordinator',
        dates: '01/2026 – Present', location: 'Synthetic Metro',
        bullets: ['Synthetic duty one.', 'Synthetic duty two.'], provenance,
      },
      {
        id: 'exp-2', company: 'Synthetic Employer B', title: 'Synthetic Lead',
        dates: '08/2023 – 01/2026', location: 'Synthetic Metro', bullets: [], provenance,
      },
    ],
    education: [
      {
        id: 'edu-1', institution: 'Synthetic College', credential: 'BS', fieldOfStudy: 'Mathematics',
        dates: '2016', details: '', provenance,
      },
    ],
    proposals: [],
    selectedExperienceId: 'exp-1',
  };
}

const workdayUrl = 'https://betmgminc.wd5.myworkdayjobs.com/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply/applyManually';

function skillScriptHtml() {
  return `<script>
      const input = document.querySelector('#skills--skills');
      const options = document.querySelector('#options');
      const pills = document.querySelector('#pills');
      const mapping = {
        'Python': 'Python (Programming Language)',
        'SQL': 'Structured Query Language (SQL)',
        'JavaScript': 'JavaScript'
      };
      let nextId = 2;
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const pill = mapping[input.value.trim()];
        if (!pill) { options.hidden = true; options.innerHTML = ''; return; }
        const existing = Array.from(pills.children).some(item => item.textContent === pill);
        options.innerHTML = existing ? '' : '<li role="option" id="opt-1" data-pill="' + pill + '">' + pill + ' not checked</li>';
        options.hidden = !options.innerHTML;
      });
      options.addEventListener('click', event => {
        const option = event.target.closest('[role="option"]');
        if (!option) return;
        const pill = document.createElement('li');
        pill.id = 'pill-CANDIDATE_SKILL_ITEM-' + nextId++;
        pill.textContent = option.dataset.pill;
        pills.appendChild(pill);
        input.value = '';
        options.hidden = true;
        options.innerHTML = '';
      });
    </script>`;
}

function skillPageHtml() {
  return `<!doctype html><html><body>
    <h1>My Experience</h1>
    <input type="file" aria-label="Resume">
    <button data-automation-id="bottom-navigation-next-button">Save and Continue</button>
    <section><h2 id="Skills-section">Skills</h2>
      <input id="skills--skills" role="combobox" aria-label="Type to Add Skills">
      <ul id="pills"><li id="pill-CANDIDATE_SKILL_ITEM-1">Python (Programming Language)</li></ul>
      <ul id="options" role="listbox" hidden></ul>
    </section>
    ${skillScriptHtml()}
  </body></html>`;
}

function fullExperiencePageHtml() {
  return `<!doctype html><html><body>
    <h1>My Experience</h1>
    <input type="file" aria-label="Resume">
    <button data-automation-id="bottom-navigation-next-button">Save and Continue</button>
    <section><h2>Work Experience</h2>
      <input id="workExperience-101--jobTitle" value="Synthetic Coordinator">
      <input id="workExperience-101--companyName">
      <input id="workExperience-101--location">
      <input type="checkbox" id="workExperience-101--currentlyWorkHere" checked>
      <div id="workExperience-101--startDate">current value is 1/2026</div>
      <textarea id="workExperience-101--roleDescription"></textarea>
    </section>
    <section><h2>Education</h2>
      <input id="education-102--schoolName">
      <button id="education-102--degree">BS</button>
      <input id="education-102--fieldOfStudy" role="combobox">
      <ul><li id="pill-EDU-1">Mathematics</li></ul>
      <div id="education-102--lastYearAttended">current value is 2010</div>
    </section>
    <section><h2>Websites</h2><input id="webAddress-103--url"></section>
    <section><h2>Social</h2><input id="socialNetworkAccounts--linkedInAccount"></section>
    <section><h2>Skills</h2>
      <input id="skills--skills" role="combobox" aria-label="Type to Add Skills">
      <ul id="pills"><li id="pill-CANDIDATE_SKILL_ITEM-1">Python (Programming Language)</li></ul>
      <ul id="options" role="listbox" hidden></ul>
    </section>
    ${skillScriptHtml()}
  </body></html>`;
}

function pickerScriptHtml(degreeOptions: string[] = ['Bachelor of Arts', 'Bachelor of Science', 'Master of Science']) {
  return `<script>
      const degreeButton = document.querySelector('#education-102--degree');
      const degreeList = document.querySelector('#degree-list');
      const degreeOptions = ${JSON.stringify(degreeOptions)};
      degreeButton.addEventListener('click', () => {
        degreeList.innerHTML = degreeOptions.map(name => '<li role="option">' + name + '</li>').join('');
        degreeList.hidden = false;
      });
      degreeList.addEventListener('click', event => {
        const option = event.target.closest('[role="option"]');
        if (!option) return;
        degreeButton.textContent = option.textContent;
        degreeList.hidden = true;
        degreeList.innerHTML = '';
      });
      const fieldInput = document.querySelector('#education-102--fieldOfStudy');
      const fieldPills = document.querySelector('#field-pills');
      const fieldOptions = document.querySelector('#field-options');
      const fields = ['Mathematics', 'Physics'];
      fieldInput.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const value = fieldInput.value.trim();
        const exists = Array.from(fieldPills.children).some(item => item.textContent === value);
        fieldOptions.innerHTML = fields.includes(value) && !exists ? '<li role="option">' + value + '</li>' : '';
        fieldOptions.hidden = !fieldOptions.innerHTML;
      });
      fieldOptions.addEventListener('click', event => {
        const option = event.target.closest('[role="option"]');
        if (!option) return;
        const pill = document.createElement('li');
        pill.id = 'pill-EDU-' + (fieldPills.children.length + 1);
        pill.textContent = option.textContent;
        fieldPills.appendChild(pill);
        fieldInput.value = '';
        fieldOptions.hidden = true;
        fieldOptions.innerHTML = '';
      });
    </script>`;
}

function pickerExperiencePageHtml(degreeOptions?: string[]) {
  return `<!doctype html><html><body>
    <h1>My Experience</h1>
    <input type="file" aria-label="Resume">
    <button data-automation-id="bottom-navigation-next-button">Save and Continue</button>
    <section><h2>Work Experience</h2>
      <input id="workExperience-201--jobTitle">
      <input id="workExperience-201--companyName">
      <input id="workExperience-201--location">
      <input type="checkbox" id="workExperience-201--currentlyWorkHere">
      <div id="workExperience-201--startDate">
        <input data-automation-id="dateSectionMonth-input" aria-label="Month">
        <input data-automation-id="dateSectionYear-input" aria-label="Year">
      </div>
      <div id="workExperience-201--endDate">
        <input data-automation-id="dateSectionMonth-input" aria-label="Month">
        <input data-automation-id="dateSectionYear-input" aria-label="Year">
      </div>
      <textarea id="workExperience-201--roleDescription"></textarea>
    </section>
    <section><h2>Education</h2>
      <input id="education-102--schoolName">
      <div data-automation-id="formField-degree">
        <button id="education-102--degree" aria-haspopup="listbox">Select One</button>
      </div>
      <ul id="degree-list" role="listbox" hidden></ul>
      <div data-automation-id="formField-field-of-study">
        <input id="education-102--fieldOfStudy" role="combobox">
        <ul id="field-pills"></ul>
        <ul id="field-options" role="listbox" hidden></ul>
      </div>
      <div id="education-102--firstYearAttended">
        <input data-automation-id="dateSectionYear-input" aria-label="From year">
      </div>
      <div id="education-102--lastYearAttended">
        <input data-automation-id="dateSectionYear-input" aria-label="To year">
      </div>
    </section>
    ${pickerScriptHtml(degreeOptions)}
  </body></html>`;
}

function pickerProfile(credential = 'Bachelor of Science') {
  return {
    schema: 'escape-hatch-assist',
    version: 1,
    updatedAt: '2026-12-24T00:00:00.000Z',
    contact: { first_name: 'Synthetic', last_name: 'Applicant', email: 'synthetic@example.test' },
    links: [],
    summary: '',
    skills: [],
    projects: [],
    experience: [{
      id: 'exp-1', company: 'Synthetic Employer A', title: 'Synthetic Coordinator',
      dates: '08/2023 – 01/2026', location: 'Synthetic Metro',
      bullets: ['Synthetic duty one.'], provenance,
    }],
    education: [{
      id: 'edu-1', institution: 'Synthetic College', credential, fieldOfStudy: 'Mathematics',
      dates: '2010 – 2016', details: '', provenance,
    }],
    proposals: [],
    selectedExperienceId: 'exp-1',
  };
}

function singleExperienceProfile() {
  return {
    schema: 'escape-hatch-assist',
    version: 1,
    updatedAt: '2026-12-24T00:00:00.000Z',
    contact: { first_name: 'Synthetic', last_name: 'Applicant', email: 'synthetic@example.test' },
    links: [{ label: 'Portfolio', url: 'https://synthetic.example.test', provenance }],
    summary: '',
    skills: ['Python', 'SQL'],
    projects: [],
    experience: [{
      id: 'exp-1', company: 'Synthetic Employer A', title: 'Synthetic Coordinator',
      dates: '01/2026 – Present', location: 'Synthetic Metro',
      bullets: ['Synthetic duty one.', 'Synthetic duty two.'], provenance,
    }],
    education: [{
      id: 'edu-1', institution: 'Synthetic College', credential: 'BS', fieldOfStudy: 'Mathematics',
      dates: '2016', details: '', provenance,
    }],
    proposals: [],
    selectedExperienceId: 'exp-1',
  };
}

test('reviewed career records map to Workday planner input without inventing dates or facts', () => {
  const input = workdayProfileInputFromSources({
    careerProfile: syntheticCareerProfile(),
    profile: { linkedin_url: 'https://www.linkedin.com/in/synthetic-profile' },
    resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
  });
  assert.equal(input.resume?.fileName, 'synthetic-resume.pdf');
  assert.equal(input.experiences?.[0].from, '01/2026');
  assert.equal(input.experiences?.[0].current, true);
  assert.equal(input.experiences?.[0].to, '');
  assert.equal(input.experiences?.[1].from, '08/2023');
  assert.equal(input.experiences?.[1].to, '01/2026');
  assert.equal(input.experiences?.[1].current, false);
  assert.equal(input.education?.[0].from, '');
  assert.equal(input.education?.[0].to, '2016');
  assert.deepEqual(input.websites, ['https://synthetic.example.test']);
  assert.equal(input.linkedinUrl, 'https://www.linkedin.com/in/synthetic-profile');
  assert.deepEqual(input.skills, ['Python', 'SQL', 'JavaScript', 'Unmapped Fictional Skill']);

  const plan = planWorkdayProfilePopulation('MY_EXPERIENCE', input);
  assert.equal(plan.actions.some(action => action.kind === 'UPLOAD_REVIEWED_RESUME'), true);
  assert.deepEqual(plan.holds.map(hold => [hold.code, hold.field]), [['UNSUPPORTED_SKILL', 'Unmapped Fictional Skill']]);
  assert.deepEqual(plan.actions.filter(action => action.kind === 'ADD_SKILL').map(action => action.pill),
    ['Python (Programming Language)', 'Structured Query Language (SQL)', 'JavaScript']);
});

test('absent or unreviewed profile data stays absent and produces explicit planner holds', () => {
  const input = workdayProfileInputFromSources({
    profile: { linkedin_url: 'https://www.linkedin.com/in/synthetic-profile' },
    resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: false },
  });
  assert.equal(input.experiences, undefined);
  assert.equal(input.education, undefined);
  assert.equal(input.skills, undefined);
  assert.equal(input.linkedinUrl, 'https://www.linkedin.com/in/synthetic-profile');
  const plan = planWorkdayProfilePopulation('MY_EXPERIENCE', input);
  assert.equal(plan.blocked, true);
  assert.ok(plan.holds.some(hold => hold.code === 'RESUME_NOT_REVIEWED'));
  assert.equal(plan.actions.some(action => action.kind === 'FILL_TEXT' || action.kind === 'FILL_DATE' || action.kind === 'ADD_SKILL'), false);
  assert.deepEqual(plan.actions, [{ kind: 'FILL_LINK', target: 'linkedin', value: 'https://www.linkedin.com/in/synthetic-profile' }]);
});

test('page planning accounts for every My Experience action with executed or unexecuted outcomes', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://betmgminc.wd5.myworkdayjobs.com/**', route =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: skillPageHtml() }));
    const page = await context.newPage();
    await page.goto(workdayUrl);
    const observation = await planWorkdayProfileForPage(page, {
      careerProfile: syntheticCareerProfile(),
      profile: { linkedin_url: 'https://www.linkedin.com/in/synthetic-profile' },
      resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    });
    assert.equal(observation.applicable, true);
    assert.equal(observation.owned, true);
    assert.equal(observation.step, 'MY_EXPERIENCE');
    assert.ok(observation.plan);
    const outcomes = await executeWorkdayProfilePlan(page, observation.plan!);
    assert.equal(outcomes.length, observation.plan!.actions.length);
    assert.equal(outcomes.every(outcome =>
      outcome.status === 'executed' || (outcome.status === 'unexecuted' && Boolean(outcome.reason))), true);
    const skills = outcomes.filter(outcome => outcome.kind === 'ADD_SKILL');
    assert.deepEqual(skills.map(outcome => [outcome.target, outcome.status, outcome.reason ?? outcome.effect]), [
      ['Python (Programming Language)', 'unexecuted', 'already_satisfied'],
      ['Structured Query Language (SQL)', 'executed', 'added'],
      ['JavaScript', 'executed', 'added'],
    ]);
    assert.equal(await page.locator('[id^="pill-CANDIDATE_SKILL_ITEM-"]').count(), 3);
    const again = await applyWorkdaySkillPlan(page, observation.plan!);
    assert.deepEqual(again, { added: 0, present: 3, skipped: 0 });
    const blockers = workdayPopulationBlockers(observation, outcomes);
    assert.ok(blockers.includes('workday:UNSUPPORTED_SKILL:Unmapped Fictional Skill'));
    assert.ok(blockers.includes('workday_unexecuted:FILL_TEXT:experience[0].employer:field_not_found'));
    const summary = summarizeWorkdayPopulation(observation, outcomes);
    assert.equal(summary.blocked, true);
    assert.equal(summary.actionKinds.ADD_SKILL, 3);
    assert.equal(summary.executedActions.length + summary.unexecutedActions.length, summary.actionCount);
    assert.equal(summary.skillExecution?.added, 2);
    assert.equal(summary.unexecutedActions.some(outcome => outcome.reason === 'not_attempted'), false);
    assert.equal(JSON.stringify(summary).includes('Synthetic Employer A'), false);
  } finally { await browser.close(); }
});

test('full My Experience page fills safe fields and reports unsupported picker actions as unexecuted', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://betmgminc.wd5.myworkdayjobs.com/**', route =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: fullExperiencePageHtml() }));
    const page = await context.newPage();
    await page.goto(workdayUrl);
    const sources = {
      careerProfile: singleExperienceProfile(),
      profile: { linkedin_url: 'https://www.linkedin.com/in/synthetic-profile' },
      resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    };
    const observation = await planWorkdayProfileForPage(page, sources);
    assert.equal(observation.step, 'MY_EXPERIENCE');
    const plan = observation.plan!;
    const outcomes = await executeWorkdayProfilePlan(page, plan);
    assert.equal(outcomes.length, plan.actions.length);
    assert.equal(outcomes.every(outcome =>
      outcome.status === 'executed' || (outcome.status === 'unexecuted' && Boolean(outcome.reason))), true);
    const find = (kind: string, target: string) => outcomes.find(outcome => outcome.kind === kind && outcome.target === target)!;
    assert.equal(find('UPLOAD_REVIEWED_RESUME', 'synthetic-resume.pdf').reason, 'resume_upload_handled_outside_adapter');
    assert.equal(find('FILL_TEXT', 'experience[0].employer').status, 'executed');
    assert.equal(find('FILL_TEXT', 'experience[0].title').reason, 'already_satisfied');
    assert.equal(find('FILL_TEXT', 'experience[0].location').status, 'executed');
    assert.equal(find('FILL_TEXT', 'experience[0].description').status, 'executed');
    assert.equal(find('FILL_DATE', 'experience[0].from').reason, 'already_satisfied');
    assert.equal(find('SELECT_CURRENT', 'experience[0].current').reason, 'already_satisfied');
    assert.equal(find('FILL_TEXT', 'education[0].school').status, 'executed');
    assert.equal(find('FILL_TEXT', 'education[0].degree').reason, 'already_satisfied');
    assert.equal(find('FILL_TEXT', 'education[0].fieldOfStudy').reason, 'already_satisfied');
    assert.equal(find('FILL_DATE', 'education[0].to').reason, 'date_picker_not_executed');
    assert.equal(find('ADD_SKILL', 'Python (Programming Language)').reason, 'already_satisfied');
    assert.equal(find('ADD_SKILL', 'Structured Query Language (SQL)').status, 'executed');
    assert.equal(find('FILL_LINK', 'websites').status, 'executed');
    assert.equal(find('FILL_LINK', 'linkedin').status, 'executed');
    assert.equal(await page.locator('#workExperience-101--companyName').inputValue(), 'Synthetic Employer A');
    assert.equal(await page.locator('#workExperience-101--jobTitle').inputValue(), 'Synthetic Coordinator');
    assert.equal(await page.locator('#workExperience-101--location').inputValue(), 'Synthetic Metro');
    assert.equal(await page.locator('#workExperience-101--roleDescription').inputValue(), 'Synthetic duty one. Synthetic duty two.');
    assert.equal(await page.locator('#workExperience-101--currentlyWorkHere').isChecked(), true);
    assert.equal(await page.locator('#education-102--schoolName').inputValue(), 'Synthetic College');
    assert.equal(await page.locator('#webAddress-103--url').inputValue(), 'https://synthetic.example.test');
    assert.equal(await page.locator('#socialNetworkAccounts--linkedInAccount').inputValue(), 'https://www.linkedin.com/in/synthetic-profile');
    assert.deepEqual(await page.locator('[id^="pill-CANDIDATE_SKILL_ITEM-"]').allTextContents(), [
      'Python (Programming Language)', 'Structured Query Language (SQL)',
    ]);
    const blockers = workdayPopulationBlockers(observation, outcomes);
    assert.ok(blockers.includes('workday_unexecuted:FILL_DATE:education[0].to:date_picker_not_executed'));
    assert.equal(blockers.includes('workday_unexecuted:FILL_DATE:experience[0].from:already_satisfied'), false);
    assert.equal(blockers.some(blocker => blocker.includes('experience[0].title')), false);
    const summary = summarizeWorkdayPopulation(observation, outcomes);
    assert.equal(summary.executedActions.length, 7);
    assert.equal(summary.unexecutedActions.length, plan.actions.length - 7);
    assert.equal(summary.executedActions.length + summary.unexecutedActions.length, plan.actions.length);
  } finally { await browser.close(); }
});

test('REVIEW reports OPERATOR_SUBMIT unexecuted and FINAL_SUBMIT does not block preparation', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const plan = planWorkdayProfilePopulation('REVIEW', {});
    const outcomes = await executeWorkdayProfilePlan(page, plan);
    assert.deepEqual(outcomes, [{
      kind: 'OPERATOR_SUBMIT', target: 'submit', status: 'unexecuted', reason: 'operator_gate_final_submit',
    }]);
    const observation: WorkdayPopulationObservation = {
      applicable: true, owned: true, step: 'REVIEW', plan, classificationHold: null,
    };
    assert.deepEqual(workdayPopulationBlockers(observation, outcomes), []);
    const summary = summarizeWorkdayPopulation(observation, outcomes);
    assert.deepEqual(summary.operatorGates, ['FINAL_SUBMIT']);
    assert.deepEqual(summary.executedActions, []);
    assert.equal(summary.unexecutedActions.length, 1);
    assert.equal(summary.unexecutedActions[0].reason, 'operator_gate_final_submit');
  } finally { await browser.close(); }
});

test('live-shaped Review page with a progress label is classified as REVIEW', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://betmgminc.wd5.myworkdayjobs.com/**', route =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: reviewPageHtml() }));
    const page = await context.newPage();
    await page.goto(workdayUrl);
    const observation = await planWorkdayProfileForPage(page, {
      profile: { linkedin_url: 'https://www.linkedin.com/in/synthetic-profile' },
      resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    });
    assert.equal(observation.applicable, true);
    assert.equal(observation.owned, true);
    assert.equal(observation.step, 'REVIEW');
    assert.equal(observation.classificationHold, null);
    assert.ok(observation.plan);
    assert.deepEqual(observation.plan!.operatorGates, ['FINAL_SUBMIT']);
    const outcomes = await executeWorkdayProfilePlan(page, observation.plan!);
    assert.deepEqual(outcomes, [{
      kind: 'OPERATOR_SUBMIT', target: 'submit', status: 'unexecuted', reason: 'operator_gate_final_submit',
    }]);
    assert.deepEqual(workdayPopulationBlockers(observation, outcomes), []);
  } finally { await browser.close(); }
});

test('unmapped question and operator-owned disclosure actions are reported unexecuted', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const questionPlan = planWorkdayProfilePopulation('APPLICATION_QUESTIONS', {
      questions: [{ key: 'synthetic-question', required: true, approvedAnswer: 'Synthetic answer' }],
    });
    const questionOutcomes = await executeWorkdayProfilePlan(page, questionPlan);
    assert.deepEqual(questionOutcomes, [{
      kind: 'ANSWER_REQUIRED_QUESTION', target: 'synthetic-question', status: 'unexecuted', reason: 'question_control_not_mapped',
    }]);
    const disclosurePlan = planWorkdayProfilePopulation('VOLUNTARY_DISCLOSURES', {
      voluntaryDisclosureFields: ['veteranStatus', 'gender'], termsAttestationAuthorized: true,
    });
    assert.equal(disclosurePlan.actions.length, 2);
    const disclosureOutcomes = await executeWorkdayProfilePlan(page, disclosurePlan);
    assert.equal(disclosureOutcomes.length, disclosurePlan.actions.length);
    assert.equal(disclosureOutcomes.every(outcome => outcome.status === 'unexecuted' && Boolean(outcome.reason)), true);
    assert.ok(disclosureOutcomes.some(outcome => outcome.kind === 'LEAVE_VOLUNTARY_BLANK' && outcome.reason === 'operator_gate_voluntary_disclosures'));
    assert.ok(disclosureOutcomes.some(outcome => outcome.kind === 'CHECK_TERMS_ATTESTATION' && outcome.reason === 'legal_attestation_requires_operator'));
    const observation: WorkdayPopulationObservation = {
      applicable: true, owned: true, step: 'VOLUNTARY_DISCLOSURES', plan: disclosurePlan, classificationHold: null,
    };
    const blockers = workdayPopulationBlockers(observation, disclosureOutcomes);
    assert.ok(blockers.includes('workday_operator_gate:VOLUNTARY_DISCLOSURES'));
    assert.ok(blockers.includes('workday_operator_gate:LEGAL_ATTESTATION'));
    assert.equal(blockers.some(blocker => blocker.includes('FINAL_SUBMIT')), false);
  } finally { await browser.close(); }
});

test('date month-year inputs, education years, degree dropdown and field of study picker execute and stay idempotent', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://betmgminc.wd5.myworkdayjobs.com/**', route =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: pickerExperiencePageHtml() }));
    const page = await context.newPage();
    await page.goto(workdayUrl);
    const sources = {
      careerProfile: pickerProfile(),
      resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    };
    const observation = await planWorkdayProfileForPage(page, sources);
    assert.equal(observation.step, 'MY_EXPERIENCE');
    const plan = observation.plan!;
    const outcomes = await executeWorkdayProfilePlan(page, plan);
    assert.equal(outcomes.length, plan.actions.length);
    const find = (kind: string, target: string) => outcomes.find(outcome => outcome.kind === kind && outcome.target === target)!;
    assert.equal(find('FILL_DATE', 'experience[0].from').status, 'executed');
    assert.equal(find('FILL_DATE', 'experience[0].from').effect, 'filled');
    assert.equal(find('FILL_DATE', 'experience[0].to').status, 'executed');
    assert.equal(find('FILL_TEXT', 'education[0].degree').status, 'executed');
    assert.equal(find('FILL_TEXT', 'education[0].fieldOfStudy').status, 'executed');
    assert.equal(find('FILL_TEXT', 'education[0].fieldOfStudy').effect, 'added');
    assert.equal(find('FILL_DATE', 'education[0].from').status, 'executed');
    assert.equal(find('FILL_DATE', 'education[0].to').status, 'executed');
    const startMonth = page.locator('#workExperience-201--startDate [data-automation-id="dateSectionMonth-input"]');
    const startYear = page.locator('#workExperience-201--startDate [data-automation-id="dateSectionYear-input"]');
    assert.equal(await startMonth.inputValue(), '8');
    assert.equal(await startYear.inputValue(), '2023');
    assert.equal(await page.locator('#workExperience-201--endDate [data-automation-id="dateSectionMonth-input"]').inputValue(), '1');
    assert.equal(await page.locator('#workExperience-201--endDate [data-automation-id="dateSectionYear-input"]').inputValue(), '2026');
    assert.equal(await page.locator('#education-102--degree').textContent(), 'Bachelor of Science');
    assert.deepEqual(await page.locator('#field-pills li').allTextContents(), ['Mathematics']);
    assert.equal(await page.locator('#education-102--firstYearAttended input').inputValue(), '2010');
    assert.equal(await page.locator('#education-102--lastYearAttended input').inputValue(), '2016');
    const blockers = workdayPopulationBlockers(observation, outcomes);
    assert.equal(blockers.some(blocker => /FILL_DATE|degree|fieldOfStudy/.test(blocker)), false);

    const again = await executeWorkdayProfilePlan(page, plan);
    assert.equal(again.filter(outcome => outcome.kind !== 'UPLOAD_REVIEWED_RESUME' && outcome.status === 'executed').length, 0);
    for (const target of ['experience[0].from', 'experience[0].to', 'education[0].from', 'education[0].to']) {
      assert.equal(again.find(outcome => outcome.kind === 'FILL_DATE' && outcome.target === target)!.reason, 'already_satisfied');
    }
    assert.equal(again.find(outcome => outcome.kind === 'FILL_TEXT' && outcome.target === 'education[0].degree')!.reason, 'already_satisfied');
    assert.equal(again.find(outcome => outcome.kind === 'FILL_TEXT' && outcome.target === 'education[0].fieldOfStudy')!.reason, 'already_satisfied');
  } finally { await browser.close(); }
});

test('a bare degree level never guesses between two degree options', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://betmgminc.wd5.myworkdayjobs.com/**', route =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: pickerExperiencePageHtml() }));
    const page = await context.newPage();
    await page.goto(workdayUrl);
    const observation = await planWorkdayProfileForPage(page, {
      careerProfile: pickerProfile('BS'),
      resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    });
    const outcomes = await executeWorkdayProfilePlan(page, observation.plan!);
    const degree = outcomes.find(outcome => outcome.kind === 'FILL_TEXT' && outcome.target === 'education[0].degree')!;
    assert.equal(degree.status, 'unexecuted');
    assert.equal(degree.reason, 'degree_option_ambiguous');
    assert.equal(await page.locator('#education-102--degree').textContent(), 'Select One');
  } finally { await browser.close(); }
});

test('non-Workday pages never plan or apply Workday actions', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.route('https://jobs.example.test/**', route =>
      route.fulfill({ contentType: 'text/html', body: '<h1>My Experience</h1><input id="skills--skills">' }));
    const page = await context.newPage();
    await page.goto('https://jobs.example.test/apply');
    const observation = await planWorkdayProfileForPage(page, {
      careerProfile: syntheticCareerProfile(),
      resume: { fileName: 'synthetic-resume.pdf', approved: true, reviewed: true },
    });
    assert.deepEqual(observation, { applicable: false, owned: false, step: null, plan: null, classificationHold: null });
    assert.deepEqual(workdayPopulationBlockers(observation), []);
  } finally { await browser.close(); }
});
