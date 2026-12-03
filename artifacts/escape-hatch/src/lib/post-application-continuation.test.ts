import assert from 'node:assert/strict';
import test from 'node:test';
import type { Application } from './storage.ts';
import { recordedApplication, nextIndeedPosting, nextIndeedApplication, planIndeedApplicationBatch, isActiveApplicationBinding, reconcileLiveWorkplaceContradiction } from './post-application-continuation.ts';
import { evaluateOpportunityFit, evaluateWorkplaceEligibility, allowsAutomaticRecommendation } from './opportunity-fit.ts';

const a = (id: string, key: string, status: Application['status'] = 'saved', suffix = ''): Application => ({
  id, company: 'Synthetic employer', role: 'Engineer', url: 'https://www.indeed.com/viewjob?jk=' + key + suffix,
  status, priority: 'normal' as Application['priority'], notes: '', nextAction: '', updatedAt: '2026-01-01T00:00:00Z'
});
const done = a('done', '0123456789abcdef', 'applied');
const alias = a('alias', '0123456789abcdef', 'saved', '&from=search');
const next = a('next', '1111111111111111', 'saved', '&from=search');
test('exact recorded outcome remains available without fresh browser evidence', () => {
  const binding = { opportunityId: done.id, applicationUrl: done.url };
  assert.equal(recordedApplication(binding, [done]), done);
  assert.equal(recordedApplication({ ...binding, opportunityId: 'other' }, [done]), null);
  assert.equal(recordedApplication(binding, [{ ...done, status: 'saved' }]), null);
});
test('next route bypasses survey and skips applied aliases, closed and conflicting rows', () => {
  const conflict = { ...a('conflict', '2222222222222222'), reconciliationConflict: 'opportunity_url_changed' as const };
  assert.deepEqual(nextIndeedPosting([done, alias, conflict, a('closed', '3333333333333333', 'closed'), next], done.id), {
    url: 'https://www.indeed.com/viewjob?jk=1111111111111111', company: next.company, role: next.role
  });
  assert.equal(nextIndeedPosting([done, alias], done.id), null);
});
test('matching is deterministic, deduplicated, and distinguishes Java from JavaScript and C from C++', () => {
  const profile = { approvedAt: '2026-01-01T00:00:00Z', skills: ['Java', 'JavaScript', 'C', 'C++', 'Project Management', 'project management'] };
  const result = evaluateOpportunityFit(profile, 'JavaScript, C++, and project management.');
  assert.equal(result.state, 'evidence_available');
  assert.deepEqual(result.matched, ['JavaScript', 'C++', 'project management']);
  assert.deepEqual(result.notMentioned, ['Java', 'C']);
});
test('missing review or description does not invent a fit assessment', () => {
  assert.equal(evaluateOpportunityFit({ skills: ['Python'] }, 'Python').state, 'profile_review_required');
  assert.equal(evaluateOpportunityFit({ approvedAt: '2026-01-01', skills: ['Python'] }, '').state, 'description_required');
  assert.equal(evaluateOpportunityFit({ approvedAt: '2026-01-01', skills: [] }, 'Python').state, 'skills_required');
});

