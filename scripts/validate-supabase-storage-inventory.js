/**
 * Validate a local Supabase Storage inventory against SocialX's intended
 * Appwrite file constraints. Read-only: no network and no file transfer.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAX_FILE_BYTES = 30 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'mov']);
const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp',
  'video/mp4', 'video/webm', 'video/quicktime'
]);

function fail(message) {
  throw new Error(message);
}

export function validateInventory(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) fail('Inventory must be a JSON object.');
  if (report.mode !== 'read-only-storage-metadata-inventory') fail('Unsupported inventory mode.');
  if (!Array.isArray(report.buckets)) fail('Inventory buckets must be an array.');
  if (report.writesPerformed !== 0 || report.fileBytesDownloaded !== 0 || report.signedUrlsCollected !== 0) {
    fail('Inventory safety counters indicate a non-read-only operation.');
  }

  const bucketIds = new Set();
  const summary = {
    bucketCount: report.buckets.length,
    fileCount: 0,
    duplicateObjects: 0,
    missingSize: 0,
    missingMime: 0,
    oversizedFiles: 0,
    unsupportedExtensions: 0,
    unsupportedMimeTypes: 0,
    bucketCountMismatches: 0,
    unclassifiedObjects: null,
    transferReady: false
  };

  for (const bucket of report.buckets) {
    if (!bucket || typeof bucket !== 'object' || typeof bucket.bucketId !== 'string' || !bucket.bucketId) {
      fail('Inventory contains a bucket without a valid bucketId.');
    }
    if (bucketIds.has(bucket.bucketId)) fail('Inventory contains duplicate bucket identifiers.');
    bucketIds.add(bucket.bucketId);
    if (!Array.isArray(bucket.objects) || !Number.isInteger(bucket.fileCount) ||
        !Number.isInteger(bucket.prefixesCompleted) || bucket.prefixesCompleted < 1) {
      fail('Inventory bucket is missing objects, fileCount, or completed-prefix metadata.');
    }
    if (bucket.fileCount !== bucket.objects.length) summary.bucketCountMismatches += 1;

    const paths = new Set();
    for (const object of bucket.objects) {
      if (!object || typeof object.path !== 'string' || !object.path || object.path.startsWith('/') ||
          object.path.split('/').some((part) => !part || part === '.' || part === '..')) {
        fail('Inventory contains an invalid object path.');
      }
      if (paths.has(object.path)) {
        summary.duplicateObjects += 1;
        continue;
      }
      paths.add(object.path);
      summary.fileCount += 1;

      const metadata = object.metadata && typeof object.metadata === 'object' ? object.metadata : {};
      const size = metadata.size;
      if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) summary.missingSize += 1;
      else if (size > MAX_FILE_BYTES) summary.oversizedFiles += 1;

      const mime = typeof metadata.mimetype === 'string' ? metadata.mimetype.toLowerCase() : '';
      if (!mime) summary.missingMime += 1;
      else if (!ALLOWED_MIME.has(mime)) summary.unsupportedMimeTypes += 1;

      const filename = object.path.split('/').pop();
      const extension = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
      if (!ALLOWED_EXTENSIONS.has(extension)) summary.unsupportedExtensions += 1;
    }
  }

  const blockers = summary.duplicateObjects + summary.missingSize + summary.missingMime +
    summary.oversizedFiles + summary.unsupportedExtensions + summary.unsupportedMimeTypes +
    summary.bucketCountMismatches;
  summary.transferReady = false;
  summary.blockerCount = blockers;
  summary.note = 'Metadata validation only; this never authorizes transfer or proves ownership, classification, Appwrite identity, or Cloud configuration.';
  return summary;
}

export function validateInventoryFile(filePath) {
  const report = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return validateInventory(report);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const filePath = process.argv[2];
    if (!filePath) fail('Usage: node scripts/validate-supabase-storage-inventory.js "<inventory.json>"');
    const summary = validateInventoryFile(filePath);
    console.log(JSON.stringify(summary, null, 2));
    if (summary.blockerCount > 0) process.exitCode = 2;
  } catch (error) {
    console.error(`Storage inventory validation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
