import test from 'node:test';
import assert from 'node:assert/strict';
import { runSourceAudit } from '../scripts/supabase-source-audit.js';

test('source audit is metadata-only and performs only HEAD/GET requests', async () => {
  const calls = [];
  const output = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    if (options.method === 'HEAD') {
      return { ok: true, status: 200, headers: { get: () => '0-0/7' } };
    }
    if (String(url).includes('/auth/v1/admin/users')) {
      return { ok: true, status: 200, json: async () => ({ total: 11, users: [{ id: 'sample-user' }] }) };
    }
    if (String(url).endsWith('/rest/v1/')) {
      return { ok: true, status: 200, json: async () => ({
        definitions: { profiles: { properties: { id: { type: 'string' }, username: { type: 'string' } } } }
      }) };
    }
    return { ok: true, status: 200, json: async () => [{ id: 'avatars', name: 'avatars' }] };
  };

  const report = await runSourceAudit({
    env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'do-not-print' },
    fetchImpl,
    write: (value) => output.push(value)
  });

  assert.equal(report.tables.length, 16);
  assert.ok(report.tables.every((row) => row.count === 7));
  assert.equal(report.authUsers.exactCount, null);
  assert.equal(report.authUsers.usersReturnedInSample, 1);
  assert.deepEqual(report.storageBuckets.names, ['avatars']);
  assert.equal(report.sourceSchema.status, 'ok');
  assert.deepEqual(report.sourceSchema.tables.find((row) => row.table === 'profiles').columns.map((column) => column.name), ['id', 'username']);
  assert.equal(report.writesPerformed, 0);
  assert.equal(report.rowContentsExported, 0);
  assert.ok(calls.every((call) => ['HEAD', 'GET'].includes(call.method)));
  assert.equal(output.length, 1);
  assert.equal(output[0].includes('do-not-print'), false);
});

test('source audit refuses to run without a service credential', async () => {
  await assert.rejects(
    () => runSourceAudit({ env: {}, fetchImpl: async () => { throw new Error('must not call'); } }),
    /Missing SUPABASE_SERVICE_ROLE_KEY/
  );
});

test('source audit rejects non-HTTPS source URLs', async () => {
  await assert.rejects(
    () => runSourceAudit({
      env: { SUPABASE_URL: 'http://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x' },
      fetchImpl: async () => { throw new Error('must not call'); }
    }),
    /must use HTTPS/
  );
});
