/**
 * Original mascot-aligned speech-style prototypes. A profile controls local
 * browser TTS rate, pitch and public audition copy; actual timbre comes from
 * the explicitly chosen installed voice, and requires an audible host check.
 * No generated sample files, remote TTS, applicant data or impersonations.
 */
export const VOICE_PROFILE_CATEGORIES = [
  { id: "cute", label: "Cute & cozy", description: "Gentle, bright, and friendly" },
  { id: "quirky", label: "Quirky & curious", description: "A little unusual, always approachable" },
  { id: "funny", label: "Funny & playful", description: "Jokes and comic timing without creepiness" },
] as const;

export type VoiceProfileCategory = (typeof VOICE_PROFILE_CATEGORIES)[number]['id'];

/** Stable IDs: existing sunny/deadpan/bouncy preferences must keep working. */
export const VOICE_PERSONAS = [
  {
    id: "sunny", category: "cute",
    label: "Sunny Chick",
    character: "Bright, encouraging hatchling; warm without baby talk.",
    rate: 1.04, pitch: 1.14,
    sample: "Hey, hatchling! One little step at a time. You choose the job; I cheer you on.",
  },
  {
    id: "deadpan", category: "quirky",
    label: "Deadpan Duckling",
    character: "Dry, understated sidekick; tiny jokes, zero melodrama.",
    rate: 0.98, pitch: 1.03,
    sample: "Good news. The paperwork has not won. Shall we inspect the next step?",
  },
  {
    id: "bouncy", category: "funny",
    label: "Pocket Comedian",
    character: "Playful and energetic without shouting or frantic speed.",
    rate: 1.10, pitch: 1.16,
    sample: "Tiny bird. Big plans. First we check the form. Then we conquer the paperwork.",
  },
  {
    id: "pillow-peep", category: "cute",
    label: "Pillow Peep",
    character: "Soft-spoken, gentle encouragement with unhurried pacing.",
    rate: 0.94, pitch: 1.08,
    sample: "A little peep of progress! We can take the next step when you're ready.",
  },
  {
    id: "honey-bubble", category: "cute",
    label: "Honey Bubble",
    character: "Warm, bubbly encouragement with a bright but natural sound.",
    rate: 1.05, pitch: 1.10,
    sample: "Oh, sweet! Another puzzle piece is in place. You're steering this adventure.",
  },
  {
    id: "starlight", category: "cute",
    label: "Starlight Hatchling",
    character: "Dreamy and calm, with comfortable pauses and clear words.",
    rate: 0.96, pitch: 1.06,
    sample: "A small sparkle for a big step. Let's find the next useful detail.",
  },
  {
    id: "curious", category: "quirky",
    label: "Curious Hatchling",
    character: "Inquisitive and a little offbeat, never mysterious or spooky.",
    rate: 1.01, pitch: 1.09,
    sample: "Curious question: what happens if we check the requirements first? Science!",
  },
  {
    id: "inventor", category: "quirky",
    label: "Pocket Inventor",
    character: "Practical tinkerer energy with cheerful precision.",
    rate: 1.06, pitch: 1.04,
    sample: "Goggles on. Clipboard ready. Our latest invention is a tidy application.",
  },
  {
    id: "orbit", category: "quirky",
    label: "Orbiting Oddball",
    character: "Slightly spacey humor with a grounded, friendly delivery.",
    rate: 0.99, pitch: 1.11,
    sample: "Mission control, we have a form. No rocket science required, fortunately.",
  },
  {
    id: "punny", category: "funny",
    label: "Pun-ny Bird",
    character: "Playfully punny without interrupting the actual instructions.",
    rate: 1.03, pitch: 1.08,
    sample: "We are egg-cellent at finding next steps. The egg puns are optional.",
  },
  {
    id: "confetti", category: "funny",
    label: "Confetti Captain",
    character: "Celebratory comic timing kept at conversation volume.",
    rate: 1.08, pitch: 1.13,
    sample: "Confetti is imaginary. Progress is real. Let's check one more box!",
  },
  {
    id: "sneaky", category: "funny",
    label: "Mischief Manager",
    character: "Cheeky office humor, still trustworthy and straightforward.",
    rate: 0.97, pitch: 1.02,
    sample: "I tried filing the paperwork under snacks. The computer disagreed.",
  },
] as const;

export type VoicePersonaId = (typeof VOICE_PERSONAS)[number]['id'];
export type SelectableVoice = Pick<SpeechSynthesisVoice, 'voiceURI' | 'name' | 'lang' | 'localService'>;

export function voicePersona(id: string) {
  return VOICE_PERSONAS.find(persona => persona.id === id) ?? VOICE_PERSONAS[0];
}

export function normalizeVoicePersonaId(id: string): VoicePersonaId {
  return voicePersona(id).id;
}

export function selectableLocalVoices(voices: readonly SelectableVoice[]): SelectableVoice[] {
  return voices.filter(voice =>
    voice.localService && voice.voiceURI.trim().length > 0 && /^en(?:-|$)/i.test(voice.lang))
    .sort((a, b) => a.name.localeCompare(b.name) || a.voiceURI.localeCompare(b.voiceURI));
}

export function voicePreviewKey(voiceURI: string, personaId: VoicePersonaId): string {
  if (!voiceURI) return '';
  const persona = voicePersona(personaId);
  // Exact audible-definition binding: edits to public sample, rate, or pitch
  // automatically invalidate older approvals without a manual version bump.
  return JSON.stringify([voiceURI, personaId, persona.rate, persona.pitch, persona.sample]);
}

export function tutorialSpeechAdmitted(
  enabled: boolean, voiceURI: string, personaId: VoicePersonaId,
  previewedKey: string, voices: readonly SelectableVoice[],
): boolean {
  return enabled && voices.some(voice => voice.voiceURI === voiceURI) &&
    previewedKey === voicePreviewKey(voiceURI, personaId);
}
