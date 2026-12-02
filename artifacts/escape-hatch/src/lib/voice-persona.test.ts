import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { VOICE_PERSONAS, VOICE_PROFILE_CATEGORIES, normalizeVoicePersonaId, selectableLocalVoices, tutorialSpeechAdmitted, voicePreviewKey } from './voice-persona';

const friendly = { voiceURI: 'local-friendly', name: 'Friendly', lang: 'en-US', localService: true };
const foreign = { voiceURI: 'foreign', name: 'Foreign', lang: 'ja-JP', localService: true };
const remote = { voiceURI: 'remote', name: 'Remote', lang: 'en-US', localService: false };

test('only stable, local English voices can be offered for narration', () => {
  assert.deepEqual(selectableLocalVoices([remote, foreign, friendly]), [friendly]);
});
test('all twelve stable mascot prototypes are cute, quirky or funny and individually auditionable', () => {
  assert.equal(VOICE_PERSONAS.length, 12);
  assert.deepEqual(VOICE_PERSONAS.slice(0, 3).map(p => p.id), ['sunny', 'deadpan', 'bouncy']);
  assert.deepEqual(VOICE_PROFILE_CATEGORIES.map(p => p.id), ['cute', 'quirky', 'funny']);
  assert.equal(new Set(VOICE_PERSONAS.map(p => p.id)).size, VOICE_PERSONAS.length);
  assert.equal(new Set(VOICE_PERSONAS.map(p => p.label)).size, VOICE_PERSONAS.length);
  assert.equal(new Set(VOICE_PERSONAS.map(p => p.sample)).size, VOICE_PERSONAS.length);
  for (const category of VOICE_PROFILE_CATEGORIES) {
    assert.equal(VOICE_PERSONAS.filter(p => p.category === category.id).length, 4, category.id);
  }
  for (const persona of VOICE_PERSONAS) {
    assert.ok(persona.rate >= .94 && persona.rate <= 1.10, persona.id);
    assert.ok(persona.pitch >= 1.02 && persona.pitch <= 1.16, persona.id);
    assert.ok(persona.sample.length > 30, persona.id);
    assert.ok(persona.character.length > 24, persona.id);
    assert.equal(normalizeVoicePersonaId(persona.id), persona.id);
  }
  assert.equal(normalizeVoicePersonaId('malicious'), 'sunny');
});
test('spoken guidance cannot silently inherit legacy consent or switch personas', () => {
  const key = voicePreviewKey(friendly.voiceURI, 'sunny');
  const signature = JSON.parse(key);
  assert.deepEqual(signature.slice(0, 2), [friendly.voiceURI, 'sunny']);
  assert.equal(signature[2], VOICE_PERSONAS[0].rate);
  assert.equal(signature[3], VOICE_PERSONAS[0].pitch);
  assert.equal(signature[4], VOICE_PERSONAS[0].sample);
  assert.notEqual(key, 'local-friendly::sunny', 'old pair-only approval must expire');
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'sunny', 'local-friendly::sunny', [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(false, friendly.voiceURI, 'sunny', key, [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(true, '', 'sunny', key, [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'deadpan', key, [friendly]), false);
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'sunny', key, []), false);
  assert.equal(tutorialSpeechAdmitted(true, friendly.voiceURI, 'sunny', key, [friendly]), true);
});
