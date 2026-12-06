import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import registry from '../../../../contracts/application-journey-scenes.v1.json' with { type: 'json' };
import { getLocalStorage, writeStoredValue, type Application } from '@/lib/storage';
import { parseWorkspaceOwnerBinding } from '@/lib/workspace-owner-binding';
import { INTERVIEW_KEY, belongsTo, emptyInterviewBank, parseInterviewBank, currentAccolades, saveAccolade, buildPracticeQuestions, recordPracticeAttempt, opportunityKey, REVIEW_FIELDS, type AccoladeDraft, type InterviewBank, type Owner, type PracticeQuestion, type ReviewField, type OpportunityContext } from '@/lib/interview-practice';

const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
const button = 'rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50';
const blank = (): AccoladeDraft => ({ title: '', situation: '', task: '', action: '', result: '', limits: '', tags: [], sourceRef: '' });
const descriptions = { situation: 'Situation', task: 'Your responsibility', action: 'Your actions', result: 'Observed result', limits: 'Limits / unresolved outcomes' };

async function hostStatus() {
  if (window.location.hostname !== '127.0.0.1') throw Error('Open the installed EscapeHatch workspace to practice privately.');
  const response = await fetch('/__escapehatch/workspace/owner', { cache: 'no-store' });
  if (!response.ok) throw Error('Workspace ownership could not be confirmed. Existing records were not changed.');
  const status = await response.json();
  if (status.managed !== true) throw Error('Interview practice requires the installed private workspace.');
  return status as { state: string; binding: unknown; workspaceRevision: string | null };
}
function readBank(owner: Owner): InterviewBank {
  const storage = getLocalStorage();
  if (!storage) throw Error('Private workspace storage is unavailable.');
  const raw = storage.getItem(INTERVIEW_KEY);
  if (raw === null) return emptyInterviewBank(owner);
  const bank = parseInterviewBank(JSON.parse(raw));
  if (!bank || !belongsTo(bank, owner)) throw Error('Interview records require ownership recovery. Nothing was replaced.');
  return bank;
}

