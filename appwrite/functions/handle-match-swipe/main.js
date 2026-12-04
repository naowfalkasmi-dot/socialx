/**
 * Appwrite Function: sx_handle_match_swipe
 * إدارة قرارات التعارف (إعجاب / تخطي / سحب إعجاب) مع التحقق من الأهلية 18+ والحظر واكتشاف التطابق من الخادم
 */
import { TABLES } from '../../config.js';
import { generateRowPermissions } from '../../permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  requireMatchEligibility,
  areUsersBlocked,
  Query,
  ID
} from '../../sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, databaseId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['from_user']);

    const action = String(body.action || '').trim();
    const targetUserId = String(body.to_user || '').trim();

    if (!targetUserId) {
      return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المستهدف to_user مطلوب' });
    }
    if (targetUserId === auth.userId) {
      return jsonResponse(res, 400, { ok: false, error: 'لا يمكن التفاعل مع ملفك الشخصي في التعارف' });
    }

    await requireMatchEligibility(tablesDB, databaseId, auth.userId);

    if (action === 'unlike') {
      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_LIKES,
        queries: [Query.equal('from_user', auth.userId), Query.equal('to_user', targetUserId), Query.limit(1)]
      });
      const row = (existing.rows || [])[0];
      if (!row) return jsonResponse(res, 200, { ok: true, removed: false });
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.MATCH_LIKES, rowId: row.$id });
      return jsonResponse(res, 200, { ok: true, removed: true });
    }

    if (await areUsersBlocked(tablesDB, databaseId, auth.userId, targetUserId)) {
      return jsonResponse(res, 403, { ok: false, error: 'لا يمكن التفاعل مع مستخدم محظور' });
    }

    // التحقق من أن المستهدف لديه ملف تعارف صالح 18+ وظاهر (visible)
    const targetRes = await tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_PROFILES,
      queries: [Query.equal('user_id', targetUserId), Query.limit(1)]
    });
    const targetProfile = (targetRes.rows || [])[0];
    if (!targetProfile || !targetProfile.visible || typeof targetProfile.age !== 'number' || targetProfile.age < 18) {
      return jsonResponse(res, 404, { ok: false, error: 'ملف التعارف غير متاح حالياً' });
    }

    if (action === 'pass') {
      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_PASSES,
        queries: [Query.equal('from_user', auth.userId), Query.equal('to_user', targetUserId), Query.limit(1)]
      });
      if ((existing.rows || []).length > 0) {
        return jsonResponse(res, 200, { ok: true, pass: existing.rows[0], duplicate: true });
      }

      const rowData = {
        from_user: auth.userId,
        to_user: targetUserId,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.MATCH_PASSES,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.MATCH_PASSES, rowData)
      });
      return jsonResponse(res, 201, { ok: true, pass: created });
    }

    if (action === 'like') {
      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_LIKES,
        queries: [Query.equal('from_user', auth.userId), Query.equal('to_user', targetUserId), Query.limit(1)]
      });

      let likeRow = (existing.rows || [])[0];
      if (!likeRow) {
        const rowData = {
          from_user: auth.userId,
          to_user: targetUserId,
          created_at: new Date().toISOString()
        };
        likeRow = await tablesDB.createRow({
          databaseId,
          tableId: TABLES.MATCH_LIKES,
          rowId: ID.unique(),
          data: rowData,
          permissions: generateRowPermissions(TABLES.MATCH_LIKES, rowData)
        });
      }

      // فحص التطابق المتبادل على الخادم فقط
      const reciprocal = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_LIKES,
        queries: [Query.equal('from_user', targetUserId), Query.equal('to_user', auth.userId), Query.limit(1)]
      });
      const matched = (reciprocal.rows || []).length > 0;

      if (matched) {
        const notifData = {
          user_id: targetUserId,
          actor_id: auth.userId,
          type: 'match',
          body: 'لديك تطابق جديد في SocialX Match',
          read: false,
          created_at: new Date().toISOString()
        };
        await tablesDB.createRow({
          databaseId,
          tableId: TABLES.NOTIFICATIONS,
          rowId: ID.unique(),
          data: notifData,
          permissions: generateRowPermissions(TABLES.NOTIFICATIONS, notifData)
        });
      }

      return jsonResponse(res, 201, { ok: true, like: likeRow, matched });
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
