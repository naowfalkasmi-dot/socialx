/**
 * Appwrite Function: sx_clean_expired_stories (CRON Scheduled Job)
 * تنظيف القصص المنتهية بعد 24 ساعة وحذف ملفاتها من Storage تلقائياً
 */
import { TABLES } from '../../config.js';
import {
  createServerServices,
  getHeader,
  jsonResponse,
  extractStorageFileId,
  Query
} from '../../sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, storage, databaseId, storageBucketId } = deps;

    // السماح فقط عبر مشغل الجدولة الرسمي schedule أو مفتاح نظام معتمد
    const trigger = getHeader(req?.headers, 'x-appwrite-trigger');
    const isCronAuthorized = trigger === 'schedule' || deps.isTrustedCron === true;
    if (!isCronAuthorized) {
      return jsonResponse(res, 403, {
        ok: false,
        error: 'ممنوع: مهمة تنظيف القصص المنتهية مخصصة للتشغيل المجدول (CRON) فقط'
      });
    }

    const nowIso = new Date().toISOString();
    const expired = await tablesDB.listRows({
      databaseId,
      tableId: TABLES.STORIES,
      queries: [Query.lessThanEqual('expires_at', nowIso), Query.limit(100)]
    });

    let deletedRows = 0;
    let deletedFiles = 0;
    for (const story of (expired.rows || [])) {
      const fileId = extractStorageFileId(story.media_url, storageBucketId);
      if (fileId) {
        try {
          await storage.deleteFile({ bucketId: storageBucketId, fileId });
          deletedFiles++;
        } catch {
          // الملف قد يكون محذوفاً مسبقاً
        }
      }
      await tablesDB.deleteRow({
        databaseId,
        tableId: TABLES.STORIES,
        rowId: story.$id
      });
      deletedRows++;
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
