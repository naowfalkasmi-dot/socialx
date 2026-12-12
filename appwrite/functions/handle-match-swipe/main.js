/**
 * Appwrite Function: sx_handle_match_swipe (V5)
 * إدارة قرارات التعارف (إعجاب / تخطي / سحب إعجاب) مع التحقق من الأهلية 18+ والحظر وإصدار إشعار التطابق الموثق بدون تكرار
 */
import { TABLES, MATCH_RULES } from './shared/server-config.js';
import { generateRowPermissions } from './shared/permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  resolveErrorStatusCode,
  requireMatchEligibility,
  areUsersBlocked,
  emitVerifiedNotification,
  Query,
  ID
} from './shared/sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, databaseId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['from_user']);

    const action = String(body.action || '').trim();
    const targetUserId = String(body.to_user || '').trim();

    if (!targetUserId || targetUserId.length > 36) {
      return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المستهدف to_user غير صالح' });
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

    // التحقق من أن المستهدف لديه ملف تعارف صالح (18-100) وظاهر (visible)
    const targetRes = await tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_PROFILES,
      queries: [Query.equal('user_id', targetUserId), Query.limit(1)]
    });
    const targetProfile = (targetRes.rows || [])[0];
    if (
      !targetProfile ||
      !targetProfile.visible ||
      typeof targetProfile.age !== 'number' ||
      !Number.isInteger(targetProfile.age) ||
      targetProfile.age < MATCH_RULES.minAge ||
      targetProfile.age > MATCH_RULES.maxAge
    ) {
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
        permissions: generateRowPermissions(TABLES.MATCH_PASSES, rowData, decisionFlags)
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
          permissions: generateRowPermissions(TABLES.MATCH_LIKES, rowData, decisionFlags)
        });
      }

      // فحص التطابق المتبادل على الخادم فقط وإصدار إشعار موثق مانع للتكرار عبر event_key
      const reciprocal = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_LIKES,
        queries: [Query.equal('from_user', targetUserId), Query.equal('to_user', auth.userId), Query.limit(1)]
      });
      const matched = (reciprocal.rows || []).length > 0;

      if (matched) {
        const pair = [auth.userId, targetUserId].sort().join(':');
        await emitVerifiedNotification(tablesDB, databaseId, {
          recipientId: targetUserId,
          actorId: auth.userId,
          type: 'match',
          bodyText: 'لديك تطابق جديد في SocialX Match',
          eventKey: `match:${pair}:${targetUserId}`
        }, decisionFlags);
      }

      return jsonResponse(res, 201, { ok: true, like: likeRow, matched });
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
