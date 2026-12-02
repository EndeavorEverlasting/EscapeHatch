# EscapeHatch chick-and-hatch brand identity

**Approved direction:** Use the user-provided cheerful chick emerging from the futuristic teal hatch as EscapeHatch's mascot. The implementation is bounded to product identity, not a redesign or an automatic-application capability.

## Semantics

- The **hatch** means a recoverable path through application friction.
- The **chick** represents approachable guidance and forward progress, never authority to choose a job, sign a declaration, or submit an application.
- The teal shell, cream face and warm rim lighting extend the existing cockpit palette; existing layouts and career data remain intact.
- Keep **EscapeHatch** visibly adjacent to the mascot in navigation; the nearby image has an empty alt attribute to avoid duplicating the spoken name.

## Artwork provenance and deployment

- Operator-uploaded source: `Cheerful Chick in a Futuristic Hatch.png`; 1254 × 1254 RGBA with transparency.
- Source SHA-256: `85b54bd3e0936413c818eecbf4fe3c24b8fadbdf96b612542524bc87ab12ef9f`.
- Deployed derivative: `public/escapehatch-mascot.webp` (128 × 128 transparent WebP, 5004 bytes).
- Derivative SHA-256: `e1e0f6e7ff0470231ae3ffa042e6a36555659a86ea070bee036e2badcec76451`.
- The SVG favicon is a lightweight semantic fallback; the WebP is the pixel-faithful optimized miniature. Do not enlarge the 128px asset to a large hero image: export a new high-resolution variant from the operator's original source instead.

## UI ownership and regression gates

- `src/App.tsx`: same asset for desktop sidebar and mobile navigation.
- `index.html`: favicon and truthful product metadata.
- `brand-identity.test.ts`: detects missing/modified bytes, missing image wiring, and Replit placeholder copy.
- `tests/brand-identity.spec.ts`: checks actual browser image loading on desktop and mobile.
- `npm run test:unit`, `npm run test:browser`, `npm run build` and deployed cockpit launch are different evidence gates. Do not label a PR as live.

The private operator's career state and the final-submit boundary are unchanged.

