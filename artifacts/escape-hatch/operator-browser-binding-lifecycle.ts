/**
 * Operator browser binding — deterministic lifecycle code for the decision
 * model in docs/agent/OPERATOR_BROWSER_BINDING_DECISION_MODEL.md.
 *
 * Non-deterministic reasoning writes the decision model. This pure module
 * executes it the same way on every host and platform: no browser, network,
 * filesystem or secrets. Host adapters supply observations and perform actions.
 *
 * Issue: #268 · Parent: #69
 */

export const BROWSER_CHOICES = [
  'chrome',
  'edge',
  'firefox',
  'brave',
  'safari',
  'chromium',
  'other',
] as const;
export type BrowserChoice = (typeof BROWSER_CHOICES)[number];

export const HOST_PLATFORMS = ['windows', 'macos', 'linux', 'android', 'ios', 'other'] as const;
export type HostPlatform = (typeof HOST_PLATFORMS)[number];

export type AuthProvenanceState = 'AUTHENTICATED' | 'AUTH_REQUIRED' | 'UNKNOWN';

export type BindingFlag =
  | 'AUTH_REQUIRED'
  | 'AUTH_UNKNOWN'
  | 'PREFERRED_BROWSER_NOT_AUTHENTICATED'
  | 'BROWSER_NOT_AVAILABLE'
  | 'EXTENSION_MISSING'
  | 'EXTENSION_STALE'
  | 'PROFILE_NOT_BOUND'
  | 'CONFIG_PREFERENCE_MISSING'
  | 'OPERATOR_SESSION_UNAVAILABLE';

export type BindingDecision =
  | 'HOLD'
  | 'OPERATOR_ACTION_REQUIRED'
  | 'CONFIGURATION_ACTION_REQUIRED'
  | 'READY_TO_BIND'
  | 'BOUND_READY';

export type SignInReason =
  | 'AUTH_REQUIRED'
  | 'AUTH_UNKNOWN'
  | 'PREFERRED_BROWSER_NOT_AUTHENTICATED'
  | 'OPERATOR_SESSION_UNAVAILABLE';

export type BindingStep =
  | { step: 'SET_PREFERRED_BROWSER'; platform: HostPlatform; detectedBrowsers: string[] }
  | { step: 'INSTALL_OR_SELECT_BROWSER'; browser: string; platform: HostPlatform }
  | { step: 'BOOTSTRAP_EXTENSION'; browser: string }
  | {
      step: 'UPDATE_EXTENSION';
      browser: string;
      installedVersion: string;
      minimumVersion: string;
    }
  | { step: 'CONNECT_OPERATOR_PROFILE'; browser: string }
  | { step: 'REQUEST_OPERATOR_SIGN_IN'; browser: string; reason: SignInReason }
  | { step: 'BIND_OPERATOR_BROWSER'; browser: string; platform: HostPlatform }
  | { step: 'CONTINUE_BOUND_SESSION'; browser: string; platform: HostPlatform };

export type OperatorBrowserObservation = {
  /** Operator explicitly asked to bind this lifecycle to their browser. */
  operatorAuthorized: boolean;
  /** Lifecycle is already scoped to the exact saved opportunity and origin. */
  lifecycleBound: boolean;
  /** Operator's chosen browser family (for example chrome, edge, firefox, safari). */
  preferredBrowser?: string | null;
  /** Browser family that currently carries the observed authenticated session. */
  activeBrowser?: string | null;
  /** Installed or available browser families on this host. */
  detectedBrowsers: string[];
  /** Existing browser session can be attached by the host adapter. */
  activeBrowserSessionAvailable: boolean;
  authProvenance: AuthProvenanceState;
  extensionInstalled: boolean;
  extensionVersion?: string | null;
  minimumExtensionVersion: string;
  /** Extension is attached to the operator's own profile, not an isolated profile. */
  extensionConnectsToOperatorProfile: boolean;
  /** This lifecycle is already bound to that browser session. */
  alreadyBound: boolean;
  platform: HostPlatform;
};

export type OperatorBrowserBindingDecision = {
  decision: BindingDecision;
  flags: BindingFlag[];
  steps: BindingStep[];
  operatorPrompt: string | null;
  browser: string | null;
  platform: HostPlatform;
};

function normalizeBrowser(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** Numeric dotted-version comparison. Unparseable parts count as zero. */
export function compareBrowserVersions(left: string, right: string): -1 | 0 | 1 {
  const parse = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map(part => {
        const number = Number.parseInt(part, 10);
        return Number.isFinite(number) ? number : 0;
      });
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference < 0) return -1;
    if (difference > 0) return 1;
  }
  return 0;
}

/**
 * Ordered deterministic binding decision. Holds stop before any binding.
 * Auth and preference failures never fall back to an isolated profile.
 */
