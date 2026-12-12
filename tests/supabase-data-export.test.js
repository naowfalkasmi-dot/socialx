import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TABLES } from '../appwrite/config.js';
import { exportSupabaseTables } from '../scripts/supabase-data-export.js';

const tableNames = Object.values(TABLES);
function response({ ok = true, status = 200, rows = [], contentRange = '0-1/2', json } = {}) {
  return {
    ok, status,
    headers: { get: (name) => name.toLowerCase() === 'content-range' ? contentRange : null },
    json: async () => json === undefined ? rows : json
  };
}
function createMockFetch({ total = 2, pageRows = null, failOnOffset = null, omitId = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url);
    calls.push({ url: String(url), method: options.method });
    if (parsed.pathname === '/rest/v1/') {
      const definitions = Object.fromEntries(tableNames.map((table) => [
        table,
        { properties: omitId ? { user_id: { type: 'string' } } : { id: { type: 'string' }, user_id: { type: 'string' } } }
      ]));
      return response({ json: { definitions } });
    }
    if (options.method === 'HEAD') return response({ rows: [], contentRange: '0-0/' + total });
    const start = Number(options.headers.Range.split('-')[0]);
    if (failOnOffset === start) throw new Error('simulated network interruption');
    const rows = pageRows ? pageRows(start) : start === 0 ? [{ id: 'a', user_id: 'u1' }, { id: 'b', user_id: 'u2' }] : [];
    return response({ rows, contentRange: '0-' + Math.max(0, total - 1) + '/' + total });
  };
  return { fetchImpl, calls };
}

test('export requires credentials and never calls network without them', async () => {
  await assert.rejects(
    () => exportSupabaseTables({ env: {}, fetchImpl: async () => { throw new Error('must not call'); } }),
    /Missing SUPABASE_SERVICE_ROLE_KEY/
  );
});

test('export preflights schema and exact counts, paginates and uses only GET/HEAD', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-export-'));
  const { fetchImpl, calls } = createMockFetch({ total: 2 });
  try {
    const result = await exportSupabaseTables({
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'secret' },
      fetchImpl, outputDir, pageSize: 2, write: () => {}
    });
    assert.equal(result.status, 'complete');
    assert.equal(result.tables.length, 16);
    const rows = await fs.readFile(path.join(outputDir, 'profiles.ndjson'), 'utf8');
    assert.equal(rows.trim().split('\n').length, 2);
    const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.writesPerformed, 0);
    assert.equal(manifest.tables[0].exportedRows, 2);
    assert.ok(calls.every((call) => ['GET', 'HEAD'].includes(call.method)));
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('export stops before writing any rows if a table has no visible id column', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-no-id-'));
  const { fetchImpl } = createMockFetch({ omitId: true });
  try {
    await assert.rejects(
      () => exportSupabaseTables({
        env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'secret' },
        fetchImpl, outputDir, write: () => {}
      }),
      /has no visible id column/
    );
    assert.deepEqual(await fs.readdir(outputDir), []);
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('export refuses duplicate or non-ascending ids instead of producing a misleading backup', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-bad-order-'));
  const { fetchImpl } = createMockFetch({
    total: 2,
    pageRows: () => [{ id: 'b' }, { id: 'a' }]
  });
  try {
    await assert.rejects(
      () => exportSupabaseTables({
        env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'secret' },
        fetchImpl, outputDir, pageSize: 2, write: () => {}
      }),
      /Non-unique or non-ascending id order/
    );
    assert.equal((await fs.readdir(outputDir)).includes('manifest.json'), false);
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('export resumes from a verified byte checkpoint and truncates uncheckpointed tail bytes', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-resume-'));
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'secret' };
  const first = createMockFetch({
    total: 4,
    failOnOffset: 2,
    pageRows: (start) => start === 0 ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'c' }, { id: 'd' }]
  });
  try {
    const interrupted = await exportSupabaseTables({
      env, fetchImpl: first.fetchImpl, outputDir, pageSize: 2, write: () => {}
    });
    assert.equal(interrupted.status, 'interrupted');
    const partial = path.join(outputDir, 'profiles.ndjson.part');
    await fs.appendFile(partial, '{"uncheckpointed":true}\n');

    const resumed = createMockFetch({
      total: 4,
      pageRows: (start) => start === 0 ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'c' }, { id: 'd' }]
    });
    const result = await exportSupabaseTables({
      env, fetchImpl: resumed.fetchImpl, outputDir, pageSize: 2, write: () => {}
    });
    assert.equal(result.status, 'complete');
    const rows = (await fs.readFile(path.join(outputDir, 'profiles.ndjson'), 'utf8')).trim().split('\n');
    assert.deepEqual(rows.map((line) => JSON.parse(line).id), ['a', 'b', 'c', 'd']);
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('export rejects HTTP endpoints, invalid page sizes, and project-local output directories', async () => {
  await assert.rejects(
    () => exportSupabaseTables({
      env: { SUPABASE_URL: 'http://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x' },
      fetchImpl: async () => { throw new Error('must not call'); }
    }),
    /must use HTTPS/
  );
  await assert.rejects(
    () => exportSupabaseTables({
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x' },
      pageSize: 2000,
      fetchImpl: async () => { throw new Error('must not call'); }
    }),
    /pageSize/
  );
  await assert.rejects(
    () => exportSupabaseTables({
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x' },
      outputDir: path.join(process.cwd(), 'unsafe-export'),
      fetchImpl: async () => { throw new Error('must not call'); }
    }),
    /outside the project folder/
  );
});
