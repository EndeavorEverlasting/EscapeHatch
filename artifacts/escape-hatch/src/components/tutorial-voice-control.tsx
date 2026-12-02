import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import registry from '../../../../contracts/application-journey-scenes.v1.json' with { type: 'json' };
import { Volume2, VolumeX } from 'lucide-react';
import { getJourneyStop, getWorkspaceGuide } from '@/lib/journey-wayfinding';
import { VOICE_PERSONAS, VOICE_PROFILE_CATEGORIES, normalizeVoicePersonaId, selectableLocalVoices, tutorialSpeechAdmitted, voicePersona, voicePreviewKey, type VoicePersonaId, type SelectableVoice } from '@/lib/voice-persona';

export const TUTORIAL_VOICE_KEY = registry.tutorial_voice.storage_key;
const VOICE_URI_KEY = 'escapehatch.tutorial-voice.voice-uri.v2';
const PERSONA_KEY = 'escapehatch.tutorial-voice.persona.v2';
const PREVIEWED_KEY = 'escapehatch.tutorial-voice.previewed.v2';
function readStored(key: string): string {
  try { return localStorage.getItem(key) ?? ''; }
  catch { return ''; }
}
function persist(key: string, value: string) {
  try { localStorage.setItem(key, value); }
  catch { /* Storage may be unavailable; session consent still works. */ }
}
const containerWorkspace = import.meta.env.VITE_ESCAPEHATCH_CONTAINER === '1';

// Speak public tutorial copy only: never pass applicant names, documents or answers
// to a browser speech engine. The visual guide remains the source of navigation.
type Target = { kind: 'route' | 'scene' | 'stop' | 'supplemental' | 'decision'; id: string; nextId?: string };
type RegisteredTarget = { target: Target; priority: number };
type PublicGuidance = { label: string; narration: string };
const emptyGuidance: PublicGuidance = { label: '', narration: '' };

function sceneCopy(id: string, nextId?: string): PublicGuidance {
  const current = registry.scenes.find(scene => scene.id === id);
  if (!current) return emptyGuidance;
  const next = nextId && nextId !== id ? registry.scenes.find(scene => scene.id === nextId) : undefined;
  return { label: current.coach_prompt, narration: current.coach_prompt + '. ' +
    current.wayfinding.action + '.' + (next ? ' Next: ' + next.coach_prompt + '.' : '') };
}

function narrationFor(target?: Target): PublicGuidance {
  if (!target) return emptyGuidance;
  if (target.kind === 'scene') return sceneCopy(target.id, target.nextId);
  if (target.kind === 'decision') {
    const scene = registry.opportunity_decision_scenes.find(item => item.id === target.id);
    return scene ? { label: scene.title, narration: scene.coach_prompt } : emptyGuidance;
  }
  if (target.kind === 'supplemental') {
    const guide = registry.supplemental_guides.find(item => item.id === target.id);
    return guide ? { label: guide.title, narration: guide.title + '. ' + guide.detail + ' ' + guide.action + '.' } : emptyGuidance;
  }
  if (target.kind === 'route' && target.id === '/') {
    const home = sceneCopy('HOME_READY');
    return { label: home.label, narration: 'Welcome to EscapeHatch! I will guide you through your application journey. ' + home.narration + ' You decide what reaches an employer. Turn the tutorial off at any time.' };
  }
  const stop = target.kind === 'stop' ? registry.guide_stops.find(row => row.id === target.id) : getWorkspaceGuide(target.id);
  if (!stop) return emptyGuidance;
  const guide = getJourneyStop(stop.id, containerWorkspace);
  // Materials can represent email-only applications; do not narrate a browser-only action.
  const includeAction = target.kind !== 'route' || target.id !== '/materials';
  return { label: guide.title, narration: guide.title + '. ' + guide.detail + (includeAction ? ' ' + guide.action + '.' : '') };
}

function readEnabled(): boolean {
  try {
    const saved = localStorage.getItem(TUTORIAL_VOICE_KEY);
    const requested = saved === null ? registry.tutorial_voice.default_enabled : saved === 'on';
    const uri = localStorage.getItem(VOICE_URI_KEY) ?? '';
    const persona = normalizeVoicePersonaId(localStorage.getItem(PERSONA_KEY) ?? '');
    // A changed prototype definition must not silently inherit old autoplay consent.
    return requested && !!uri && localStorage.getItem(PREVIEWED_KEY) === voicePreviewKey(uri, persona);
  } catch {
    return registry.tutorial_voice.default_enabled;
  }
}

