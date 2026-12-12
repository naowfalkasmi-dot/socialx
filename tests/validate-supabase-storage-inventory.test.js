import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInventory } from '../scripts/validate-supabase-storage-inventory.js';

const base = {
  mode: 'read-only-storage-metadata-inventory',
  writesPerformed: 0,
  fileBytesDownloaded: 0,
  signedUrlsCollected: 0,
  buckets: [{
    bucketId: 'media',
    fileCount: 1,
    prefixesCompleted: 1,
    objects: [{ path: 'avatars/a.jpg', metadata: { size: 1024, mimetype: 'image/jpeg' } }]
  }]
};

test('validates supported file metadata without declaring transfer readiness', () => {
  const result = validateInventory(structuredClone(base));
  assert.equal(result.fileCount, 1);
  assert.equal(result.blockerCount, 0);
  assert.equal(result.transferReady, false);
});

test('reports oversized and unsupported objects as blockers', () => {
  const report = structuredClone(base);
  report.buckets[0].objects[0].metadata = { size: 31 * 1024 * 1024, mimetype: 'application/pdf' };
  report.buckets[0].objects[0].path = 'docs/a.pdf';
  const result = validateInventory(report);
  assert.equal(result.oversizedFiles, 1);
  assert.equal(result.unsupportedExtensions, 1);
  assert.equal(result.unsupportedMimeTypes, 1);
  assert.ok(result.blockerCount >= 3);
});

test('rejects reports with unsafe operation counters', () => {
  const report = structuredClone(base);
  report.fileBytesDownloaded = 1;
  assert.throws(() => validateInventory(report), /safety counters/);
});

test('rejects duplicate bucket IDs and invalid object paths', () => {
  const report = structuredClone(base);
  report.buckets.push(structuredClone(base.buckets[0]));
  assert.throws(() => validateInventory(report), /duplicate bucket/);
  const invalid = structuredClone(base);
  invalid.buckets[0].objects[0].path = '../secret.jpg';
  assert.throws(() => validateInventory(invalid), /invalid object path/);
});

test('counts inventory file-count mismatches and duplicate object paths', () => {
  const report = structuredClone(base);
  report.buckets[0].fileCount = 2;
  report.buckets[0].objects.push(structuredClone(report.buckets[0].objects[0]));
  const result = validateInventory(report);
  assert.equal(result.bucketCountMismatches, 1);
  assert.equal(result.duplicateObjects, 1);
});