function AccoladeEditor({ bank, owner, persist }: { bank: InterviewBank; owner: Owner; persist: (next: InterviewBank) => Promise<boolean> }) {
  const [draft, setDraft] = useState<AccoladeDraft>(blank);
  const [id, setId] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const reset = () => { setDraft(blank()); setId(''); setTags(''); };
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setSaving(true);
    try {
      const next = saveAccolade(bank, owner, { ...draft, tags: tags.split(',').map(t => t.trim()).filter(Boolean) }, id || crypto.randomUUID(), new Date().toISOString());
      if (await persist(next)) reset();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  return <section className="rounded-2xl border border-border bg-card p-5 space-y-4" aria-label="Accolade bank">
    <h2 className="font-display text-2xl">Collect your career evidence</h2>
    <p className="text-sm text-muted-foreground">Capture facts once, then reuse them across roles. Corrections create a new revision; prior practice stays linked to its original evidence. These are your attestations, not independently verified claims.</p>
    {currentAccolades(bank).map(a => <div key={a.id} className="rounded-lg border border-border p-3 flex flex-wrap items-center justify-between gap-2"><div><strong>{a.title}</strong><p className="text-xs text-muted-foreground">Revision {a.revision} · {a.tags.join(', ') || 'No tags'}</p></div><button className="text-sm font-bold text-primary underline" onClick={() => {setId(a.id);setTags(a.tags.join(', '));setDraft({ title:a.title,situation:a.situation,task:a.task,action:a.action,result:a.result,limits:a.limits,tags:a.tags,sourceRef:a.sourceRef });}}>Revise</button></div>)}
    <form onSubmit={submit} className="space-y-3">
      <h3 className="font-bold">{id ? 'Revise accolade' : 'Add an accolade'}</h3>
      <label className="block text-sm">Title<input className={field} required maxLength={200} value={draft.title} onChange={e => setDraft({...draft,title:e.target.value})} /></label>
      {REVIEW_FIELDS.map(k => <label key={k} className="block text-sm">{descriptions[k]}<textarea className={field} rows={2} required maxLength={6000} value={draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})} /></label>)}
      <label className="block text-sm">Competencies (comma-separated)<input className={field} value={tags} maxLength={1620} onChange={e=>setTags(e.target.value)} /></label>
      <label className="block text-sm">Private source reference (optional)<input className={field} maxLength={1000} value={draft.sourceRef} onChange={e=>setDraft({...draft,sourceRef:e.target.value})} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="flex gap-3"><button className={button} disabled={saving} type="submit">Save accolade</button>{id && <button type="button" onClick={reset}>Cancel revision</button>}</div>
    </form>
  </section>;
}
function Rehearse({ bank, owner, opportunity, question, persist }: { bank: InterviewBank; owner: Owner; opportunity: OpportunityContext | null; question: PracticeQuestion; persist: (next: InterviewBank) => Promise<boolean> }) {
  const [answer,setAnswer] = useState('');
  const [reviewed,setReviewed] = useState<ReviewField[]>([]);
  const [focus,setFocus] = useState('');
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const evidence = bank.accolades.find(a=>a.id===question.accoladeId && a.revision===question.revision);
  async function submit(event: FormEvent) {
    event.preventDefault();setSaving(true);setError('');
    try {
      const next=recordPracticeAttempt(bank,owner,opportunity,question,answer,reviewed,focus,crypto.randomUUID(),new Date().toISOString());
      if (await persist(next)) {setAnswer('');setReviewed([]);setFocus('');}
    } catch(e) {setError((e as Error).message);}
    finally {setSaving(false);}
  }
  return <form onSubmit={submit} className="space-y-4">
    <p className="font-display text-xl" data-testid="interview-question">{question.text}</p>
    {evidence && <details className="rounded-lg border border-border p-3"><summary className="cursor-pointer font-bold">Review source story · revision {evidence.revision}</summary>{REVIEW_FIELDS.map(k=><p key={k} className="mt-2 text-sm whitespace-pre-wrap"><strong>{descriptions[k]}: </strong>{evidence[k]}</p>)}{evidence.sourceRef && <p className="mt-2 text-xs break-all">Source: {evidence.sourceRef}</p>}</details>}
    <label className="block text-sm">Your rehearsal answer<textarea className={field} rows={5} required maxLength={6000} value={answer} onChange={e=>setAnswer(e.target.value)} /></label>
    <fieldset className="space-y-2"><legend className="font-bold text-sm">Reflect · self-review, not an AI score</legend>{REVIEW_FIELDS.map(k=><label className="flex gap-2 text-sm" key={k}><input type="checkbox" checked={reviewed.includes(k)} onChange={e=>setReviewed(old=>e.target.checked?[...old,k]:old.filter(x=>x!==k))} />{descriptions[k]} addressed</label>)}</fieldset>
    <label className="block text-sm">What will you improve next?<textarea className={field} rows={2} maxLength={1000} value={focus} onChange={e=>setFocus(e.target.value)} /></label>
    {error && <p role="alert">{error}</p>}<button className={button} disabled={saving}>Save rehearsal</button>
  </form>;
}
function PracticeRoom({ bank, owner, applications, persist }: { bank: InterviewBank; owner: Owner; applications: Application[]; persist: (next: InterviewBank)=>Promise<boolean> }) {
  const [,navigate] = useLocation();
  const search = useSearch();
  const requested = new URLSearchParams(search).get('opportunityId');
  const matches = requested === null ? [] : applications.filter(a=>a.id===requested);
  const valid = requested === null || (requested.length > 0 && matches.length === 1);
  const opportunity = matches.length === 1 ? matches[0] : null;
  const questions = valid ? buildPracticeQuestions(bank,opportunity) : [];
  const [selection,setSelection] = useState('');
  const question = questions.find(q=>q.id===selection) || questions[0];
  const attempts = valid ? bank.attempts.filter(a=>a.question.opportunityKey===opportunityKey(opportunity)) : [];
  return <div className="grid gap-5 lg:grid-cols-2">
    <AccoladeEditor bank={bank} owner={owner} persist={persist}/>
    <section className="rounded-2xl border border-border bg-card p-5 space-y-4" aria-label="Rehearsal room">
      <h2 className="font-display text-2xl">Rehearse an opportunity</h2>
      <label className="block text-sm">Opportunity<select className={field} value={requested===null?'':valid?requested:'__unavailable'} onChange={e=>{setSelection('');navigate(e.target.value?'/interview?'+new URLSearchParams({opportunityId:e.target.value}):'/interview');}}>
        {!valid && <option value="__unavailable" disabled>Selected opportunity unavailable</option>}<option value="">General interview practice</option>
        {applications.filter(a=>applications.filter(b=>b.id===a.id).length===1).map(a=><option key={a.id} value={a.id}>{a.company} — {a.role}</option>)}</select></label>
      {!valid ? <p role="alert">Select an existing opportunity. No other opportunity has been substituted.</p> : <>
      <p className="text-xs text-muted-foreground">Local practice prompts, not confirmed employer interview questions. {attempts.length} saved rehearsals for this exact context.</p>
      <label className="block text-sm">Practice question<select className={field} value={question?.id || ''} onChange={e=>setSelection(e.target.value)}>{questions.map(q=><option key={q.id} value={q.id}>{q.kind}: {q.text}</option>)}</select></label>
      {question && <Rehearse key={question.id} bank={bank} owner={owner} opportunity={opportunity} question={question} persist={persist}/>}
      <details><summary className="font-bold cursor-pointer">Rehearsal history ({attempts.length})</summary>{attempts.slice().reverse().map(a=><article key={a.id} className="mt-3 rounded-lg border border-border p-3 text-sm"><p className="text-xs text-muted-foreground">{new Date(a.recordedAt).toLocaleString()} {a.question.revision!==null?'· Story revision '+a.question.revision:''}</p><p className="font-bold">{a.question.text}</p><p className="whitespace-pre-wrap">{a.answer}</p><p>Self-review: {a.reviewed.join(', ') || 'Not recorded'}</p><p>Next focus: {a.nextFocus || 'Not recorded'}</p></article>)}</details>
      </>}
    </section>
  </div>;
}
export function InterviewPracticeScene({ applications }: { applications: Application[] }) {
  const [owner,setOwner] = useState<Owner|null>(null);
  const [bank,setBank] = useState<InterviewBank|null>(null);
  const [revision,setRevision] = useState<string|null>(null);
  const [message,setMessage] = useState('Confirming private workspace…');
  const [busy,setBusy] = useState(false);
  async function refresh() {
    setOwner(null);setBank(null);setRevision(null);
    try {
      const status=await hostStatus();
      const binding=parseWorkspaceOwnerBinding(status.binding);
      if (!binding) {setRevision(status.state==='OWNER_SELECTION_REQUIRED'?status.workspaceRevision:null);setMessage('Select your installed workspace before entering private interview practice.');return;}
      const next=readBank(binding);setOwner(binding);setBank(next);setMessage('Private workspace confirmed.');
    } catch(e) {setMessage((e as Error).message);}
  }
  useEffect(()=>{void refresh();
    const changed = (event: StorageEvent) => { if (event.key === INTERVIEW_KEY || event.key === null) void refresh(); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  },[]);
  async function selectOwner() {
    setBusy(true);
    try {
      const response=await fetch('/__escapehatch/workspace/owner',{method:'POST',headers:{'content-type':'application/json','x-escapehatch-workspace':'1'},body:JSON.stringify({selection:'current-installed-workspace',expectedRevision:revision})});
      if(!response.ok) throw Error('Workspace selection was not verified.');
      await refresh();
    } catch(e){setMessage((e as Error).message);} finally{setBusy(false);}
  }
  async function persist(next: InterviewBank) {
    try {
      const binding=parseWorkspaceOwnerBinding((await hostStatus()).binding);
      if(!owner || !bank || !belongsTo(next,binding) || !belongsTo(bank,binding)) {setOwner(null);setBank(null);throw Error('Workspace ownership changed. Nothing was written.');}
      if(JSON.stringify(readBank(owner))!==JSON.stringify(bank)) throw Error('Another tab changed the interview bank. Refresh before saving; nothing was overwritten.');
      if(!writeStoredValue(getLocalStorage(),INTERVIEW_KEY,next)) throw Error('Browser write failed. Nothing was saved.');
      setBank(next);setMessage('Recorded in browser workspace. Verify the host save below.');return true;
    } catch(e){setMessage((e as Error).message);return false;}
  }
  async function verify() {
    try {
      const binding=parseWorkspaceOwnerBinding((await hostStatus()).binding);
      if(!bank || !belongsTo(bank,binding)) {setOwner(null);setBank(null);throw Error('Workspace ownership changed.');}
      const response=await fetch('/__escapehatch/workspace',{cache:'no-store'});
      if(!response.ok) throw Error('Host readback unavailable.');
      const result=await response.json();
      const saved=parseInterviewBank(result.workspace?.values?.[INTERVIEW_KEY]);
      setMessage(saved && belongsTo(saved,binding) && JSON.stringify(saved)===JSON.stringify(bank)?'Verified: the installed host saved this interview bank.':'Host save not yet verified. Keep this workspace open and retry.');
    } catch(e){setMessage((e as Error).message);}
  }
  return <main className="space-y-5" data-testid="interview-practice-scene">
    <header className="rounded-2xl border border-border bg-card p-5 flex items-center gap-4"><img src="/escapehatch-mascot.webp" alt="" className="w-20 h-20 object-contain"/><div><p className="text-xs uppercase tracking-wide text-primary font-bold">Your journey · Interview practice</p><h1 className="font-display text-3xl">Rehearse your career story</h1><p className="text-sm text-muted-foreground">Your experience travels with you, even when the opportunity changes.</p></div></header>
    <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Interview practice lifecycle">{registry.interview_practice.stages.map(s=><li key={s.id} className="rounded-xl border border-border bg-card p-3"><strong>{s.title}</strong><p className="text-xs text-muted-foreground">{s.detail}</p></li>)}</ol>
    <div className="rounded-lg border border-border p-3 space-y-2"><p role="status" data-testid="interview-persistence-status">{message}</p><div className="flex flex-wrap gap-3">{!owner && revision && <button className={button} disabled={busy} onClick={()=>void selectOwner()}>Use my installed workspace</button>}<button className="text-sm text-primary underline" disabled={busy} onClick={()=>void refresh()}>Refresh workspace</button>{bank && <button className="text-sm text-primary underline" onClick={()=>void verify()}>Verify host save</button>}<Link href="/applications" className="text-sm text-primary underline">Return to opportunities</Link></div></div>
    {owner && bank && <PracticeRoom bank={bank} owner={owner} applications={applications} persist={persist}/>}
  </main>;
}
