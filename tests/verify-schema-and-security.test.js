import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  APPWRITE_PUBLIC_CONFIG,
  DECISION_FLAGS,
  STORAGE_SPEC,
  TABLES
} from '../appwrite/config.js';
import { getStorageBucketPermissions } from '../appwrite/permissions.js';
import {
  DEFAULT_DECISION_FLAGS,
  getServerAppwriteConfig,
  getServerDecisionFlags
} from '../appwrite/server-config.js';

const source = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

test('server configuration keeps public identifiers separate from server secrets', () => {
  assert.equal(DEFAULT_DECISION_FLAGS, DECISION_FLAGS);
  assert.equal(getServerAppwriteConfig({}).apiKey, '');
  assert.equal(getServerAppwriteConfig({}).projectId, APPWRITE_PUBLIC_CONFIG.projectId);
  assert.equal(getServerAppwriteConfig({ APPWRITE_API_KEY: 'test-only' }).apiKey, 'test-only');
});

test('decision flags accept environment overrides without mutating browser defaults', () => {
  const flags = getServerDecisionFlags({ SX_PREFS_SYNC_MODE: 'cloud_only' });
  assert.equal(flags.PREFS_SYNC_MODE, 'cloud_only');
  assert.equal(DECISION_FLAGS.PREFS_SYNC_MODE, 'hybrid');
});

test('schema setup defaults to dry-run and requires explicit apply mode', () => {
  const setup = source('setup-appwrite-schema.js');
  assert.match(setup, /isDryRunMode:\s*!hasApply/);
  assert.match(setup, /if\s*\(hasApply\s*&&\s*!srvCfg\.apiKey\)/);
  assert.match(setup, /--apply/);
  assert.match(setup, /--dry-run/);
});

test('storage and table definitions include the expected SocialX resources', () => {
  assert.equal(STORAGE_SPEC.bucketId, 'socialx_media');
  assert.ok(STORAGE_SPEC.fileSecurity);
  assert.ok(TABLES.PROFILES);
  assert.ok(TABLES.MESSAGES);
  assert.ok(TABLES.MATCH_REPORTS);
});

test('browser-facing files do not contain Appwrite server credentials or SDK imports', () => {
  for (const file of [
    'index.html', 'auth.js', 'appwrite/config.js',
    'appwrite/shadow-init.js', 'appwrite/sdk/browser-client.js'
  ]) {
    const text = source(file);
    assert.doesNotMatch(text, /APPWRITE_API_KEY|x-appwrite-key|node-appwrite|\.setKey\s*\(/i, file);
  }
});


test('storage bucket does not grant blanket read access when file security is enabled', () => {
  const policy = getStorageBucketPermissions();
  assert.equal(policy.fileSecurity, true);
  assert.ok(policy.bucketPermissions.some(permission => permission.startsWith('create(')));
  assert.equal(policy.bucketPermissions.some(permission => permission.startsWith('read(')), false);
});
