/**
 * SocialX read-only data exporter for Supabase -> Appwrite migration.
 * Explicit --export required. Never writes to either cloud service.
 * Exports table rows to private local NDJSON files with resumable checkpoints.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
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

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp`;
  return fs.writeFile(temporary, content, { encoding: 'utf8', mode: 0o600 })
    .then(() => fs.rename(temporary, filePath));
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const content = await fs.readFile(filePath);
  hash.update(content);
  return hash.digest('hex');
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
  await fs.mkdir(resolvedOutput, { recursive: true, mode: 0o700 });
  await fs.chmod(resolvedOutput, 0o700);

  const checkpointPath = path.join(resolvedOutput, 'checkpoint.json');
  let checkpoint = { version: 1, source: new URL(baseUrl).host, tables: {} };
  try {
    checkpoint = JSON.parse(await fs.readFile(checkpointPath, 'utf8'));
    if (checkpoint.version !== 1 || checkpoint.source !== new URL(baseUrl).host) {
      throw new Error('Checkpoint source/version mismatch. Use a new export directory.');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const manifest = {
    version: 1,
    mode: 'read-only-table-export',
    source: new URL(baseUrl).host,
    generatedAt: new Date().toISOString(),
    pageSize,
    tables: [],
    warnings: [
      'Pause application writes during export to avoid offset-pagination drift.',
      'Auth users, passwords, and Storage objects are not included in this export.',
      'Treat all output as sensitive personal data; keep it outside Git and encrypted at rest.'
    ],
    writesPerformed: 0
  };

  const headers = {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    Prefer: 'count=exact',
    'Content-Type': 'application/json'
  };

  for (const table of TABLE_IDS) {
    const finalPath = path.join(resolvedOutput, `${table}.ndjson`);
    const partialPath = `${finalPath}.part`;
    let state = checkpoint.tables[table] || { offset: 0, expectedTotal: null, complete: false };

    if (state.complete && await fs.access(finalPath).then(() => true).catch(() => false)) {
      manifest.tables.push({
        table, status: 'already_complete', exportedRows: state.offset,
        sha256: await sha256File(finalPath),\n      sourceColumns: sourceSchema[table].columns
      });
      continue;
    }

    if (state.offset === 0) {
      await fs.writeFile(partialPath, '', { mode: 0o600 });
      await fs.chmod(partialPath, 0o600);
    } else if (!await fs.access(partialPath).then(() => true).catch(() => false)) {
      throw new Error(`Missing partial export for ${table}; refusing unsafe resume.`);
    }

    let tableFailed = false;
    while (true) {
      const start = state.offset;
      const end = start + pageSize - 1;
      const url = new URL(`/rest/v1/${encodeURIComponent(table)}?select=*&order=id.asc`, baseUrl);
      let response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers: { ...headers, Range: `${start}-${end}` }
        });
      } catch {
        tableFailed = true;
        break;
      }

      if (!response.ok) {
        // Never include response bodies: they can contain user data or infrastructure details.
        throw new Error(`Export failed for table ${table} (HTTP ${response.status}); partial data retained for review.`);
      }

      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error(`Unexpected response shape for table ${table}.`);
      if (state.expectedTotal === null) {
        state.expectedTotal = parseTotal(response.headers.get('content-range'));
      }
      if (rows.length) {
        const block = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
        await fs.appendFile(partialPath, block, { encoding: 'utf8', mode: 0o600 });
        state.offset += rows.length;
        await fs.chmod(partialPath, 0o600);
      }

      checkpoint.tables[table] = state;
      await atomicWrite(checkpointPath, JSON.stringify(checkpoint, null, 2));

      if (rows.length === 0 || rows.length < pageSize ||
          (state.expectedTotal !== null && state.offset >= state.expectedTotal)) break;
    }

    if (tableFailed) {
      manifest.tables.push({ table, status: 'interrupted', exportedRows: state.offset });
      await atomicWrite(path.join(resolvedOutput, 'last-run.json'), JSON.stringify(manifest, null, 2));
      write(JSON.stringify({ table, status: 'interrupted', exportedRows: state.offset, resumeAvailable: true }));
      return { ...manifest, status: 'interrupted' };
    }

    if (state.expectedTotal !== null && state.offset !== state.expectedTotal) {
      throw new Error(`Count mismatch for ${table}: expected ${state.expectedTotal}, exported ${state.offset}. Partial file retained.`);
    }

    await fs.rename(partialPath, finalPath);
    await fs.chmod(finalPath, 0o600);
    state.complete = true;
    checkpoint.tables[table] = state;
    await atomicWrite(checkpointPath, JSON.stringify(checkpoint, null, 2));

    manifest.tables.push({
      table,
      status: 'complete',
      exportedRows: state.offset,
      expectedRows: state.expectedTotal,
      sha256: await sha256File(finalPath)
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
