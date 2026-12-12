/**
 * SocialX read-only Supabase table exporter.
 * Exports only after schema + exact-count preflight; never writes to either cloud.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TABLES } from '../appwrite/config.js';

const TABLE_IDS = Object.freeze(Object.values(TABLES));
const DEFAULT_SUPABASE_URL = 'https://ouchxygnnujvrncvsagf.supabase.co';
const PAGE_SIZE = 500;

function safeBaseUrl(value) {
  const url = new URL(value || DEFAULT_SUPABASE_URL);
  if (url.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS.');
  return url.toString().replace(/\/$/, '');
}

function parseTotal(contentRange) {
  const match = String(contentRange || '').match(/\/(\d+|\*)$/);
  return match && match[1] !== '*' ? Number(match[1]) : null;
}

async function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp`;
  await fs.writeFile(temporary, content, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, filePath);
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(await fs.readFile(filePath));
  return hash.digest('hex');
}

function compareIds(left, right) {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  const a = String(left);
  const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

async function exists(filePath) {
  return fs.access(filePath).then(() => true).catch(() => false);
}

export async function exportSupabaseTables({
  env = process.env,
  fetchImpl = globalThis.fetch,
  outputDir = path.resolve(env.SX_EXPORT_DIR || path.resolve(process.cwd(), '..', 'socialx-migration-export')),
  pageSize = PAGE_SIZE,
  write = (value) => console.log(value)
} = {}) {
  const baseUrl = safeBaseUrl(env.SUPABASE_URL || DEFAULT_SUPABASE_URL);
  const apiKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!apiKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY. Set it locally; never commit it.');
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) {
    throw new Error('pageSize must be an integer from 1 to 1000.');
  }

  const resolvedOutput = path.resolve(outputDir);
  const relativeOutput = path.relative(process.cwd(), resolvedOutput);
  if (!relativeOutput || (!relativeOutput.startsWith('..') && !path.isAbsolute(relativeOutput))) {
    throw new Error('Export directory must be outside the project folder to prevent accidental Git commits.');
  }

  // Preflight all tables before creating output files or exporting any row.
  const schemaResponse = await fetchImpl(new URL('/rest/v1/', baseUrl), {
    method: 'GET',
    headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}`, Accept: 'application/openapi+json' }
  });
  if (!schemaResponse.ok) throw new Error(`Could not inspect source schema (HTTP ${schemaResponse.status}).`);
  const schemaPayload = await schemaResponse.json();
  const definitions = schemaPayload.definitions || schemaPayload.components?.schemas || {};
  const sourceSchema = {};

  for (const table of TABLE_IDS) {
    const properties = definitions[table]?.properties;
    if (!properties || !Object.hasOwn(properties, 'id')) {
      throw new Error(`Safe export stopped before writing data: table ${table} has no visible id column for stable ordering.`);
    }
    const countResponse = await fetchImpl(
      new URL(`/rest/v1/${encodeURIComponent(table)}?select=id`, baseUrl),
      {
        method: 'HEAD',
        headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}`, Prefer: 'count=exact', Range: '0-0' }
      }
    );
    if (!countResponse.ok) throw new Error(`Could not verify source count for ${table} (HTTP ${countResponse.status}).`);
    const expectedTotal = parseTotal(countResponse.headers.get('content-range'));
    if (expectedTotal === null) throw new Error(`Exact source count unavailable for ${table}; refusing an unverified export.`);
    sourceSchema[table] = { columns: Object.keys(properties), expectedTotal };
  }

  await fs.mkdir(resolvedOutput, { recursive: true, mode: 0o700 });
  await fs.chmod(resolvedOutput, 0o700);

  const checkpointPath = path.join(resolvedOutput, 'checkpoint.json');
  let checkpoint = { version: 2, source: new URL(baseUrl).host, tables: {} };
  try {
    checkpoint = JSON.parse(await fs.readFile(checkpointPath, 'utf8'));
    if (checkpoint.version !== 2 || checkpoint.source !== new URL(baseUrl).host) {
      throw new Error('Checkpoint source/version mismatch. Use a new export directory.');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const manifest = {
    version: 2,
    mode: 'read-only-table-export',
    source: new URL(baseUrl).host,
    generatedAt: new Date().toISOString(),
    pageSize,
    tables: [],
    warnings: [
      'Pause application writes during export to avoid offset-pagination drift.',
      'Auth users, password hashes, and Storage objects are not included.',
      'Treat all output as sensitive personal data; keep it outside Git and encrypted at rest.'
    ],
    writesPerformed: 0
  };

  for (const table of TABLE_IDS) {
    const finalPath = path.join(resolvedOutput, `${table}.ndjson`);
    const partialPath = `${finalPath}.part`;
    const state = checkpoint.tables[table] || {
      offset: 0, byteOffset: 0, expectedTotal: null, lastId: null, complete: false
    };
    const expectedTotal = sourceSchema[table].expectedTotal;

    if (state.expectedTotal !== null && state.expectedTotal !== expectedTotal) {
      throw new Error(`Source row count changed for ${table} since checkpoint; use a fresh export directory.`);
    }
    state.expectedTotal = expectedTotal;

    if (state.complete && await exists(finalPath)) {
      manifest.tables.push({
        table, status: 'complete', exportedRows: state.offset,
        expectedRows: expectedTotal,
        sha256: await sha256File(finalPath),
        sourceColumns: sourceSchema[table].columns
      });
      continue;
    }

    if (state.offset === 0) {
      state.byteOffset = 0;
      await fs.writeFile(partialPath, '', { mode: 0o600 });
      await fs.chmod(partialPath, 0o600);
    } else {
      if (!await exists(partialPath)) {
        throw new Error(`Missing partial export for ${table}; refusing unsafe resume.`);
      }
      if (!Number.isSafeInteger(state.byteOffset) || state.byteOffset < 0) {
        throw new Error(`Checkpoint for ${table} lacks a safe byte offset; use a fresh export directory.`);
      }
      const partialStat = await fs.stat(partialPath);
      if (partialStat.size < state.byteOffset) {
        throw new Error(`Partial export for ${table} is shorter than its checkpoint; refusing unsafe resume.`);
      }
      // Remove bytes appended immediately before an interrupted checkpoint write.
      await fs.truncate(partialPath, state.byteOffset);
    }

    let interrupted = false;
    while (state.offset < expectedTotal) {
      const start = state.offset;
      const end = start + pageSize - 1;
      const url = new URL(
        `/rest/v1/${encodeURIComponent(table)}?select=*&order=id.asc`,
        baseUrl
      );
      let response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${apiKey}`,
            Prefer: 'count=exact',
            'Content-Type': 'application/json',
            Range: `${start}-${end}`
          }
        });
      } catch {
        interrupted = true;
        break;
      }

      if (!response.ok) {
        throw new Error(`Export failed for table ${table} (HTTP ${response.status}); partial data retained.`);
      }
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error(`Unexpected response shape for table ${table}.`);
      if (rows.length === 0) break;

      let lastId = state.lastId ?? null;
      for (const row of rows) {
        if (!Object.hasOwn(row, 'id') || row.id === null || row.id === undefined) {
          throw new Error(`Missing stable id in exported row from ${table}; partial file retained.`);
        }
        if (lastId !== null && compareIds(row.id, lastId) <= 0) {
          throw new Error(`Non-unique or non-ascending id order in ${table}; refusing to finalize an unsafe export.`);
        }
        lastId = row.id;
      }
      const block = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
      await fs.appendFile(partialPath, block, { encoding: 'utf8', mode: 0o600 });
      state.offset += rows.length;
      state.byteOffset += Buffer.byteLength(block, 'utf8');
      state.lastId = lastId;
      if (state.offset > expectedTotal) {
        throw new Error(`Export exceeded exact source count for ${table}; partial file retained.`);
      }
      await fs.chmod(partialPath, 0o600);
      checkpoint.tables[table] = state;
      await atomicWrite(checkpointPath, JSON.stringify(checkpoint, null, 2));
    }

    if (interrupted) {
      manifest.tables.push({ table, status: 'interrupted', exportedRows: state.offset });
      await atomicWrite(path.join(resolvedOutput, 'last-run.json'), JSON.stringify(manifest, null, 2));
      write(JSON.stringify({ table, status: 'interrupted', exportedRows: state.offset, resumeAvailable: true }));
      return { ...manifest, status: 'interrupted' };
    }

    if (state.offset !== expectedTotal) {
      throw new Error(`Count mismatch for ${table}: expected ${expectedTotal}, exported ${state.offset}. Partial file retained.`);
    }

    await fs.rename(partialPath, finalPath);
    await fs.chmod(finalPath, 0o600);
    state.complete = true;
    checkpoint.tables[table] = state;
    await atomicWrite(checkpointPath, JSON.stringify(checkpoint, null, 2));

    manifest.tables.push({
      table, status: 'complete', exportedRows: state.offset,
      expectedRows: expectedTotal,
      sha256: await sha256File(finalPath),
      sourceColumns: sourceSchema[table].columns
    });
    write(JSON.stringify({ table, status: 'complete', exportedRows: state.offset }));
  }

  manifest.completedAt = new Date().toISOString();
  await atomicWrite(path.join(resolvedOutput, 'manifest.json'), JSON.stringify(manifest, null, 2));
  write(JSON.stringify({ status: 'complete', outputDir: resolvedOutput, tables: manifest.tables.length }));
  return { ...manifest, outputDir: resolvedOutput, status: 'complete' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  if (!process.argv.includes('--export')) {
    console.log('Read-only export is disabled by default. Review docs/SUPABASE_DATA_EXPORT.md, then run with --export.');
  } else {
    exportSupabaseTables().catch((error) => {
      console.error(`Export stopped: ${error.message}`);
      process.exitCode = 1;
    });
  }
}
