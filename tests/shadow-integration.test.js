import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APPWRITE_PUBLIC_CONFIG, DECISION_FLAGS, FUNCTIONS, TABLES } from '../appwrite/config.js';
import { createBrowserAppwriteClient } from '../appwrite/sdk/browser-client.js';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

test('public Appwrite configuration contains the expected project identifiers', () => {
  assert.equal(APPWRITE_PUBLIC_CONFIG.endpoint, 'https://fra.cloud.appwrite.io/v1');
  assert.equal(APPWRITE_PUBLIC_CONFIG.projectId, '6b12205b003a632dc9f6');
  assert.equal(APPWRITE_PUBLIC_CONFIG.databaseId, '6b1223940018bf1d501d');
  assert.equal(APPWRITE_PUBLIC_CONFIG.storageBucketId, 'socialx_media');
});

test('Appwrite remains configured as a shadow integration beside Supabase', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const shadow = fs.readFileSync(new URL('../appwrite/shadow-init.js', import.meta.url), 'utf8');
  assert.match(html, /appwrite\/shadow-init\.js/);
  assert.match(html, /supabase-js/);
  assert.match(shadow, /window\.sb/);
  assert.match(shadow, /socialxAppwriteShadow/);
});

test('browser adapter exports a factory and does not require a server API key', () => {
  assert.equal(typeof createBrowserAppwriteClient, 'function');
  const source = fs.readFileSync(new URL('../appwrite/sdk/browser-client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /APPWRITE_API_KEY|\.setKey\s*\(|x-appwrite-key/i);
  assert.ok(DECISION_FLAGS);
  assert.ok(TABLES.PROFILES);
  assert.ok(FUNCTIONS.MANAGE_PROFILE);
});

test('report function keeps moderation behind trusted admin authorization', () => {
  const report = read('../appwrite/functions/submit-report/main.js');
  const sdk = read('../appwrite/sdk/server.js');
  assert.match(report, /listForModeration/);
  assert.match(report, /isAuthorizedModerator/);
  assert.match(report, /listMemberships/);
  assert.match(report, /action === 'update'.*action === 'delete'/s);
  assert.match(sdk, /teams:\s*new Teams\(adminClient\)/);
});


test('notification creation requires a verified source event owned by the caller', () => {
  const source = read('../appwrite/functions/create-notification/main.js');
  assert.match(source, /async function verifyNotificationEvent/);
  assert.match(source, /Query\.equal\('user_id', actorId\)/);
  assert.match(source, /Query\.equal\('follower_id', actorId\)/);
  assert.match(source, /Query\.equal\('from_user', actorId\)/);
  assert.match(source, /comment\.user_id !== actorId/);
  assert.match(source, /if \(!event\)/);
  assert.doesNotMatch(source, /const targetUserId = String\(body\.user_id/);
});


test('match profile rejects non-boolean visibility and invalid discovery age bounds', async () => {
  const { handle } = await import('../appwrite/functions/manage-match-profile/main.js');
  const deps = {
    databaseId: 'test-db',
    storageBucketId: 'test-bucket',
    tablesDB: { listRows: async () => { throw new Error('Database should not be queried for invalid input'); } },
    storage: {},
    users: { get: async ({ userId }) => ({ $id: userId, status: true }) }
  };
  const invoke = async (body) => {
    const res = { json: (data, statusCode) => ({ statusCode, body: data }) };
    return handle({ req: { headers: { 'x-appwrite-user-id': 'user-1' }, bodyJson: body }, res }, deps);
  };

  const invalidVisibility = await invoke({ action: 'upsert', display_name: 'Tester', age: 25, visible: 'false' });
  assert.equal(invalidVisibility.statusCode, 400);
  assert.match(invalidVisibility.body.error, /visible/);

  const invalidAge = await invoke({ action: 'discover', ageMin: 'NaN', ageMax: 40 });
  assert.equal(invalidAge.statusCode, 400);
  assert.match(invalidAge.body.error, /العمر/);
});
