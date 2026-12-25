# Operator browser binding and auth provenance decision model

**Status:** CODED and TESTED (synthetic). Live host adapter and provider effects are separate. **Issue:** #268 · **Parent:** #69, #265 · **Philosophy/provenance:** `docs/STRANGLER_PATTERN.md`

## Objective

Bind EscapeHatch lifecycles and job applications to the operator's browser of choice, which is usually already authenticated. Do not default to a fresh isolated profile. When auth, extension state or preference is missing or uncertain, emit a flag and an operator prompt so the operator can rectify the configuration.

## Observed inputs

| Input | Meaning |
| --- | --- |
| `operatorAuthorized` | Operator explicitly asked to bind this lifecycle to their browser |
| `lifecycleBound` | Lifecycle is scoped to the exact saved opportunity and origin |
| `preferredBrowser` | Operator's chosen browser family (for example `chrome`, `edge`, `firefox`, `safari`) |
| `activeBrowser` | Browser family that carries the observed session |
| `detectedBrowsers` | Browser families available on this host |
| `activeBrowserSessionAvailable` | Host adapter can attach to the existing session |
| `authProvenance` | `AUTHENTICATED`, `AUTH_REQUIRED` or `UNKNOWN` |
| `extensionInstalled`, `extensionVersion`, `minimumExtensionVersion` | Extension presence and freshness |
| `extensionConnectsToOperatorProfile` | Extension is attached to the operator's own profile |
| `alreadyBound` | Lifecycle already holds a bound session |
| `platform` | Host platform (`windows`, `macos`, `linux`, `android`, `ios`, `other`) |

## Decision lifecycle (ordered, deterministic)

1. `operatorAuthorized` false → **HOLD**.
2. `lifecycleBound` false → **HOLD**.
3. No preferred browser → **HOLD** with `CONFIG_PREFERENCE_MISSING` and step `SET_PREFERRED_BROWSER`.
4. Preferred browser not detected on the host → **HOLD** with `BROWSER_NOT_AVAILABLE` and step `INSTALL_OR_SELECT_BROWSER`.
5. Extension missing, older than minimum, or not connected to the operator profile → add flag and remediation step (`BOOTSTRAP_EXTENSION`, `UPDATE_EXTENSION`, `CONNECT_OPERATOR_PROFILE`).
6. Auth or session problem → add flag `AUTH_REQUIRED`, `AUTH_UNKNOWN`, `PREFERRED_BROWSER_NOT_AUTHENTICATED` or `OPERATOR_SESSION_UNAVAILABLE`, add step `REQUEST_OPERATOR_SIGN_IN`, and return **OPERATOR_ACTION_REQUIRED** with an operator prompt. No binding step is emitted.
7. Extension findings only → return **CONFIGURATION_ACTION_REQUIRED** with the remediation steps and prompt.
8. `alreadyBound` true → **BOUND_READY** with step `CONTINUE_BOUND_SESSION`.
9. Otherwise → **READY_TO_BIND** with step `BIND_OPERATOR_BROWSER`.

## Provenance flags and prompts

- Flags explain why binding is blocked: `AUTH_REQUIRED`, `AUTH_UNKNOWN`, `PREFERRED_BROWSER_NOT_AUTHENTICATED`, `BROWSER_NOT_AVAILABLE`, `EXTENSION_MISSING`, `EXTENSION_STALE`, `PROFILE_NOT_BOUND`, `CONFIG_PREFERENCE_MISSING`, `OPERATOR_SESSION_UNAVAILABLE`.
- Each flag maps to an operator prompt in plain language and, where useful, a concrete settings action. EscapeHatch does not silently fall back to an isolated profile or a different browser.
- Stale extension builds are replaced with the latest build. Old builds are not kept.
- The decision result never includes passwords, cookies, tokens or session secrets.

## Code and parity

- Deterministic code: `artifacts/escape-hatch/operator-browser-binding-lifecycle.ts`
- Regression tests: `artifacts/escape-hatch/operator-browser-binding-lifecycle.test.ts`
- Model-code parity rule: a change to this document and its code/tests lands together under one issue.

## Open execution entry point

The live host adapter that observes the operator's real browser profile, attaches the managed runtime, replaces a stale extension and records auth provenance is not implemented here. The runtime currently uses a managed isolated profile. Until that adapter is observed on a host, browser binding is `CODED` and `TESTED` only, not live.
