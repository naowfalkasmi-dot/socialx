import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyExport } from '../scripts/verify-supabase-export.js';

test('offline export verifier validates row counts and hashes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-verify-'));
  try {
    const tables = ['profiles','posts','post_likes','post_comments','follows','match_profiles','match_likes','match_passes','match_blocks','match_reports','messages','stories','user_settings','notifications','saved_posts','hidden_items'];
    const entries = [];
    for (const table of tables) {
      const body = JSON.stringify({ id: table }) + '\n';
      await fs.writeFile(path.join(dir, table + '.ndjson'), body);
      entries.push({
        table, status: 'complete', exportedRows: 1, expectedRows: 1,
        sha256: crypto.createHash('sha256').update(body).digest('hex')
      });
    }
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
      mode: 'read-only-table-export', writesPerformed: 0, tables: entries
    }));
    const result = await verifyExport(dir);
    assert.equal(result.status, 'verified');
    assert.equal(result.tables.length, 16);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('offline export verifier rejects tampered files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-verify-bad-'));
  try {
    const tables = ['profiles','posts','post_likes','post_comments','follows','match_profiles','match_likes','match_passes','match_blocks','match_reports','messages','stories','user_settings','notifications','saved_posts','hidden_items'];
    const entries = [];
    for (const table of tables) {
      const body = JSON.stringify({ id: table }) + '\n';
      await fs.writeFile(path.join(dir, table + '.ndjson'), body);
      entries.push({ table, status: 'complete', exportedRows: 1, expectedRows: 1, sha256: crypto.createHash('sha256').update(body).digest('hex') });
    }
    await fs.writeFile(path.join(dir, 'profiles.ndjson'), '{"tampered":true}\n');
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ mode: 'read-only-table-export', writesPerformed: 0, tables: entries }));
    await assert.rejects(() => verifyExport(dir), /SHA-256 mismatch: profiles/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