type VoiceStatus = 'ready' | 'speaking' | 'waiting' | 'unavailable' | 'off';

type VoiceContextValue = {
  enabled: boolean;
  status: VoiceStatus;
  label: string;
  sceneKey: string;
  toggle: () => void;
  publish: (key: string, target: Target | null, priority: number) => void;
  silence: (announce: boolean) => void;
  turnOn: () => void;
  notice: string;
  voices: SelectableVoice[];
  voiceURI: string;
  personaId: VoicePersonaId;
  previewReady: boolean;
  previewPlaying: boolean;
  stopPreview: () => void;
  selectVoice: (uri: string) => void;
  selectPersona: (id: VoicePersonaId) => void;
  preview: () => void;
};
const VoiceContext = createContext<VoiceContextValue | null>(null);

/** Register a semantic identity only, never arbitrary applicant text. */
export function useTutorialGuidance(target: Target | null, priority: number) {
  const context = useContext(VoiceContext);
  const publish = context?.publish;
  const key = useId();
  const kind = target?.kind, id = target?.id, nextId = target?.nextId;
  useEffect(() => {
    if (!publish || !kind || !id) return;
    publish(key, { kind, id, nextId }, priority);
    return () => publish(key, null, priority);
  }, [publish, key, kind, id, nextId, priority]);
}

