/**
 * Appwrite Function: sx_create_notification
 * إدارة الإشعارات: الإنشاء الموثوق وتحديث حالة القراءة (read فقط) والحذف للمالك
 */
import { TABLES } from '../../config.js';
import { generateRowPermissions } from '../../permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  Query,
  ID
} from '../../sdk/server.js';

const ALLOWED_NOTIFICATION_TYPES = new Set(['like', 'comment', 'follow', 'match']);

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, databaseId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      // منع تزوير actor_id نهائياً: يجب أن يكون المتصل هو الفاعل الحقيقي
      rejectSpoofedIdentity(body, auth.userId, ['actor_id']);
      const targetUserId = String(body.user_id || '').trim();
      const type = String(body.type || '').trim();
      const notifBody = typeof body.body === 'string' ? body.body.trim().slice(0, 300) : '';

      if (!targetUserId) return jsonResponse(res, 400, { ok: false, error: 'معرف المستلم user_id مطلوب' });
      if (targetUserId === auth.userId) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يتم إنشاء إشعار لنفس المستخدم' });
      }
      if (!ALLOWED_NOTIFICATION_TYPES.has(type)) {
        return jsonResponse(res, 400, { ok: false, error: 'نوع الإشعار غير مدعوم' });
      }

      const rowData = {
        user_id: targetUserId,
        actor_id: auth.userId,
        type,
        body: notifBody,
        read: false,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.NOTIFICATIONS, rowData)
      });

      return jsonResponse(res, 201, { ok: true, notification: created });
    }

    if (action === 'markRead') {
      const notificationId = String(body.notification_id || '').trim();
      if (!notificationId) return jsonResponse(res, 400, { ok: false, error: 'معرف الإشعار مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.NOTIFICATIONS, rowId: notificationId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'الإشعار غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بتحديث إشعار مستخدم آخر' });
      }

      // تقييد التحديث على حقل read فقط لحماية actor_id/type/body/user_id من أي عبث
      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        rowId: notificationId,
        data: { read: true }
      });
      return jsonResponse(res, 200, { ok: true, notification: updated });
    }

    if (action === 'markAllRead') {
      const unread = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        queries: [Query.equal('user_id', auth.userId), Query.equal('read', false), Query.limit(100)]
      });
      let updatedCount = 0;
      for (const n of (unread.rows || [])) {
        await tablesDB.updateRow({
          databaseId,
          tableId: TABLES.NOTIFICATIONS,
          rowId: n.$id,
          data: { read: true }
        });
        updatedCount++;
      }
      return jsonResponse(res, 200, { ok: true, updatedCount });
    }

    if (action === 'delete') {
      const notificationId = String(body.notification_id || '').trim();
      if (!notificationId) return jsonResponse(res, 400, { ok: false, error: 'معرف الإشعار مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.NOTIFICATIONS, rowId: notificationId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'الإشعار غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف إشعار مستخدم آخر' });
      }
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.NOTIFICATIONS, rowId: notificationId });
      return jsonResponse(res, 200, { ok: true, deletedId: notificationId });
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