test('remote-only rejects explicit commute requirements even against a remote card', () => {
  const evidence = { workMode: 'Remote', jobDescription: 'Ability to Commute:\n\n- Example Town, NY 00000 (Required)\n\nWork Location: In person' };
  assert.equal(evaluateWorkplaceEligibility(evidence).state, 'required_commute');
  assert.equal(allowsAutomaticRecommendation(evidence, 'remote_only'), false);
  assert.equal(allowsAutomaticRecommendation(evidence, 'any'), true);
});
test('workplace evidence distinguishes hybrid, in-person, unknown, and explicit remote', () => {
  for (const workMode of ['Hybrid', 'On-site', 'In person', 'Remote / Hybrid']) {
    assert.equal(evaluateWorkplaceEligibility({ workMode }).state, 'non_remote_workplace');
  }
  assert.equal(evaluateWorkplaceEligibility({ jobDescription: 'Experience with remote desktop tools and remote interviews.' }).state, 'workplace_unverified');
  assert.equal(evaluateWorkplaceEligibility({ workMode: 'Remote', jobDescription: 'Work Location: In person' }).state, 'non_remote_workplace');
  assert.equal(evaluateWorkplaceEligibility({ jobDescription: 'Work Location: Remote' }).state, 'remote_confirmed');
  assert.equal(evaluateWorkplaceEligibility({ workMode: 'Fully remote' }).state, 'remote_confirmed');
});
test('Indeed continuation skips ineligible and unknown postings without changing recorded outcomes', () => {
  const onsite = { ...a('onsite', '2222222222222222'), workMode: 'In person' };
  const ambiguous = a('unknown', '3333333333333333');
  const remote = { ...next, workMode: 'Remote' };
  assert.equal(nextIndeedPosting([done, onsite, ambiguous, remote], done.id, 'remote_only')?.url, 'https://www.indeed.com/viewjob?jk=1111111111111111');
  assert.equal(nextIndeedPosting([done, onsite, ambiguous], done.id, 'remote_only'), null);
  assert.equal(nextIndeedPosting([done, onsite], done.id)?.url, onsite.url);
  const practice = { ...onsite, status: 'applied' as const };
  assert.equal(recordedApplication({ opportunityId: practice.id, applicationUrl: practice.url }, [practice]), practice);
});

test('managed dispatch and ordinary-browser link share the exact eligible candidate', () => {
  const remote = { ...next, workMode: 'Remote' };
  const misleading = { ...a('misleading', '2222222222222222'), workMode: 'Remote', jobDescription: 'Work Location: In person' };
  const candidates = [done, alias, misleading, remote];
  const target = nextIndeedApplication(candidates, done.id, 'remote_only');
  assert.equal(target, remote);
  assert.equal(target?.url, remote.url);
  assert.equal(nextIndeedPosting(candidates, done.id, 'remote_only')?.url, 'https://www.indeed.com/viewjob?jk=1111111111111111');
  assert.equal(nextIndeedApplication(candidates.map(item => item.id === remote.id ? { ...item, status: 'applied' } : item), done.id, 'remote_only'), null);
});

test('pending preparation or auth resume cannot drift to another opportunity or a closed job', () => {
  const binding = { opportunityId: next.id, applicationUrl: next.url };
  assert.equal(isActiveApplicationBinding(binding, binding, [next]), true);
  assert.equal(isActiveApplicationBinding(binding, { ...binding, opportunityId: alias.id }, [next, alias]), false);
  assert.equal(isActiveApplicationBinding(binding, { ...binding, applicationUrl: alias.url }, [next, alias]), false);
  assert.equal(isActiveApplicationBinding(binding, binding, [{ ...next, status: 'applied' }]), false);
  assert.equal(isActiveApplicationBinding(binding, binding, [{ ...next, reconciliationConflict: 'opportunity_url_changed' }]), false);
  const manual = { opportunityId: '', applicationUrl: 'https://jobs.example.com/apply/manual' };
  assert.equal(isActiveApplicationBinding(manual, manual, [done]), true);
  assert.equal(isActiveApplicationBinding({ opportunityId: '', applicationUrl: done.url }, { opportunityId: '', applicationUrl: done.url }, [done]), false);
});

test('live workplace contradiction updates workMode, preserves non-applied status, and advances to next remote-confirmed candidate', () => {
  const contradicted = { ...a('contradicted', '3333333333333333'), workMode: 'Remote' };
  const backup = { ...a('backup', '4444444444444444'), workMode: 'Remote' };
  const res = reconcileLiveWorkplaceContradiction(
    [done, contradicted, backup],
    { opportunityId: contradicted.id, applicationUrl: contradicted.url },
    'required_commute',
    '2026-11-25T12:00:00Z',
  );
  assert.equal(res.updated, true);
  const updatedRow = res.applications.find(item => item.id === contradicted.id);
  assert.equal(updatedRow?.status, 'saved');
  assert.equal(updatedRow?.workMode, 'Commute required (live posting)');
  assert.equal(res.next?.id, backup.id);
  // Bounded exclusion prevents cycling back to already-rejected candidates
  const second = reconcileLiveWorkplaceContradiction(
    res.applications,
    { opportunityId: backup.id, applicationUrl: backup.url },
    'non_remote_workplace',
    '2026-11-25T12:01:00Z',
    new Set([contradicted.id, backup.id]),
  );
  assert.equal(second.next, null);
});