/** One speech owner across recovery, cockpit routes and active application scenes. */
export function TutorialVoiceProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(readEnabled);
  const [status, setStatus] = useState<VoiceStatus>('ready');
  const [notice, setNotice] = useState('');
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [voiceURI, setVoiceURI] = useState(() => readStored(VOICE_URI_KEY));
  const [personaId, setPersonaId] = useState<VoicePersonaId>(() => normalizeVoicePersonaId(readStored(PERSONA_KEY)));
  const [previewed, setPreviewed] = useState(() => readStored(PREVIEWED_KEY));
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const refresh = () => setAvailableVoices(synth.getVoices());
    refresh();
    synth.addEventListener?.('voiceschanged', refresh);
    return () => synth.removeEventListener?.('voiceschanged', refresh);
  }, []);
  const voices = selectableLocalVoices(availableVoices);
  const selectedVoice = availableVoices.find(v => v.voiceURI === voiceURI &&
    v.localService && /^en(?:-|$)/i.test(v.lang));
  const persona = voicePersona(personaId);
  const selectionKey = voicePreviewKey(voiceURI, personaId);
  // In-flight previews become invalid immediately on any selection or mute change.
  const previewEpochRef = useRef(0);
  const selectionRef = useRef(selectionKey);
  selectionRef.current = selectionKey;
  const previewReady = tutorialSpeechAdmitted(true, voiceURI, personaId, previewed, voices);
  const [targets, setTargets] = useState<Record<string, RegisteredTarget>>({});
  const publish = useCallback((key: string, target: Target | null, priority: number) => {
    setTargets(current => {
      const next = { ...current };
      if (target) next[key] = { target, priority };
      else delete next[key];
      return next;
    });
  }, []);
  const active = Object.values(targets).sort((a, b) => b.priority - a.priority)[0]?.target;
  const { label, narration } = narrationFor(active);
  const sceneKey = active ? `${active.kind}:${active.id}:${active.nextId ?? ''}` : 'idle';

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!enabled) { setStatus('off'); return; }
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      setStatus('unavailable'); return;
    }
    if (!selectedVoice || !previewReady) {
      synth.cancel(); setStatus('unavailable'); return;
    }
    const voiceForSpeech = selectedVoice;
    if (!narration) { setStatus('ready'); return; }
    let active = true;
    let current: SpeechSynthesisUtterance | undefined;
    let began = false;
    let retried = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    function speak() {
      if (!active) return;
      clearTimeout(retryTimer);
      began = false;
      const utterance = new SpeechSynthesisUtterance(narration);
      current = utterance;
      utterance.lang = voiceForSpeech.lang;
      utterance.voice = voiceForSpeech;
      utterance.rate = persona.rate;
      utterance.pitch = persona.pitch;
      utterance.onstart = () => {
        if (!active || current !== utterance) return;
        began = true; clearTimeout(retryTimer); setStatus('speaking');
      };
      utterance.onend = () => {
        if (!active || current !== utterance) return;
        began = true; clearTimeout(retryTimer); setStatus('ready');
      };
      utterance.onerror = event => {
        if (!active || current !== utterance) return;
        clearTimeout(retryTimer);
        if (!began && event.error === 'not-allowed' && !retried) setStatus('waiting');
        else { began = true; setStatus('unavailable'); }
      };
      try {
        synth.speak(utterance);
        // Some engines silently queue until a gesture instead of reporting an error.
        if (!began) retryTimer = setTimeout(() => { if (active && !began) setStatus('waiting'); }, 1500);
      } catch { setStatus('waiting'); }
    }
    function retry(event: Event) {
      if (!active || began || retried || !event.isTrusted) return;
      // Never start speech when the user is trying to mute it.
      if (event instanceof KeyboardEvent && event.key === 'Escape') return;
      if (event.target instanceof Element && event.target.closest('[data-testid="button-tutorial-voice"], [data-tutorial-voice-mute], [data-tutorial-voice-preview]')) return;
      retried = true;
      current = undefined;
      synth.cancel();
      speak();
    }
    setStatus('ready');
    // Attempt immediately. Browsers that enforce activation get one retry from
    // a real user gesture; no synthetic interaction or audio-policy bypass.
    document.addEventListener('pointerdown', retry, true);
    document.addEventListener('keydown', retry, true);
    speak();
    return () => {
      active = false; current = undefined;
      clearTimeout(retryTimer);
      document.removeEventListener('pointerdown', retry, true);
      document.removeEventListener('keydown', retry, true);
      synth.cancel();
    };
  }, [enabled, narration, selectedVoice, previewReady, persona]);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if ([VOICE_URI_KEY, PERSONA_KEY, PREVIEWED_KEY].includes(event.key ?? '')) {
        previewEpochRef.current += 1;
        setPreviewPlaying(false);
        try { window.speechSynthesis?.cancel(); } catch { /* No speech engine. */ }
      }
      if (event.key === TUTORIAL_VOICE_KEY || event.key === null) setEnabled(readEnabled());
      if (event.key === VOICE_URI_KEY || event.key === null) setVoiceURI(readStored(VOICE_URI_KEY));
      if (event.key === PERSONA_KEY || event.key === null) setPersonaId(normalizeVoicePersonaId(readStored(PERSONA_KEY)));
      if (event.key === PREVIEWED_KEY || event.key === null) setPreviewed(readStored(PREVIEWED_KEY));
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  /** Stop speaking now and keep the voice off. Cancel runs synchronously, before any re-render. */
  const silence = useCallback((announce: boolean) => {
    previewEpochRef.current += 1;
    setPreviewPlaying(false);
    try { window.speechSynthesis?.cancel(); } catch { /* Nothing is speaking if the engine is unavailable. */ }
    try { localStorage.setItem(TUTORIAL_VOICE_KEY, 'off'); }
    catch { /* A blocked storage backend still permits a session mute. */ }
    setEnabled(false);
    setNotice(announce ? 'Tutorial voice is off. Written guidance is still available.' : '');
  }, []);

  /** Changing a voice or persona invalidates consent to that exact audible pairing. */
  const invalidate = useCallback(() => {
    previewEpochRef.current += 1;
    setPreviewPlaying(false);
    try { window.speechSynthesis?.cancel(); } catch { /* Nothing to cancel. */ }
    persist(TUTORIAL_VOICE_KEY, 'off');
    persist(PREVIEWED_KEY, '');
    setEnabled(false);
    setPreviewed('');
    setNotice('Voice changed. Hear its sample before enabling narration.');
  }, []);

  const selectVoice = useCallback((uri: string) => {
    invalidate();
    setVoiceURI(uri);
    persist(VOICE_URI_KEY, uri);
  }, [invalidate]);

  const selectPersona = useCallback((id: VoicePersonaId) => {
    invalidate();
    setPersonaId(id);
    persist(PERSONA_KEY, id);
  }, [invalidate]);

  const stopPreview = useCallback(() => {
    previewEpochRef.current += 1;
    try { window.speechSynthesis?.cancel(); } catch { /* No engine to cancel. */ }
    persist(PREVIEWED_KEY, '');
    setPreviewed('');
    setPreviewPlaying(false);
    setNotice('Sample stopped. Written guidance is still available.');
  }, []);

  /** User-initiated audition, never autoplay; only public static example copy. */
  const preview = useCallback(() => {
    if (enabled) {
      setNotice('Turn off spoken guidance before auditioning another sample.');
      return;
    }
    if (!selectedVoice || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
      setNotice('No supported local English voice is selected. Written guidance remains available.');
      return;
    }
    const epoch = ++previewEpochRef.current;
    setPreviewPlaying(false);
    // Clear the previous admission *before* playback; a canceled sample is not a completed audition.
    persist(PREVIEWED_KEY, '');
    setPreviewed('');
    try {
      window.speechSynthesis.cancel();
      const sample = new SpeechSynthesisUtterance(persona.sample);
      sample.voice = selectedVoice;
      sample.lang = selectedVoice.lang;
      sample.rate = persona.rate;
      sample.pitch = persona.pitch;
      sample.onstart = () => {
        if (epoch === previewEpochRef.current && selectionRef.current === selectionKey) {
          setPreviewPlaying(true);
          setNotice('Playing the character sample…');
        }
      };
      sample.onend = () => {
        if (epoch !== previewEpochRef.current || selectionRef.current !== selectionKey) return;
        setPreviewPlaying(false);
        persist(PREVIEWED_KEY, selectionKey);
        setPreviewed(selectionKey);
        setNotice('Sample completed. You can now turn on spoken guidance.');
      };
      sample.onerror = () => {
        if (epoch === previewEpochRef.current) {
          setPreviewPlaying(false);
          setNotice('Voice preview failed. Choose another local voice or keep written guidance.');
        }
      };
      window.speechSynthesis.speak(sample);
    } catch {
      if (epoch === previewEpochRef.current) {
        setPreviewPlaying(false);
        setNotice('Voice preview unavailable. Written guidance remains available.');
      }
    }
  }, [enabled, selectedVoice, persona, selectionKey]);

  const turnOn = useCallback(() => {
    if (!tutorialSpeechAdmitted(true, voiceURI, personaId, previewed, voices)) {
      setNotice('Select a local voice and hear its sample before turning on narration.');
      return;
    }
    persist(TUTORIAL_VOICE_KEY, 'on');
    setNotice('');
    setEnabled(true);
  }, [voiceURI, personaId, previewed, availableVoices]);

  function toggle() {
    if (enabled) silence(false); else turnOn();
  }

  // Escape immediately stops an unwanted audition too, without consuming the
  // dialog/menu Escape behavior or affecting unrelated key presses.
  useEffect(() => {
    if (!enabled && !previewPlaying) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || !event.isTrusted) return;
      if (previewPlaying) { stopPreview(); return; }
      const synth = window.speechSynthesis;
      if (enabled && (status === 'speaking' || status === 'waiting' || synth?.speaking || synth?.pending)) silence(true);
    }
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [enabled, previewPlaying, status, silence, stopPreview]);

  // Leaving or reloading the page must not leave a voice talking behind it.
  useEffect(() => {
    const stop = () => { previewEpochRef.current += 1; setPreviewPlaying(false); try { window.speechSynthesis?.cancel(); } catch { /* No engine to stop. */ } };
    window.addEventListener('pagehide', stop);
    return () => window.removeEventListener('pagehide', stop);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 10_000);
    return () => clearTimeout(timer);
  }, [notice]);

  return <VoiceContext.Provider value={{ enabled, status, label, sceneKey, toggle, publish, silence, turnOn, notice, voices, voiceURI, personaId, previewReady, previewPlaying, stopPreview, selectVoice, selectPersona, preview }}>{children}</VoiceContext.Provider>;
}

