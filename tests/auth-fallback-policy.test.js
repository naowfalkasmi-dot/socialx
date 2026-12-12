import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const authSource = fs.readFileSync(new URL('../auth.js', import.meta.url), 'utf8');

function runAuthWithoutBridge(allowFallback) {
  let supabaseCalls = 0;
  const classList = { toggle() {}, add() {}, remove() {} };
  const document = {
    body: { append() {} },
    createElement() {
      return {
        style: {},
        classList,
        setAttribute() {},
        querySelector() { return { textContent: '' }; },
        append() {},
        remove() {}
      };
    },
    getElementById() { return null; },
    querySelector() { return null; }
  };
  const auth = {
    onAuthStateChange() {},
    getSession() { return Promise.resolve({ data: { session: null } }); },
    signOut() { return Promise.resolve({ error: null }); }
  };
  const window = {
    supabase: {
      createClient() {
        supabaseCalls++;
        return { auth };
      }
    }
  };
  if (allowFallback) window.SOCIALX_ALLOW_SUPABASE_FALLBACK = true;
  vm.runInNewContext(authSource, {
    window,
    document,
    console: { error() {}, warn() {} },
    URLSearchParams,
    location: { search: '', origin: 'https://example.test', pathname: '/' }
  });
  return { supabaseCalls, window };
}

test('auth.js refuses implicit Supabase fallback when the Appwrite bridge is unavailable', () => {
  const result = runAuthWithoutBridge(false);
  assert.equal(result.supabaseCalls, 0);
  assert.equal(result.window.sb, undefined);
  assert.match(result.window.__sxAuthInitError, /Appwrite/);
});

test('auth.js permits Supabase fallback only after explicit temporary opt-in', () => {
  const result = runAuthWithoutBridge(true);
  assert.equal(result.supabaseCalls, 1);
  assert.ok(result.window.sb);
});

test('auth.js never bypasses the one-time recovery secret with updateUser', () => {
  assert.match(authSource, /completePasswordRecovery/);
  assert.match(authSource, /استعادة كلمة السر الآمنة غير متوفرة/);
  assert.doesNotMatch(authSource, /updateUser\(\s*\{\s*password\s*:\s*password\s*\}\s*\)/);
});

test('auth.js selects the Appwrite bridge before any Supabase fallback', () => {
  let bridgeCalls = 0;
  let supabaseCalls = 0;
  const auth = {
    onAuthStateChange() {},
    getSession() { return Promise.resolve({ data: { session: null } }); },
    signOut() { return Promise.resolve({ error: null }); }
  };
  const document = {
    body: { append() {} },
    createElement() {
      return {
        style: {},
        classList: { toggle() {}, add() {}, remove() {} },
        setAttribute() {},
        querySelector() { return { textContent: '' }; },
        append() {},
        remove() {}
      };
    },
    getElementById() { return null; },
    querySelector() { return null; }
  };
  const window = {
    Appwrite: {},
    SocialXAppwriteBridge: {
      createAppwriteSupabaseBridge() {
        bridgeCalls++;
        return { auth };
      }
    },
    supabase: {
      createClient() {
        supabaseCalls++;
        return { auth };
      }
    }
  };
  vm.runInNewContext(authSource, {
    window,
    document,
    console: { error() {}, warn() {} },
    URLSearchParams,
    location: { search: '', origin: 'https://example.test', pathname: '/' }
  });
  assert.equal(bridgeCalls, 1);
  assert.equal(supabaseCalls, 0);
  assert.equal(window.sb.auth, auth);
});
