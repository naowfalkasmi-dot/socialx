/**
 * Appwrite Function: sx_manage_match_safety (V5)
 * إدارة الحظر وإلغاء الحظر وإعادة تعيين التخطيات مع تنظيف الإعجابات المتبادلة فور الحظر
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
  listAllRows,
  deleteMatchingRows,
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
    rejectSpoofedIdentity(body, auth.userId, ['blocker', 'from_user', 'user_id']);

    const action = String(body.action || '').trim();

    if (action === 'block') {
      const targetUserId = String(body.blocked || '').trim();
      if (!targetUserId || targetUserId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المراد حظره غير صالح' });
      if (targetUserId === auth.userId) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكنك حظر نفسك' });
      }

      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_BLOCKS,
        queries: [Query.equal('blocker', auth.userId), Query.equal('blocked', targetUserId), Query.limit(1)]
      });

      let blockRow = (existing.rows || [])[0];
      if (!blockRow) {
        const rowData = {
          blocker: auth.userId,
          blocked: targetUserId,
          created_at: new Date().toISOString()
        };
        blockRow = await tablesDB.createRow({
          databaseId,
          tableId: TABLES.MATCH_BLOCKS,
          rowId: ID.unique(),
          data: rowData,
          permissions: generateRowPermissions(TABLES.MATCH_BLOCKS, rowData, decisionFlags)
        });
      }

      // تنظيف الإعجابات في الاتجاهين لقطع أي تطابق أو مراسلة فورية (مطابق لسلوك match.js)
      const [cleanedFromMe, cleanedToMe] = await Promise.all([
        deleteMatchingRows(tablesDB, databaseId, TABLES.MATCH_LIKES, [
          Query.equal('from_user', auth.userId),
          Query.equal('to_user', targetUserId)
        ]),
        deleteMatchingRows(tablesDB, databaseId, TABLES.MATCH_LIKES, [
          Query.equal('from_user', targetUserId),
          Query.equal('to_user', auth.userId)
        ])
      ]);

      return jsonResponse(res, 201, { ok: true, block: blockRow, cleanedLikesCount: cleanedFromMe + cleanedToMe });
    }

    if (action === 'unblock') {
      const targetUserId = String(body.blocked || '').trim();
      if (!targetUserId || targetUserId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المحظور غير صالح' });

      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_BLOCKS,
        queries: [Query.equal('blocker', auth.userId), Query.equal('blocked', targetUserId), Query.limit(1)]
      });
      const row = (existing.rows || [])[0];
      if (!row) return jsonResponse(res, 200, { ok: true, removed: false });
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.MATCH_BLOCKS, rowId: row.$id });
      return jsonResponse(res, 200, { ok: true, removed: true });
    }

    if (action === 'resetPasses') {
      const clearedCount = await deleteMatchingRows(
        tablesDB,
        databaseId,
        TABLES.MATCH_PASSES,
        [Query.equal('from_user', auth.userId)]
      );
      return jsonResponse(res, 200, { ok: true, clearedCount });
    }

    if (action === 'listMyBlocks') {
      const blocks = await listAllRows(
        tablesDB,
        databaseId,
        TABLES.MATCH_BLOCKS,
        [Query.equal('blocker', auth.userId)]
      );
      return jsonResponse(res, 200, { ok: true, blocks });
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
