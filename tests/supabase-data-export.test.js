import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportSupabaseTables } from '../scripts/supabase-data-export.js';

test('export requires explicit credentials and never calls network without them', async () => {
  await assert.rejects(
    () => exportSupabaseTables({ env: {}, fetchImpl: async () => { throw new Error('must not call'); } }),
    /Missing SUPABASE_SERVICE_ROLE_KEY/
  );
});

test('export paginates, writes NDJSON and manifest, and uses only GET', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-export-'));
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    const range = options.headers.Range;
    const start = Number(range.split('-')[0]);
    const rows = start === 0 ? [{ id: 'a', user_id: 'u1' }, { id: 'b', user_id: 'u2' }] : [];
    return {
      ok: true,
      status: 200,
      headers: { get: () => '0-1/2' },
      json: async () => rows
    };
  };
  try {
    const result = await exportSupabaseTables({
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'secret' },
      fetchImpl,
      outputDir,
      pageSize: 2,
      write: () => {}
    });
    assert.equal(result.status, 'complete');
    assert.equal(result.tables.length, 16);
    const rows = await fs.readFile(path.join(outputDir, 'profiles.ndjson'), 'utf8');
    assert.equal(rows.trim().split('\n').length, 2);
    const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.writesPerformed, 0);
    assert.equal(manifest.tables[0].exportedRows, 2);
    assert.ok(calls.every((call) => call.method === 'GET'));
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('export rejects HTTP endpoints and invalid page sizes', async () => {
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
});
