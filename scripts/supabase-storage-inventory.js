/**
 * SocialX - Supabase Storage metadata inventory (local-only, no file transfer).
 *
 * Uses the documented Storage bucket list and object-list endpoints only.
 * Object listing uses POST because that is the Supabase Storage API contract;
 * it is semantically read-only. No object bytes or signed/download URLs are fetched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_SUPABASE_URL = 'https://ouchxygnnujvrncvsagf.supabase.co';
const PAGE_SIZE = 100;
const MAX_PAGES_PER_PREFIX = 10000;

function safeBaseUrl(value) {
  const url = new URL(value || DEFAULT_SUPABASE_URL);
  if (url.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS.');
  return url.toString().replace(/\/$/, '');
}

function safeSegment(value) {
  return typeof value === 'string' && value.length > 0 &&
    value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\');
}

function safeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const result = {};
  const allowed = ['mimetype', 'size', 'cacheControl', 'eTag', 'lastModified'];
  for (const key of allowed) {
    const value = metadata[key];
    if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) {
      result[key] = value;
    }
  }
  return result;
}

function insideDirectory(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

async function requestJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, options);
  if (!response.ok) throw new Error(`Supabase Storage request failed (HTTP ${response.status}).`);
  return response.json();
}

export async function runStorageInventory({
  env = process.env,
  fetchImpl = globalThis.fetch,
  outputDir = path.resolve(process.cwd(), '..', 'socialx-storage-inventory'),
  write = (value) => console.log(value)
} = {}) {
  const baseUrl = safeBaseUrl(env.SUPABASE_URL || DEFAULT_SUPABASE_URL);
  const apiKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!apiKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY. Set it locally; never commit it.');
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');

  const repoRoot = path.resolve(process.cwd());
  const targetDir = path.resolve(outputDir);
  if (insideDirectory(repoRoot, targetDir)) {
    throw new Error('Storage inventory output must be outside the repository.');
  }

  const headers = {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json'
  };
  const bucketsPayload = await requestJson(
    fetchImpl,
    new URL('/storage/v1/bucket', baseUrl),
    { method: 'GET', headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` } }
  );
  const buckets = Array.isArray(bucketsPayload) ? bucketsPayload : bucketsPayload.buckets;
  if (!Array.isArray(buckets)) throw new Error('Supabase bucket response has an unsupported shape.');

  const report = {
    mode: 'read-only-storage-metadata-inventory',
    source: new URL(baseUrl).host,
    generatedAt: new Date().toISOString(),
    pageSize: PAGE_SIZE,
    buckets: [],
    writesPerformed: 0,
    fileBytesDownloaded: 0,
    signedUrlsCollected: 0
  };

  for (const bucket of buckets) {
    const bucketId = String(bucket.id || bucket.name || '');
    if (!safeSegment(bucketId)) throw new Error('Supabase returned an invalid bucket identifier.');
    const entry = {
      bucketId,
      name: String(bucket.name || bucketId),
      public: typeof bucket.public === 'boolean' ? bucket.public : null,
      fileCount: 0,
      prefixesCompleted: 0,
      objects: []
    };
    const pending = [''];
    const visited = new Set();

    while (pending.length) {
      const prefix = pending.shift();
      if (visited.has(prefix)) throw new Error('Repeated Storage prefix detected; inventory stopped.');
      visited.add(prefix);
      let offset = 0;
      let pageCount = 0;

      while (true) {
        pageCount += 1;
        if (pageCount > MAX_PAGES_PER_PREFIX) throw new Error('Storage pagination safety limit reached.');
        const url = new URL(`/storage/v1/object/list/${encodeURIComponent(bucketId)}`, baseUrl);
        const page = await requestJson(fetchImpl, url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            prefix,
            limit: PAGE_SIZE,
            offset,
            sortBy: { column: 'name', order: 'asc' }
          })
        });
        if (!Array.isArray(page)) throw new Error('Supabase object-list response has an unsupported shape.');

        for (const item of page) {
          if (!item || !safeSegment(item.name)) throw new Error('Storage returned an invalid object name.');
          const objectPath = prefix ? `${prefix}/${item.name}` : item.name;
          const isFolder = item.id == null && (item.metadata == null || item.metadata === '');
          if (isFolder) {
            pending.push(objectPath);
            continue;
          }
          const meta = safeMetadata(item.metadata);
          entry.objects.push({
            path: objectPath,
            objectId: typeof item.id === 'string' ? item.id : null,
            owner: typeof item.owner === 'string' ? item.owner : null,
            ownerId: typeof item.owner_id === 'string' ? item.owner_id : null,
            createdAt: typeof item.created_at === 'string' ? item.created_at : null,
            updatedAt: typeof item.updated_at === 'string' ? item.updated_at : null,
            lastAccessedAt: typeof item.last_accessed_at === 'string' ? item.last_accessed_at : null,
            metadata: meta
          });
          entry.fileCount += 1;
        }

        if (page.length < PAGE_SIZE) break;
        offset += page.length;
      }
      entry.prefixesCompleted += 1;
    }

    entry.objects.sort((a, b) => a.path.localeCompare(b.path));
    report.buckets.push(entry);
  }

  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(targetDir, 0o700); } catch {}
  const filePath = path.join(targetDir, `storage-inventory-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(filePath, JSON.stringify(report, null, 2), { mode: 0o600, flag: 'wx' });
  try { fs.chmodSync(filePath, 0o600); } catch {}

  const summary = {
    status: 'complete',
    bucketCount: report.buckets.length,
    fileCount: report.buckets.reduce((sum, bucket) => sum + bucket.fileCount, 0),
    reportPath: filePath,
    note: 'Report contains object paths and owner metadata. Keep it local and private; do not commit or share it unredacted.'
  };
  write(JSON.stringify(summary, null, 2));
  return { report, summary };
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  runStorageInventory().catch((error) => {
    console.error(`Storage inventory stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
