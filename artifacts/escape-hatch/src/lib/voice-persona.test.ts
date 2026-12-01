import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { VOICE_PERSONAS, normalizeVoicePersonaId, selectableLocalVoices, tutorialSpeechAdmitted, voicePreviewKey } from './voice-persona';

const friendly = { voiceURI: 'local-friendly', name: 'Friendly', lang: 'en-US', localService: true };
const foreign = { voiceURI: 'foreign', name: 'Foreign', lang: 'ja-JP', localService: true };
const remote = { voiceURI: 'remote', name: 'Remote', lang: 'en-US', localService: false };

test('only stable, local English voices can be offered for narration', () => {
  assert.deepEqual(selectableLocalVoices([remote, foreign, friendly]), [friendly]);
});
test('persona prototypes are bounded, friendly, public, and distinct', () => {
  assert.deepEqual(VOICE_PERSONAS.map(p => p.id), ['sunny', 'deadpan', 'bouncy']);
  for (const persona of VOICE_PERSONAS) {
    assert.ok(persona.rate >= .95 && persona.rate <= 1.12);
    assert.ok(persona.pitch >= 1 && persona.pitch <= 1.22);
    assert.ok(persona.sample.length > 20);
  }
  assert.equal(normalizeVoicePersonaId('malicious'), 'sunny');
});
test('spoken guidance cannot silently inherit legacy consent or switch personas', () => {
  const key = voicePreviewKey(friendly.voiceURI, 'sunny');
  assert.equal(tutorialSpeechAdmitted(false, friendly.voiceURI, 'sunny', key, [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(true, '', 'sunny', key, [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'deadpan', key, [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'sunny', key, []), false);
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'sunny', key, [friendly]), true);
});