Relevant design guidance: [Upstream Intelligence Library START HERE](https://drive.google.com/file/d/1pwYg8VaP-G23wiZ2bVABmmGEVjLTJyIh/view) and [Registry](https://drive.google.com/file/d/1Xc6T70qEvb9tE1JM9SNDBWXfbSiYBZyE/view). Those resources inform review but are not deployed third-party assets.


## 2026-10-27: contextual tutorial and the chirp contract

**Selected rendition:** The chick is part of the existing Today / `GuidedStart` tutorial, not a floating agent or an autonomous browser controller. It provides a small, visible speech-style nudge plus a user-opened accessible **Your next puzzle pieces** dialog. Both use the existing mascot WebP; the same image remains the browser-tab favicon.

**Source-to-design decisions (private workbook read; public principles only):**

- **Impeccable** (`impeccable`): deliberately improve hierarchy, copy, empty states, responsive fit and accessibility, without installing the donor.
- **Motion / AnimatePresence** (`motion-animate-presence`): take the state-transition principle, not the library. The already-installed Radix Dialog handles focus, Escape and overlay presentation.
- **Playwright Visual Comparisons** (`UP-60B0939CC`): use browser-observable desktop/mobile checks, not only React render output.
- **W3C WCAG 2.3.3** (`UP-60FBA76B5`): motion only on intentional hover, with `prefers-reduced-motion` protection.
- **web.dev Animation Guide** (`UP-F8DA7EE77`): small compositor-friendly transform, no continuous animation or high-frequency work.

The registry lists reference/review states; this release adopts bounded interaction principles, **not external code, imagery or unverified licenses**.

**Behavioral contract:**
1. Profile guidance is derived from the **same eight reusable profile details** as the existing completion meter. First name, last name and email are marked local-profile essentials. Other blanks are optional polish and cannot block a real job.
2. The message names a *specific* missing reusable profile detail, or points to the next active opportunity/application inspection. The dialog enumerates blanks and lets the user navigate to the owner screen.
3. This is NOT the actual employer's required-field inventory. Only the scoped managed-browser form inspection can report observed employer inputs. Neither eight-of-eight profile completion nor a chirp infers submission, legal attestation, ATS readiness or application success.
4. A chirp *sound* is optional, brief and plays **only** when the user presses **Hear chirp**. The guide never autoplay-sounds, steals focus, interrupts forms, or displays unsolicited modal overlays.
5. The underlying three-step source → opportunity → form tutorial stays available; the dialog closes with Escape, returns focus to the trigger, works with keyboard/touch, and never retains private user data itself.

**Proof and upkeep:** `src/lib/mascot-guidance.test.ts` checks state projection (missing essential, optional, active-vs-applied, complete without false ATS success); `tests/mascot-guidance.spec.ts` checks visible messages, dialog/focus, responsive rendering and silent default. The repo's web-cockpit CI enforces these alongside the protected application journey checks. CI PASS is distinct from the operator's installed Windows application's refresh, which remains a separate live observation.


## 2026-10-28: birdsong throughout the application journey

### Recorded application outcome

The applicant finishing one job needs a truthful close and an obvious next choice. When the live bound opportunity exactly matches an applied local record, Assist shows a single outcome panel instead of a binding error and more preparation controls. The approved chick stays at 72px or smaller; existing display/body type, teal and paper tokens remain. A ruled definition list separates saved application status, employer receipt capture and automatic tracker synchronization. Aggregate tracker success must never stand in for per-application proof. `View applications` opens the ledger; `Choose another job` dismisses this outcome locally without navigating, closing or submitting the employer tab.

Design references: `UP-1B0AFA8BE` (state-based component critique), `impeccable` (hierarchy and concrete recovery copy), `UP-60B0939CC` (browser-observed desktop/mobile checks). These are registered review references, not copied code or assets; no new dependency or external visual license is introduced. The memorable element is the existing hatch/chick, with quiet evidence rows rather than a new dashboard of decorative cards. `tests/application-outcome.spec.ts` owns exact-binding, pending-versus-captured, sync honesty, active/closed negatives, mobile fit and polling-safe next-job behavior.

The signed-off chick artwork remains a **bundled first-party asset** under `public/escapehatch-mascot.webp`. Vite ships it when the app is built/served; nobody must transfer a private source image, manually copy mascot bytes between developer environments, or load a third-party image URL. The original operator art remains a private reference. Bundle regression tests enforce the approved deployed derivative.

A second sound experience is `src/components/birdsong-control.tsx`, mounted by the permanent `AppShell` rather than the Today-only guide:
- The original synthetic chorus is generated by the Web Audio API. It has no external file, license dependency, network request or separately shipped bird recording.
- **Off by default.** Browsers typically prohibit unprompted audible playback. The user activates **Birdsong on** once in the open cockpit, hears an immediate chirp and then a quiet chirp every 16 seconds until toggling off or the app closes.
- Sound remains activated across route changes because the control is outside the router switch. A closed AudioContext must not keep playing when toggled off.
- Button has `aria-pressed`, a visible On/Off label, and a keyboard-accessible target. Failing audio support is a disabled optional affordance; application forms still function. No animation, modal, login, page navigation or employer submission is triggered by sound.
- The pre-existing **Hear chirp** single-play tutorial affordance remains independently usable.

The guide projects the current verified tracker suggestion as the first active application puzzle and preserves the explicit distinction between locally saved profile details and real employer-required fields. A named opportunity is not a completed form; final Submit, attestations, and protected decisions remain operator-only. Current live Windows runtime observation is required before claiming that the installed app or employer site has the updated assets or fields.

## 2026-12-01: mascot-aligned narration and opt-in audition

**Regression source:** `contracts/application-journey-scenes.v1.json` enabled tutorial voice by default. `tutorial-voice-control.tsx` silently selected the first matching local voice, whose character did not necessarily fit the cheerful hatchling. Old tests asserted autoplay.

**Semantic separation:** mascot is the visual product identity; personality is an explicit style profile; voice is an installed, enumerated local English synthesizer; permission requires previewing the exact persona + voice pair before enabling narration. `src/lib/voice-persona.ts` owns the persona ontology/admission predicate; `src/components/tutorial-voice-control.tsx` remains the only speech engine. Scene text stays public and canonical.

Three fictional audition styles: **Sunny Chick** (warm), **Deadpan Duckling** (dry humor), and **Pocket Comedian** (bouncy). They must not imitate identifiable real people, speak private applicant data, imply employer authority, or authorize final submission. Samples are static public copy.

**Fail-closed behavior:** new installations are silent, legacy `escapehatch.tutorial-voice.v1=on` never carries into `v2`, and an unavailable voice never causes an implicit platform fallback. Changing either selection immediately cancels speech, invalidates consent, and requires another audition. Mute, Escape, pagehide, written guidance, and separately opted-in chirps remain intact.

**Proof matrix:** `npm run test:unit` checks voice filtering, bounded personas, consent admission. `npm run test:browser` checks legacy settings, audition, invalidation, and no fallback. A speech API spy proves requested parameters, not an audible match on the operator's actual speakers. Actual timbre requires operator audition on the installed host.

## 2026-12-02: twelve character voice prototypes and Closer-style regression review

**Merged starting floor:** PR #255, main merge `cede8722779548522f663eadc4f870f85225b676`. This added silent-by-default narration, an opt-in local-voice audition, a single speech owner, and three friendly styles. The prior work is merged source; it is not proof of favorable audible timbre on every device.

**Prototype library:** `src/lib/voice-persona.ts` is the canonical source for 12 independently auditionable character profiles. The original `sunny`, `deadpan`, and `bouncy` IDs are preserved for stored selections. The visible selector groups four profiles each under **Cute & cozy**, **Quirky & curious**, and **Funny & playful**. Every profile has an original public sample, human-friendly description, and bounded rate/pitch settings. The existing tutorial provider uses the user-selected, installed local English voice; no unlicensed recordings or remote synthesis assets are bundled. Browser voices available vary across devices, so these are functioning browser-TTS profiles, not twelve certified distinct humanlike voice recordings.

**Regression recurrence gates:** selection remains explicit and defaults to silence; old v1 autoplay cannot reactivate speech; every profile is visible and auditionable; changing a voice/profile or muting cancels pending playback. A sample must reach `onend` with its current preview generation and selected pair intact before the pair is admitted for narration; `onstart` alone is not enough. The persisted pair key additionally includes the current sample, rate and pitch; changed profile sound cannot reuse approval from an older release. Neither a canceled sample nor a stale callback can authorize narration. A visible Stop sample button (including mobile sticky control) and Escape immediately cancel an unwanted audition; preview playback never relies on the tutorial-enabled Escape handler. Public static sample copy never contains applicant fields. Separate chirps and the employer Submit control remain unaffected.

**Executable acceptance:** `python scripts/validate_feature_ontology.py` now reconciles all 12 IDs and a 4/4/4 style distribution against the scene contract. `python -m unittest tests.test_feature_ontology` checks missing-prototype and incomplete-audition negatives. `npm run test:unit`, `npm run typecheck`, `npm run build` and Playwright browser regression exercise the profile catalog and permission flows. GitHub CI receipts are required before mainline delivery; a host speaker audition and actual installed-app readback remain independent evidence gates.

**Closers coverage:** P83 recovered the merged PR instead of treating the earlier open-PR report as current. P03 found three profiles and a premature `onstart` admission. P141 selected a bounded twelve-profile expansion with no TTS-service dependency. P124 preserves the existing single controller, scene registry, storage keys and voice-on/off guards. P04's host dispatch/installed audio certification is not claimed by a GitHub source commit. MoonWake's native walker must run on a compatible actual checkout to issue its own stage receipts.