/**
 * The always-reachable off switch. It is mounted in the shell chrome (sticky mobile header, fixed
 * desktop sidebar, recovery screen) so it is visible at every scroll position and never floats over
 * page content or the product's own controls. After muting, the same slot offers an undo.
 */
export function TutorialVoiceQuickOff({ compact = false }: { compact?: boolean }) {
  const voice = useContext(VoiceContext);
  if (!voice) return null;
  const { enabled, status, silence, turnOn, notice, previewPlaying, previewReady, stopPreview } = voice;
  const suffix = compact ? '-mobile' : '';
  const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
  return <div data-testid={`tutorial-voice-quick${suffix}`} className={compact ? 'flex items-center' : 'mt-4 px-1'}>
    {enabled && status !== 'unavailable' && <button type="button" data-tutorial-voice-mute onClick={() => silence(true)}
      aria-label="Mute and turn off the spoken tutorial" title="Turn off the spoken tutorial. Press Escape while it is speaking."
      data-testid={`button-tutorial-voice-quick-off${suffix}`}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-xs font-bold text-foreground hover:bg-secondary ${focus}`}>
      <VolumeX size={16} aria-hidden="true" />
      {compact ? 'Mute' : 'Mute voice'}
    </button>}
    {previewPlaying && <button type="button" onClick={stopPreview} data-tutorial-voice-mute
      aria-label="Stop the current voice sample immediately" data-testid={`button-tutorial-preview-stop${suffix}`}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-xs font-bold text-foreground ${focus}`}>
      <VolumeX size={16} aria-hidden="true" />Stop sample
    </button>}
    {!enabled && !previewPlaying && notice && previewReady && <button type="button" data-tutorial-voice-mute onClick={turnOn}
      aria-label="Tutorial voice is off. Turn it back on." data-testid={`button-tutorial-voice-undo${suffix}`}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-secondary px-3 py-2 text-xs font-bold text-foreground ${focus}`}>
      <Volume2 size={16} aria-hidden="true" />
      {compact ? 'Voice off · Undo' : 'Voice off · Turn back on'}
    </button>}
    <span role="status" aria-live="polite" data-testid={`tutorial-voice-notice${suffix}`} className="sr-only">{notice}</span>
  </div>;
}

/** One visible mute control in each mounted host surface; the provider owns speech. */
export function TutorialVoiceControl({ route }: { route?: string }) {
  useTutorialGuidance(route ? { kind: 'route', id: route } : null, 1);
  const voice = useContext(VoiceContext);
  if (!voice) return null;
  const { enabled, status, label, sceneKey, toggle, voices, voiceURI, personaId, previewReady, previewPlaying, stopPreview, selectVoice, selectPersona, preview } = voice;
  return <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="tutorial-voice-control">
    <img key={sceneKey} src="/escapehatch-mascot.webp" width={64} height={64} alt="" aria-hidden="true" data-testid="tutorial-voice-avatar" data-scene={sceneKey} data-tutorial-enabled={enabled} className="tutorial-scene-avatar h-16 w-16 shrink-0 object-contain" />
    <button type="button" aria-pressed={enabled} aria-label={enabled ? 'Turn tutorial voice off' : 'Turn tutorial voice on'}
      onClick={toggle} title="Toggle spoken guidance and avatar animation" data-testid="button-tutorial-voice"
      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-xs font-bold text-foreground hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      {enabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
      Tutorial {enabled ? 'on' : 'off'}
    </button>
    <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      Chick personality
      <select aria-label="Chick personality" data-testid="select-tutorial-persona" value={personaId}
        onChange={event => selectPersona(normalizeVoicePersonaId(event.target.value))}
        className="min-h-11 rounded-md border border-border bg-card px-2 text-foreground">
        {VOICE_PROFILE_CATEGORIES.map(category => <optgroup key={category.id} label={category.label}>
          {VOICE_PERSONAS.filter(choice => choice.category === category.id).map(choice =>
            <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </optgroup>)}
      </select>
    </label>
    <span className="text-xs text-muted-foreground" data-testid="tutorial-voice-profile-description">
      {voicePersona(personaId).character} · {VOICE_PERSONAS.length} auditionable profiles
    </span>
    <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      Character voice
      <select aria-label="Character voice" data-testid="select-tutorial-voice" value={voiceURI}
        onChange={event => selectVoice(event.target.value)}
        className="min-h-11 max-w-48 rounded-md border border-border bg-card px-2 text-foreground">
        <option value="">Choose a local voice</option>
        {voices.map(choice => <option key={choice.voiceURI} value={choice.voiceURI}>{choice.name} ({choice.lang})</option>)}
      </select>
    </label>
    <button type="button" onClick={preview} disabled={enabled || previewPlaying || !voiceURI || !voices.some(v => v.voiceURI === voiceURI)}
      data-testid="button-tutorial-voice-preview" data-tutorial-voice-preview
      className="min-h-11 rounded-full border border-border bg-card px-3 py-2 text-xs font-bold text-foreground disabled:opacity-50">
      Hear sample
    </button>
    {previewPlaying && <button type="button" onClick={stopPreview} data-testid="button-tutorial-voice-preview-stop"
      className="min-h-11 rounded-full border border-border bg-card px-3 py-2 text-xs font-bold text-foreground">
      Stop sample
    </button>}
    <span className="text-xs text-muted-foreground" data-testid="tutorial-voice-consent">
      {previewReady ? 'Voice auditioned · opt in to narration' : 'Written guide first · audition before enabling speech'}
    </span>
    {label && <span className="text-xs font-semibold text-primary" data-testid="tutorial-voice-current">{label}</span>}
    <span className="text-xs text-muted-foreground" data-testid="tutorial-voice-status">
      {enabled && status === 'waiting' ? 'Voice will start after your next interaction.' : enabled && status === 'unavailable' ? 'Voice unavailable. The written tutorial is still here.' : enabled && status === 'speaking' ? 'Speaking guidance' : enabled ? 'Selected mascot voice follows your journey.' : 'Spoken narration is off. Written guidance remains available.'}
    </span>
  </div>;
}
