import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOST_PLATFORMS,
  compareBrowserVersions,
  decideOperatorBrowserBinding,
  type OperatorBrowserObservation,
} from './operator-browser-binding-lifecycle.ts';

function observation(
  overrides: Partial<OperatorBrowserObservation> = {},
): OperatorBrowserObservation {
  return {
    operatorAuthorized: true,
    lifecycleBound: true,
    preferredBrowser: 'Chrome',
    activeBrowser: 'chrome',
    detectedBrowsers: ['chrome', 'firefox'],
    activeBrowserSessionAvailable: true,
    authProvenance: 'AUTHENTICATED',
    extensionInstalled: true,
    extensionVersion: '1.4.0',
    minimumExtensionVersion: '1.2.0',
    extensionConnectsToOperatorProfile: true,
    alreadyBound: false,
    platform: 'windows',
    ...overrides,
  };
}

test('binds preferred browser when auth and extension are ready', () => {
  const result = decideOperatorBrowserBinding(observation());
  assert.equal(result.decision, 'READY_TO_BIND');
  assert.deepEqual(result.flags, []);
  assert.deepEqual(result.steps, [
    { step: 'BIND_OPERATOR_BROWSER', browser: 'chrome', platform: 'windows' },
  ]);
  assert.equal(result.operatorPrompt, null);
});

test('continues an existing bound session', () => {
  const result = decideOperatorBrowserBinding(observation({ alreadyBound: true }));
  assert.equal(result.decision, 'BOUND_READY');
  assert.deepEqual(result.steps, [
    { step: 'CONTINUE_BOUND_SESSION', browser: 'chrome', platform: 'windows' },
  ]);
});

test('holds before binding when not authorized or not lifecycle-bound', () => {
  const unauthorized = decideOperatorBrowserBinding(observation({ operatorAuthorized: false }));
  assert.equal(unauthorized.decision, 'HOLD');
  assert.deepEqual(unauthorized.steps, []);
  const unbound = decideOperatorBrowserBinding(observation({ lifecycleBound: false }));
  assert.equal(unbound.decision, 'HOLD');
  assert.deepEqual(unbound.steps, []);
});

test('requests operator sign-in when auth is required or unknown and never binds', () => {
  const required = decideOperatorBrowserBinding(observation({ authProvenance: 'AUTH_REQUIRED' }));
  assert.equal(required.decision, 'OPERATOR_ACTION_REQUIRED');
  assert.deepEqual(required.flags, ['AUTH_REQUIRED']);
  assert.equal(required.steps.some(step => step.step === 'BIND_OPERATOR_BROWSER'), false);
  assert.match(required.operatorPrompt ?? '', /Sign in to chrome/);
  const unknown = decideOperatorBrowserBinding(observation({ authProvenance: 'UNKNOWN' }));
  assert.equal(unknown.decision, 'OPERATOR_ACTION_REQUIRED');
  assert.deepEqual(unknown.flags, ['AUTH_UNKNOWN']);
  assert.match(unknown.operatorPrompt ?? '', /could not prove a signed-in session/);
});

test('flags a session that is in a different browser and points to settings', () => {
  const result = decideOperatorBrowserBinding(
    observation({ preferredBrowser: 'firefox', activeBrowser: 'chrome' }),
  );
  assert.equal(result.decision, 'OPERATOR_ACTION_REQUIRED');
  assert.deepEqual(result.flags, ['PREFERRED_BROWSER_NOT_AUTHENTICATED']);
  assert.deepEqual(result.steps.at(-1), {
    step: 'REQUEST_OPERATOR_SIGN_IN',
    browser: 'firefox',
    reason: 'PREFERRED_BROWSER_NOT_AUTHENTICATED',
  });
  assert.match(result.operatorPrompt ?? '', /change your preferred browser in EscapeHatch settings/);
});

