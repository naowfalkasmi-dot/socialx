/**
 * Appwrite Function: sx_clean_expired_stories (V5 CRON Scheduled Job)
 * يتطلب ترويسة الجدولة الرسمية + إثبات تنفيذ خادمي (x-appwrite-key أو x-cron-secret) لمنع الاستدعاء العشوائي عبر HTTP
 */
import { TABLES } from '../../server-config.js';
import {
  createServerServices,
  verifyCronExecution,
  jsonResponse,
  safeDeleteOwnedStorageFile,
  Query
} from '../../sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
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

    while (true) {
      const expired = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.STORIES,
        queries: [Query.lessThanEqual('expires_at', nowIso), Query.limit(100)]
      });
      const batch = expired.rows || [];
      if (batch.length === 0) break;

      for (const story of batch) {
        const deletedFile = await safeDeleteOwnedStorageFile(
          storage,
          storageBucketId,
          story.media_url,
          story.user_id
        );
        if (deletedFile) deletedFiles++;

        await tablesDB.deleteRow({
          databaseId,
          tableId: TABLES.STORIES,
          rowId: story.$id
        });
        deletedRows++;
      }

      if (batch.length < 100) break;
    }

    return jsonResponse(res, 200, { ok: true, deletedRows, deletedFiles, checkedAt: nowIso });
  } catch (err) {
    if (logError) logError(err.message);
    return jsonResponse(res, err.statusCode || 500, { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
