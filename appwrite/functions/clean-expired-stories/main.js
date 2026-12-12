/**
 * Appwrite Function: sx_clean_expired_stories (V5 CRON Scheduled Job)
 * يتطلب ترويسة الجدولة الرسمية + إثبات تنفيذ خادمي (x-appwrite-key أو x-cron-secret) لمنع الاستدعاء العشوائي عبر HTTP
 */
import { TABLES } from './shared/server-config.js';
import {
  createServerServices,
  verifyCronExecution,
  jsonResponse,
  resolveErrorStatusCode,
  safeDeleteOwnedStorageFile,
  Query
} from './shared/sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, storage, databaseId, storageBucketId } = deps;

    if (!verifyCronExecution(req, deps)) {
      return jsonResponse(res, 403, {
        ok: false,
        error: 'ممنوع: مهمة تنظيف القصص المنتهية تتطلب تشغيلاً مجدولاً موثقاً من الخادم'
      });
    }

    const nowIso = new Date().toISOString();
    let deletedRows = 0;
    let deletedFiles = 0;
    const attemptedIds = new Set();

    for (let batchIdx = 0; batchIdx < 100; batchIdx++) {
      const expired = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.STORIES,
        queries: [Query.lessThanEqual('expires_at', nowIso), Query.limit(100)]
      });
      const batch = expired.rows || [];
      if (batch.length === 0) break;

      let progressed = 0;
      for (const story of batch) {
        if (!story?.$id || attemptedIds.has(story.$id)) continue;
        attemptedIds.add(story.$id);
        progressed++;

        const deletedFile = await safeDeleteOwnedStorageFile(
          storage,
          storageBucketId,
          story.media_url,
          story.user_id
        );
        if (deletedFile) deletedFiles++;

        try {
          await tablesDB.deleteRow({
            databaseId,
            tableId: TABLES.STORIES,
            rowId: story.$id
          });
          deletedRows++;
        } catch (err) {
          const status = resolveErrorStatusCode(err);
          const msg = String(err?.message || '').toLowerCase();
          if (status !== 404 && !msg.includes('not found') && err?.type !== 'document_not_found' && err?.type !== 'row_not_found') {
            throw err;
          }
        }
      }

      if (batch.length < 100 || progressed === 0) break;
    }

    return jsonResponse(res, 200, { ok: true, deletedRows, deletedFiles, checkedAt: nowIso });
  } catch (err) {
    if (logError) logError(err.message);
    return jsonResponse(res, resolveErrorStatusCode(err), { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
