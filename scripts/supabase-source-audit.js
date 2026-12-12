/**
 * SocialX - Supabase source inventory (strict read-only).
 *
 * This command performs metadata/count requests only. It never exports row contents,
 * passwords, tokens, storage objects, or writes to Supabase/Appwrite.
 * Credentials are read only from the process environment and are never printed.
 */
import { TABLES } from '../appwrite/config.js';
import { fileURLToPath } from 'node:url';

const TABLE_IDS = Object.freeze(Object.values(TABLES));
const DEFAULT_SUPABASE_URL = 'https://ouchxygnnujvrncvsagf.supabase.co';

function safeBaseUrl(value) {
  const url = new URL(value || DEFAULT_SUPABASE_URL);
  if (url.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS.');
  return url.toString().replace(/\/$/, '');
}

function parseCount(contentRange) {
  const match = String(contentRange || '').match(/\/(\d+|\*)$/);
  return match && match[1] !== '*' ? Number(match[1]) : null;
}

export async function runSourceAudit({
  env = process.env,
  fetchImpl = globalThis.fetch,
  write = (value) => console.log(value)
} = {}) {
  const baseUrl = safeBaseUrl(env.SUPABASE_URL || DEFAULT_SUPABASE_URL);
  const apiKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!apiKey) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY. Set it locally; never commit it.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');

  const headers = {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    Prefer: 'count=exact',
    Range: '0-0'
  };

  const report = {
    mode: 'read-only-inventory',
    source: new URL(baseUrl).host,
    generatedAt: new Date().toISOString(),
    tables: [],
    authUsers: { status: 'not_checked', exactCount: null },
    storageBuckets: { status: 'not_checked' },
    sourceSchema: { status: 'not_checked', tables: [] },
    writesPerformed: 0,
    rowContentsExported: 0
  };

  for (const table of TABLE_IDS) {
    const url = new URL(`/rest/v1/${encodeURIComponent(table)}?select=*`, baseUrl);
    try {
      const response = await fetchImpl(url, { method: 'HEAD', headers });
      report.tables.push({
        table,
        status: response.ok ? 'ok' : 'error',
        httpStatus: response.status,
        count: response.ok ? parseCount(response.headers.get('content-range')) : null
      });
    } catch {
      report.tables.push({ table, status: 'network_error', count: null });
    }
  }

  try {
    const response = await fetchImpl(new URL('/auth/v1/admin/users?page=1&per_page=1', baseUrl), {
      method: 'GET',
      headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }
    });
    if (response.ok) {
      const payload = await response.json();
      report.authUsers = {
        status: 'endpoint_ok',
        exactCount: null,
        usersReturnedInSample: Array.isArray(payload.users) ? payload.users.length : null,
        note: 'Admin list sample is not an exact total.'
      };
    } else {
      report.authUsers = { status: 'error', httpStatus: response.status, exactCount: null };
    }
  } catch {
    report.authUsers = { status: 'network_error', exactCount: null };
  }

  // PostgREST OpenAPI document: schema metadata only, never row contents.
  try {
    const response = await fetchImpl(new URL('/rest/v1/', baseUrl), {
      method: 'GET',
      headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}`, Accept: 'application/openapi+json' }
    });
    if (response.ok) {
      const payload = await response.json();
      const definitions = payload.definitions || payload.components?.schemas || {};
      report.sourceSchema = {
        status: 'ok',
        tables: TABLE_IDS.map((table) => {
          const definition = definitions[table];
          const properties = definition?.properties || {};
          return {
            table,
            present: Boolean(definition),
            columns: Object.entries(properties).map(([name, spec]) => ({
              name,
              type: spec?.type || spec?.format || 'unknown'
            }))
          };
        })
      };
    } else {
      report.sourceSchema = { status: 'error', httpStatus: response.status, tables: [] };
    }
  } catch {
    report.sourceSchema = { status: 'network_error', tables: [] };
  }

  try {
    const response = await fetchImpl(new URL('/storage/v1/bucket', baseUrl), {
      method: 'GET',
      headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }
    });
    if (response.ok) {
      const payload = await response.json();
      const buckets = Array.isArray(payload) ? payload : (payload.buckets || []);
      report.storageBuckets = {
        status: 'ok',
        names: buckets.map((bucket) => String(bucket.name || bucket.id || '')).filter(Boolean)
      };
    } else {
      report.storageBuckets = { status: 'error', httpStatus: response.status };
    }
  } catch {
    report.storageBuckets = { status: 'network_error' };
  }

  write(JSON.stringify(report, null, 2));
  return report;
}

const isDirectRun = process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectRun) {
  runSourceAudit().catch((error) => {
    // Deliberately omit request URLs, headers, response bodies and credential values.
    console.error(`Source audit stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
