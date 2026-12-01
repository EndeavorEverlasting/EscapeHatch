/**
 * Mascot ↔ voice ontology. These are auditionable interpretations of the same
 * cheerful hatchling, not claims that any OS synthesizer will sound identical.
 * Only operator-selected, local English voices may narrate.
 */
export const VOICE_PERSONAS = [
  {
    id: 'sunny',
    label: 'Sunny Chick',
    character: 'Bright, encouraging hatchling; warm without baby talk.',
    rate: 1.04,
    pitch: 1.14,
    sample: 'Hey, hatchling! One little step at a time. You choose the job; I cheer you on.',
  },
  {
    id: 'deadpan',
    label: 'Deadpan Duckling',
    character: 'Dry, understated sidekick; tiny jokes, zero melodrama.',
    rate: 0.98,
    pitch: 1.03,
    sample: 'Good news. The paperwork has not won. Shall we inspect the next step?',
  },
  {
    id: 'bouncy',
    label: 'Pocket Comedian',
    character: 'Playful and energetic without shouting or frantic speed.',
    rate: 1.1,
    pitch: 1.2,
    sample: 'Tiny bird. Big plans. First we check the form. Then we conquer the paperwork.',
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
  return voiceURI ? voiceURI + '::' + personaId : '';
}

export function tutorialSpeechAdmitted(
  enabled: boolean, voiceURI: string, personaId: VoicePersonaId,
  previewedKey: string, voices: readonly SelectableVoice[],
): boolean {
  return enabled && voices.some(voice => voice.voiceURI === voiceURI) &&
    previewedKey === voicePreviewKey(voiceURI, personaId);
}
