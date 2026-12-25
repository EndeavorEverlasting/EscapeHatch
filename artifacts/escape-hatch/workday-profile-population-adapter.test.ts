import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import {
  applyWorkdaySkillPlan,
  planWorkdayProfileForPage,
  summarizeWorkdayPopulation,
  workdayProfileInputFromSources,
  workdayPopulationBlockers,
} from './workday-profile-population-adapter.ts';
import { planWorkdayProfilePopulation } from './workday-profile-population.ts';

const provenance = { source: 'resume', label: 'Synthetic reviewed resume', capturedAt: '2026-12-24T00:00:00.000Z' };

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
    <script>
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
    </script>
  </body></html>`;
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

test('page planning classifies My Experience and executes only skill-pill actions idempotently', async () => {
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
    const execution = await applyWorkdaySkillPlan(page, observation.plan!);
    assert.deepEqual(execution, { added: 2, present: 1, skipped: 0 });
    assert.equal(await page.locator('[id^="pill-CANDIDATE_SKILL_ITEM-"]').count(), 3);
    const again = await applyWorkdaySkillPlan(page, observation.plan!);
    assert.deepEqual(again, { added: 0, present: 3, skipped: 0 });
    const blockers = workdayPopulationBlockers(observation);
    assert.ok(blockers.includes('workday:UNSUPPORTED_SKILL:Unmapped Fictional Skill'));
    const summary = summarizeWorkdayPopulation(observation, execution);
    assert.equal(summary.blocked, true);
    assert.equal(summary.actionKinds.ADD_SKILL, 3);
    assert.equal(summary.skillExecution?.added, 2);
    assert.equal(JSON.stringify(summary).includes('Synthetic Employer A'), false);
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