test('saved Indeed batch resumes preparations, honors explicit apply, ranks priorities and collapses tracking aliases', () => {
  const original = [
    { ...a('alias', 'cccccccccccccccc', 'saved', '&from=search'), priority: 'normal' as const, workMode: 'Remote' },
    { ...a('unknown', 'dddddddddddddddd'), priority: 'high' as const },
    { ...a('high', 'cccccccccccccccc'), priority: 'high' as const, workMode: 'Remote' },
    { ...a('approved', 'bbbbbbbbbbbbbbbb'), workMode: 'Remote',
      opportunityDecision: { jobDesire: 'want' as const, applicationDecision: 'apply' as const, purpose: 'career' as const } },
    { ...a('resume', 'aaaaaaaaaaaaaaaa', 'preparing'), priority: 'low' as const, workMode: 'Remote' },
  ];
  const before = JSON.stringify(original);
  assert.deepEqual(planIndeedApplicationBatch(original, '', 'remote_only').map(item => item.id), ['resume', 'approved', 'high']);
  assert.deepEqual(planIndeedApplicationBatch(original, '', 'remote_only', 2).map(item => item.id), ['resume', 'approved']);
  assert.equal(nextIndeedApplication(original, '', 'remote_only')?.id, 'resume');
  assert.equal(JSON.stringify(original), before, 'planning must not mutate the applicant ledger');
});

test('batch excludes refused, practice, conflicting, submitted and already-completed posting aliases', () => {
  const completed = a('completed', '1111111111111111');
  const alias = a('alias', '1111111111111111', 'saved', '&from=search');
  const refused = { ...a('refused', '2222222222222222'), opportunityDecision:
    { jobDesire: 'want' as const, applicationDecision: 'do_not_apply' as const, purpose: 'career' as const } };
  const refusedAlias = a('refused-alias', '2222222222222222', 'saved', '&from=search');
  const practice = { ...a('practice', '3333333333333333'), opportunityDecision:
    { jobDesire: 'want' as const, applicationDecision: 'apply' as const, purpose: 'interview_practice' as const } };
  const practiceAlias = a('practice-alias', '3333333333333333', 'saved', '&from=search');
  const notWanted = { ...a('not-wanted', '4444444444444444'), opportunityDecision:
    { jobDesire: 'do_not_want' as const, applicationDecision: 'apply' as const, purpose: 'career' as const } };
  const notWantedAlias = a('not-wanted-alias', '4444444444444444', 'saved', '&from=search');
  const conflicted = { ...a('conflicted', '5555555555555555'), reconciliationConflict: 'opportunity_url_changed' as const };
  const submitted = { ...a('submitted', '6666666666666666', 'applied') };
  const submittedAlias = a('submitted-alias', '6666666666666666', 'saved', '&from=home');
  const valid = a('valid', '7777777777777777');
  const invalid = { ...a('invalid', '8888888888888888'), url: 'https://www.indeed.com/jobs?jk=8888888888888888' };
  const rows = [alias, completed, refusedAlias, refused, practiceAlias, practice, notWantedAlias, notWanted, conflicted, submitted, submittedAlias, invalid, valid];
  assert.deepEqual(planIndeedApplicationBatch(rows, completed.id).map(item => item.id), ['valid']);
  assert.equal(nextIndeedApplication(rows, completed.id)?.id, 'valid');
  assert.deepEqual(planIndeedApplicationBatch(rows, '', 'any', 0), []);
  assert.deepEqual(planIndeedApplicationBatch(rows, '', 'any', 101), []);
  assert.deepEqual(planIndeedApplicationBatch(rows, '', 'any', 1.5), []);
  assert.deepEqual(planIndeedApplicationBatch(rows, '', 'any', 25, new Set(['valid'])).map(item => item.id), ['alias']);
});
