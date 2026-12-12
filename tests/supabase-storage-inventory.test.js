import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runStorageInventory } from '../scripts/supabase-storage-inventory.js';

test('Storage inventory lists nested object metadata without fetching file bytes or emitting paths', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-storage-test-'));
  const repoDir = path.join(tempRoot, 'repo');
  const outputDir = path.join(tempRoot, 'private-output');
  fs.mkdirSync(repoDir);
  const originalCwd = process.cwd();
  process.chdir(repoDir);
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', body: options.body });
    if (String(url).endsWith('/storage/v1/bucket')) {
      return { ok: true, json: async () => [{ id: 'media', name: 'media', public: false }] };
    }
    const body = JSON.parse(options.body);
    if (body.prefix === '') {
      return { ok: true, json: async () => [{ name: 'avatars', id: null, metadata: null }] };
    }
    return {
      ok: true,
      json: async () => [{
        name: 'a.jpg',
        id: 'object-1',
        owner: 'auth-user',
        owner_id: 'auth-user',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
        metadata: { mimetype: 'image/jpeg', size: 1234, eTag: 'etag', unexpected: 'must-not-leak' },
        signedURL: '/secret-signed-url'
      }]
    };
  };
  const emitted = [];
  try {
    const result = await runStorageInventory({
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-secret' },
      fetchImpl,
      outputDir,
      write: (value) => emitted.push(value)
    });
    assert.equal(result.summary.fileCount, 1);
    assert.equal(result.report.buckets[0].objects[0].path, 'avatars/a.jpg');
    assert.equal(result.report.buckets[0].objects[0].metadata.unexpected, undefined);
    assert.equal(JSON.stringify(emitted).includes('avatars/a.jpg'), false);
    assert.equal(JSON.stringify(result.report).includes('secret-signed-url'), false);
    assert.equal(calls.some((call) => call.url.includes('/object/') && call.method !== 'POST'), false);
    assert.equal(calls.some((call) => call.url.includes('/sign/')), false);
    assert.equal(result.report.fileBytesDownloaded, 0);
    assert.equal(result.report.writesPerformed, 0);
    const stat = fs.statSync(result.summary.reportPath);
    if (process.platform !== 'win32') assert.equal(stat.mode & 0o777, 0o600);
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Storage inventory refuses to write inside the repository', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-storage-path-test-'));
  const originalCwd = process.cwd();
  process.chdir(tempRoot);
  try {
    await assert.rejects(
      runStorageInventory({
        env: { SUPABASE_SERVICE_ROLE_KEY: 'test-secret' },
        fetchImpl: async () => ({ ok: true, json: async () => [] }),
        outputDir: path.join(tempRoot, 'reports'),
        write: () => {}
      }),
      /outside the repository/
    );
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Storage inventory requires a service key and rejects non-HTTPS source URLs', async () => {
  await assert.rejects(runStorageInventory({ env: {}, outputDir: '/tmp/out' }), /Missing SUPABASE_SERVICE_ROLE_KEY/);
  await assert.rejects(
    runStorageInventory({ env: { SUPABASE_URL: 'http://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x' }, outputDir: '/tmp/out' }),
    /must use HTTPS/
  );
});