export function decideOperatorBrowserBinding(
  input: OperatorBrowserObservation,
): OperatorBrowserBindingDecision {
  const empty = { flags: [] as BindingFlag[], steps: [] as BindingStep[], browser: null as string | null };
  if (!input.operatorAuthorized) {
    return { ...empty, decision: 'HOLD', operatorPrompt: null, platform: input.platform };
  }
  if (!input.lifecycleBound) {
    return { ...empty, decision: 'HOLD', operatorPrompt: null, platform: input.platform };
  }
  const preferred = normalizeBrowser(input.preferredBrowser);
  const detected = input.detectedBrowsers.map(normalizeBrowser).filter(Boolean);
  if (!preferred) {
    return {
      decision: 'HOLD',
      flags: ['CONFIG_PREFERENCE_MISSING'],
      steps: [{ step: 'SET_PREFERRED_BROWSER', platform: input.platform, detectedBrowsers: detected }],
      operatorPrompt:
        'Choose your preferred browser in EscapeHatch settings, then retry this application step.',
      browser: null,
      platform: input.platform,
    };
  }
  if (!detected.includes(preferred)) {
    return {
      decision: 'HOLD',
      flags: ['BROWSER_NOT_AVAILABLE'],
      steps: [{ step: 'INSTALL_OR_SELECT_BROWSER', browser: preferred, platform: input.platform }],
      operatorPrompt: `${preferred} is not available on this computer. Install ${preferred} or choose another preferred browser in EscapeHatch settings.`,
      browser: preferred,
      platform: input.platform,
    };
  }

  const flags: BindingFlag[] = [];
  const steps: BindingStep[] = [];
  let configPrompt: string | null = null;

  if (!input.extensionInstalled) {
    flags.push('EXTENSION_MISSING');
    steps.push({ step: 'BOOTSTRAP_EXTENSION', browser: preferred });
    configPrompt = `Install the latest EscapeHatch extension in ${preferred}, then retry. EscapeHatch does not keep stale extension builds.`;
  } else if (
    compareBrowserVersions(input.extensionVersion ?? '0', input.minimumExtensionVersion) < 0
  ) {
    flags.push('EXTENSION_STALE');
    steps.push({
      step: 'UPDATE_EXTENSION',
      browser: preferred,
      installedVersion: input.extensionVersion ?? 'unknown',
      minimumVersion: input.minimumExtensionVersion,
    });
    configPrompt = `Update the EscapeHatch extension in ${preferred} to version ${input.minimumExtensionVersion} or later, then retry.`;
  } else if (!input.extensionConnectsToOperatorProfile) {
    flags.push('PROFILE_NOT_BOUND');
    steps.push({ step: 'CONNECT_OPERATOR_PROFILE', browser: preferred });
    configPrompt = `Connect the EscapeHatch extension to your own ${preferred} profile, not a fresh isolated profile.`;
  }

  const active = normalizeBrowser(input.activeBrowser);
  let signInReason: SignInReason | null = null;
  if (input.authProvenance === 'AUTH_REQUIRED') {
    flags.push('AUTH_REQUIRED');
    signInReason = 'AUTH_REQUIRED';
  } else if (input.authProvenance === 'UNKNOWN') {
    flags.push('AUTH_UNKNOWN');
    signInReason = 'AUTH_UNKNOWN';
  } else if (active && active !== preferred) {
    flags.push('PREFERRED_BROWSER_NOT_AUTHENTICATED');
    signInReason = 'PREFERRED_BROWSER_NOT_AUTHENTICATED';
  } else if (!input.activeBrowserSessionAvailable) {
    flags.push('OPERATOR_SESSION_UNAVAILABLE');
    signInReason = 'OPERATOR_SESSION_UNAVAILABLE';
  }

  if (signInReason) {
    steps.push({ step: 'REQUEST_OPERATOR_SIGN_IN', browser: preferred, reason: signInReason });
    const prompts: Record<SignInReason, string> = {
      AUTH_REQUIRED: `Sign in to ${preferred} on this computer, then retry. EscapeHatch will bind that signed-in session.`,
      AUTH_UNKNOWN: `EscapeHatch could not prove a signed-in session in ${preferred}. Open ${preferred}, confirm you are signed in, then retry.`,
      PREFERRED_BROWSER_NOT_AUTHENTICATED: `Your signed-in session is in ${active || 'another browser'}, not ${preferred}. Sign in to ${preferred}, or change your preferred browser in EscapeHatch settings.`,
      OPERATOR_SESSION_UNAVAILABLE: `Open ${preferred} with your existing profile so EscapeHatch can attach to the signed-in session, then retry.`,
    };
    return {
      decision: 'OPERATOR_ACTION_REQUIRED',
      flags,
      steps,
      operatorPrompt: prompts[signInReason],
      browser: preferred,
      platform: input.platform,
    };
  }

  if (flags.length > 0) {
    return {
      decision: 'CONFIGURATION_ACTION_REQUIRED',
      flags,
      steps,
      operatorPrompt: configPrompt,
      browser: preferred,
      platform: input.platform,
    };
  }

  if (input.alreadyBound) {
    return {
      decision: 'BOUND_READY',
      flags: [],
      steps: [{ step: 'CONTINUE_BOUND_SESSION', browser: preferred, platform: input.platform }],
      operatorPrompt: null,
      browser: preferred,
      platform: input.platform,
    };
  }
  return {
    decision: 'READY_TO_BIND',
    flags: [],
    steps: [{ step: 'BIND_OPERATOR_BROWSER', browser: preferred, platform: input.platform }],
    operatorPrompt: null,
    browser: preferred,
    platform: input.platform,
  };
}
