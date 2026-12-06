/** Applicant-owned interview evidence. Claims are testimony, not verification. */
export const INTERVIEW_KEY = 'escape-hatch-interview-practice-v1';
export const INTERVIEW_SCHEMA = 'escapehatch/interview-practice/v1';
export type Owner = { ownerId: string; workspaceId: string };
export type AccoladeDraft = { title: string; situation: string; task: string; action: string; result: string; limits: string; tags: string[]; sourceRef: string };
export type Accolade = AccoladeDraft & { id: string; revision: number; recordedAt: string; evidence: 'user_attested' };
export type OpportunityContext = { id: string; url: string; company: string; role: string; jobDescription?: string };
export type PracticeQuestion = { id: string; opportunityKey: string; kind: 'role' | 'behavioral' | 'accolade'; text: string; accoladeId: string | null; revision: number | null };
export const REVIEW_FIELDS = ['situation', 'task', 'action', 'result', 'limits'] as const;
export type ReviewField = typeof REVIEW_FIELDS[number];
export type PracticeAttempt = { id: string; question: PracticeQuestion; answer: string; reviewed: ReviewField[]; nextFocus: string; recordedAt: string };
export type InterviewBank = Owner & { schema: typeof INTERVIEW_SCHEMA; accolades: Accolade[]; attempts: PracticeAttempt[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const text = (v: unknown, max = 6000): v is string => typeof v === 'string' && v.length <= max;
const required = (v: unknown, max = 6000): v is string => text(v, max) && Boolean(v.trim());
const date = (v: unknown): v is string => text(v, 40) && Number.isFinite(Date.parse(v));
const uuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const draftKeys = ['title', 'situation', 'task', 'action', 'result', 'limits', 'tags', 'sourceRef'];
const validDraft = (v: Record<string, unknown>) => required(v.title, 200) && ['situation', 'task', 'action', 'result', 'limits'].every(k => required(v[k])) && text(v.sourceRef, 1000) && Array.isArray(v.tags) && v.tags.length <= 20 && v.tags.every(tag => required(tag, 80));
const validQuestion = (v: unknown): v is PracticeQuestion => record(v) && only(v, ['id', 'opportunityKey', 'kind', 'text', 'accoladeId', 'revision']) && required(v.id, 12000) && required(v.opportunityKey, 8000) && required(v.text, 2000) && (v.kind === 'accolade' ? uuid(v.accoladeId) && Number.isSafeInteger(v.revision) && Number(v.revision) > 0 : (v.kind === 'role' || v.kind === 'behavioral') && v.accoladeId === null && v.revision === null);

export function parseInterviewBank(value: unknown): InterviewBank | null {
  if (!record(value) || !only(value, ['schema', 'ownerId', 'workspaceId', 'accolades', 'attempts']) || value.schema !== INTERVIEW_SCHEMA || !uuid(value.ownerId) || !uuid(value.workspaceId) || !Array.isArray(value.accolades) || !Array.isArray(value.attempts) || value.accolades.length > 500 || value.attempts.length > 1000) return null;
  const revisions = new Map<string, number>();
  for (const a of value.accolades) {
    if (!record(a) || !only(a, [...draftKeys, 'id', 'revision', 'recordedAt', 'evidence']) || !validDraft(a) || !uuid(a.id) || !date(a.recordedAt) || a.evidence !== 'user_attested' || a.revision !== (revisions.get(a.id) || 0) + 1) return null;
    revisions.set(a.id, Number(a.revision));
  }
  const attemptIds = new Set<string>();
  for (const a of value.attempts) {
    if (!record(a) || !only(a, ['id', 'question', 'answer', 'reviewed', 'nextFocus', 'recordedAt']) || !uuid(a.id) || attemptIds.has(a.id) || !date(a.recordedAt) || !validQuestion(a.question) || !required(a.answer) || !text(a.nextFocus, 1000) || !Array.isArray(a.reviewed) || new Set(a.reviewed).size !== a.reviewed.length || !a.reviewed.every(f => REVIEW_FIELDS.includes(f))) return null;
    const q = a.question;
    if (q.accoladeId !== null && (revisions.get(q.accoladeId) || 0) < (q.revision || 0)) return null;
    attemptIds.add(a.id);
  }
  // Keep enough room for the existing managed workspace and reject rather than trim history.
  if (JSON.stringify(value).length > 350000) return null;
  return value as InterviewBank;
}

export function belongsTo(bank: InterviewBank, owner: Owner | null): boolean {
  return Boolean(owner && bank.ownerId === owner.ownerId && bank.workspaceId === owner.workspaceId);
}
export function emptyInterviewBank(owner: Owner): InterviewBank {
  return { schema: INTERVIEW_SCHEMA, ownerId: owner.ownerId, workspaceId: owner.workspaceId, accolades: [], attempts: [] };
}
export function currentAccolades(bank: InterviewBank): Accolade[] {
  return [...new Map(bank.accolades.map(a => [a.id, a])).values()];
}
function checked(value: InterviewBank): InterviewBank {
  const valid = parseInterviewBank(value);
  if (!valid) throw new Error('Invalid or full interview bank. Existing records were preserved.');
  return valid;
}
export function saveAccolade(bank: InterviewBank, owner: Owner, draft: AccoladeDraft, id: string, recordedAt: string): InterviewBank {
  if (!belongsTo(bank, owner)) throw new Error('Workspace owner mismatch.');
  const prior = currentAccolades(bank).find(a => a.id === id);
  const a: Accolade = { ...draft, id, revision: (prior?.revision || 0) + 1, recordedAt, evidence: 'user_attested' };
  return checked({ ...bank, accolades: [...bank.accolades, a] });
}
export function opportunityKey(opportunity: OpportunityContext | null): string {
  return opportunity ? JSON.stringify([opportunity.id, opportunity.url, opportunity.company, opportunity.role]) : 'general-practice';
}
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) || []);
export function buildPracticeQuestions(bank: InterviewBank, opportunity: OpportunityContext | null): PracticeQuestion[] {
  const key = opportunityKey(opportunity);
  const make = (suffix: string, kind: PracticeQuestion['kind'], text: string, a?: Accolade): PracticeQuestion => ({ id: JSON.stringify([key, suffix]), opportunityKey: key, kind, text, accoladeId: a?.id ?? null, revision: a?.revision ?? null });
  const questions = opportunity ? [
    make('fit', 'role', `Why are you interested in the ${opportunity.role} opportunity at ${opportunity.company}? Connect your experience to the responsibilities you have reviewed.`),
    make('priorities', 'role', `What would you prioritize in your first weeks as ${opportunity.role}, and what would you need to learn from the team?`),
    make('evidence', 'role', `Which of your actual experiences best supports your fit for ${opportunity.role}? Explain the evidence and any relevant limits.`),
  ] : [make('intro', 'behavioral', 'Tell me about your professional background and the kind of work you want to pursue.')];
  questions.push(make('leadership', 'behavioral', 'Tell me about a time you took responsibility for a difficult problem. What did you personally do and what actually changed?'));
  const roleWords = words(opportunity ? `${opportunity.role} ${opportunity.jobDescription || ''}` : '');
  const relevance = (a: Accolade) => [...words(a.tags.join(' ') + ' ' + a.title)].filter(w => roleWords.has(w)).length;
  const stories = currentAccolades(bank).sort((a, b) => relevance(b) - relevance(a) || a.id.localeCompare(b.id));
  for (const a of stories) questions.push(make(`accolade:${a.id}:${a.revision}`, 'accolade', `Walk me through “${a.title}”. What was your responsibility, what did you do, and what outcome can you support?${opportunity ? ` How does that experience relate to ${opportunity.role}?` : ''}`, a));
  return questions;
}
export function recordPracticeAttempt(bank: InterviewBank, owner: Owner, opportunity: OpportunityContext | null, question: PracticeQuestion, answer: string, reviewed: ReviewField[], nextFocus: string, id: string, recordedAt: string): InterviewBank {
  if (!belongsTo(bank, owner)) throw new Error('Workspace owner mismatch.');
  const current = buildPracticeQuestions(bank, opportunity).find(q => q.id === question.id);
  if (!current || JSON.stringify(current) !== JSON.stringify(question)) throw new Error('Question context changed. Select the current opportunity and question.');
  return checked({ ...bank, attempts: [...bank.attempts, { id, question: current, answer, reviewed, nextFocus, recordedAt }] });
}
