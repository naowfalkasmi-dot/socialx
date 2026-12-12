/**
 * Appwrite Function: sx_manage_story (V5)
 * إدارة القصص المؤقتة (24 ساعة) مع التحقق من روابط HTTPS وحساب expires_at على الخادم واستبعاد المحظورين
 */
import { TABLES } from './shared/server-config.js';
import { generateRowPermissions } from './shared/permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  resolveErrorStatusCode,
  safeGetRow,
  listAllRows,
  getBlockedPeerIds,
  safeDeleteOwnedStorageFile,
  validateAndAssertOwnedStorageMedia,
  Query,
  ID
} from './shared/sdk/server.js';

const STORY_TTL_MS = 24 * 60 * 60 * 1000;

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, storage, databaseId, storageBucketId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      const rawMediaUrl = typeof body.media_url === 'string' ? body.media_url.trim() : '';
      const kind = String(body.kind || '').trim();
      const caption = typeof body.caption === 'string' ? body.caption.trim() : '';

      if (!rawMediaUrl) {
        return jsonResponse(res, 400, { ok: false, error: 'رابط الوسائط مطلوب للقصة' });
      }
      if (kind !== 'image' && kind !== 'video') {
        return jsonResponse(res, 400, { ok: false, error: 'نوع القصة يجب أن يكون image أو video فقط' });
      }
      if (caption.length > 200) {
        return jsonResponse(res, 400, { ok: false, error: 'وصف القصة يجب ألا يتجاوز 200 حرف' });
      }

      const mediaUrl = await validateAndAssertOwnedStorageMedia(storage, storageBucketId, rawMediaUrl, auth.userId);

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
      if (!storyId || storyId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف القصة غير صالح' });

      const existing = await safeGetRow(tablesDB, databaseId, TABLES.STORIES, storyId);
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'القصة غير موجودة' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف قصة مستخدم آخر' });
      }

      await safeDeleteOwnedStorageFile(storage, storageBucketId, existing.media_url, auth.userId, tablesDB, databaseId, TABLES.STORIES, existing.$id);
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.STORIES, rowId: storyId });

      return jsonResponse(res, 200, { ok: true, deletedStoryId: storyId });
    }

    if (action === 'listActive') {
      const nowIso = new Date().toISOString();
      const [activeRows, blockedIds] = await Promise.all([
        listAllRows(
          tablesDB,
          databaseId,
          TABLES.STORIES,
          [Query.greaterThan('expires_at', nowIso), Query.orderAsc('created_at')],
          100
        ),
        getBlockedPeerIds(tablesDB, databaseId, auth.userId)
      ]);
      const stories = activeRows.filter(s => !blockedIds.has(s.user_id));
      return jsonResponse(res, 200, { ok: true, stories });
    }

    return jsonResponse(res, 400, { ok: false, error: `إجراء غير مدعوم: ${action}` });
  } catch (err) {
    if (logError) logError(err.message);
    return jsonResponse(res, resolveErrorStatusCode(err), { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
