/**
 * Appwrite Function: sx_manage_story (V5)
 * إدارة القصص المؤقتة (24 ساعة) مع التحقق من روابط HTTPS وحساب expires_at على الخادم واستبعاد المحظورين
 */
import { TABLES } from '../../server-config.js';
import { generateRowPermissions } from '../../permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  isValidHttpsUrl,
  getBlockedPeerIds,
  safeDeleteOwnedStorageFile,
  Query,
  ID
} from '../../sdk/server.js';

const STORY_TTL_MS = 24 * 60 * 60 * 1000;

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, storage, databaseId, storageBucketId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      const mediaUrl = typeof body.media_url === 'string' ? body.media_url.trim() : '';
      const kind = String(body.kind || '').trim();
      const caption = typeof body.caption === 'string' ? body.caption.trim() : '';

      if (!mediaUrl || mediaUrl.length > 500 || !isValidHttpsUrl(mediaUrl)) {
        return jsonResponse(res, 400, { ok: false, error: 'رابط الوسائط مطلوب ويجب أن يبدأ بـ https:// وألا يتجاوز 500 حرف' });
      }
      if (kind !== 'image' && kind !== 'video') {
        return jsonResponse(res, 400, { ok: false, error: 'نوع القصة يجب أن يكون image أو video فقط' });
      }
      if (caption.length > 200) {
        return jsonResponse(res, 400, { ok: false, error: 'وصف القصة يجب ألا يتجاوز 200 حرف' });
      }

      const now = Date.now();
      const rowData = {
        user_id: auth.userId,
        media_url: mediaUrl,
        kind,
        caption,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + STORY_TTL_MS).toISOString()
      };

      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.STORIES,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.STORIES, rowData, decisionFlags)
      });

      return jsonResponse(res, 201, { ok: true, story: created });
    }

    if (action === 'delete') {
      const storyId = String(body.story_id || '').trim();
      if (!storyId) return jsonResponse(res, 400, { ok: false, error: 'معرف القصة مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.STORIES, rowId: storyId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'القصة غير موجودة' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف قصة مستخدم آخر' });
      }

      await safeDeleteOwnedStorageFile(storage, storageBucketId, existing.media_url, auth.userId);
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.STORIES, rowId: storyId });

      return jsonResponse(res, 200, { ok: true, deletedStoryId: storyId });
    }

    if (action === 'listActive') {
      const nowIso = new Date().toISOString();
      const [list, blockedIds] = await Promise.all([
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.STORIES,
          queries: [
            Query.greaterThan('expires_at', nowIso),
            Query.orderAsc('expires_at'),
            Query.limit(100)
          ]
        }),
        getBlockedPeerIds(tablesDB, databaseId, auth.userId)
      ]);
      const stories = (list.rows || []).filter(s => !blockedIds.has(s.user_id));
      return jsonResponse(res, 200, { ok: true, stories });
    }

    return jsonResponse(res, 400, { ok: false, error: `إجراء غير مدعوم: ${action}` });
  } catch (err) {
    if (logError) logError(err.message);
    return jsonResponse(res, err.statusCode || 500, { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
