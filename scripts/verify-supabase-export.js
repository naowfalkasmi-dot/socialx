import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TABLES } from '../appwrite/config.js';

const EXPECTED_TABLES = Object.values(TABLES);

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(await fs.readFile(filePath));
  return hash.digest('hex');
}

export async function verifyExport(outputDir) {
  const root = path.resolve(outputDir);
  const manifestPath = path.join(root, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (manifest.mode !== 'read-only-table-export' || manifest.writesPerformed !== 0) {
    throw new Error('Manifest mode or write-safety marker is invalid.');
  }

  const results = [];
  for (const table of EXPECTED_TABLES) {
    const entry = manifest.tables.find((item) => item.table === table);
    if (!entry || entry.status !== 'complete') throw new Error(`Missing completed manifest entry: ${table}`);
    const filePath = path.join(root, `${table}.ndjson`);
    const actualHash = await sha256File(filePath);
    if (actualHash !== entry.sha256) throw new Error(`SHA-256 mismatch: ${table}`);
    const content = await fs.readFile(filePath, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      try { JSON.parse(lines[index]); }
      catch { throw new Error(`Invalid NDJSON at ${table}, line ${index + 1}`); }
    }
    if (lines.length !== entry.exportedRows) throw new Error(`Row count mismatch: ${table}`);
    if (entry.expectedRows !== null && entry.expectedRows !== undefined && lines.length !== entry.expectedRows) {
      throw new Error(`Source count mismatch: ${table}`);
    }
    results.push({ table, rows: lines.length, sha256: actualHash, status: 'verified' });
  }
  return { status: 'verified', tables: results, verifiedAt: new Date().toISOString() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/verify-supabase-export.js <export-directory>');
    process.exitCode = 2;
  } else {
    verifyExport(target)
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch((error) => {
        console.error(`Export verification failed: ${error.message}`);
        process.exitCode = 1;
      });
  }
}