test('missing preference or unavailable browser holds with a configuration prompt', () => {
  const missing = decideOperatorBrowserBinding(observation({ preferredBrowser: '' }));
  assert.equal(missing.decision, 'HOLD');
  assert.deepEqual(missing.flags, ['CONFIG_PREFERENCE_MISSING']);
  assert.equal(missing.steps[0].step, 'SET_PREFERRED_BROWSER');
  assert.match(missing.operatorPrompt ?? '', /preferred browser/);
  const absent = decideOperatorBrowserBinding(observation({ preferredBrowser: 'brave' }));
  assert.equal(absent.decision, 'HOLD');
  assert.deepEqual(absent.flags, ['BROWSER_NOT_AVAILABLE']);
  assert.equal(absent.steps[0].step, 'INSTALL_OR_SELECT_BROWSER');
});

test('stale or missing extension and unbound profile are flags with remediation steps', () => {
  const missing = decideOperatorBrowserBinding(observation({ extensionInstalled: false }));
  assert.equal(missing.decision, 'CONFIGURATION_ACTION_REQUIRED');
  assert.deepEqual(missing.flags, ['EXTENSION_MISSING']);
  assert.deepEqual(missing.steps, [{ step: 'BOOTSTRAP_EXTENSION', browser: 'chrome' }]);
  const stale = decideOperatorBrowserBinding(observation({ extensionVersion: '1.1.9' }));
  assert.equal(stale.decision, 'CONFIGURATION_ACTION_REQUIRED');
  assert.deepEqual(stale.flags, ['EXTENSION_STALE']);
  assert.deepEqual(stale.steps, [
    {
      step: 'UPDATE_EXTENSION',
      browser: 'chrome',
      installedVersion: '1.1.9',
      minimumVersion: '1.2.0',
    },
  ]);
  const isolated = decideOperatorBrowserBinding(
    observation({ extensionConnectsToOperatorProfile: false }),
  );
  assert.equal(isolated.decision, 'CONFIGURATION_ACTION_REQUIRED');
  assert.deepEqual(isolated.flags, ['PROFILE_NOT_BOUND']);
  assert.deepEqual(isolated.steps, [{ step: 'CONNECT_OPERATOR_PROFILE', browser: 'chrome' }]);
});

test('extension and auth fixes are both listed, and unavailable sessions hold', () => {
  const both = decideOperatorBrowserBinding(
    observation({ extensionInstalled: false, authProvenance: 'AUTH_REQUIRED' }),
  );
  assert.equal(both.decision, 'OPERATOR_ACTION_REQUIRED');
  assert.deepEqual(both.flags, ['EXTENSION_MISSING', 'AUTH_REQUIRED']);
  assert.equal(both.steps.length, 2);
  const unavailable = decideOperatorBrowserBinding(
    observation({ activeBrowserSessionAvailable: false }),
  );
  assert.equal(unavailable.decision, 'OPERATOR_ACTION_REQUIRED');
  assert.deepEqual(unavailable.flags, ['OPERATOR_SESSION_UNAVAILABLE']);
});

test('decision is platform-agnostic and never echoes secret-shaped fields', () => {
  for (const platform of HOST_PLATFORMS) {
    const result = decideOperatorBrowserBinding(observation({ platform }));
    assert.equal(result.decision, 'READY_TO_BIND');
    assert.equal(result.platform, platform);
  }
  const seen = JSON.stringify(
    decideOperatorBrowserBinding({
      ...observation(),
      password: 'never-echo',
      sessionCookie: 'never-echo',
    } as OperatorBrowserObservation),
  );
  assert.equal(seen.includes('never-echo'), false);
});

test('numeric version comparison handles multi-digit segments', () => {
  assert.equal(compareBrowserVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareBrowserVersions('v1.2', '1.2.0'), 0);
  assert.equal(compareBrowserVersions('1.1.9', '1.2.0'), -1);
  assert.equal(compareBrowserVersions('unknown', '1.0.0'), -1);
});
