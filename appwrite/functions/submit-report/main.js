/**
 * Appwrite Function: sx_submit_report
 * إرسال بلاغات الأمان والسلامة مع عزل السجلات تماماً عن المستخدمين والخصوم
 */
import { DECISION_FLAGS, TABLES } from '../../config.js';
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

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, databaseId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['reporter']);

    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      const reportedUserId = String(body.reported || '').trim();
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

      if (!reportedUserId) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المبلّغ عنه مطلوب' });
      }
      if (reportedUserId === auth.userId) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكنك التبليغ عن نفسك' });
      }
      if (reason.length < 5 || reason.length > 500) {
        return jsonResponse(res, 400, { ok: false, error: 'سبب البلاغ يجب أن يكون بين 5 و500 حرف' });
      }

      const rowData = {
        reporter: auth.userId,
        reported: reportedUserId,
        reason,
        created_at: new Date().toISOString()
      };

      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.MATCH_REPORTS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.MATCH_REPORTS, rowData, deps.decisionFlags || DECISION_FLAGS)
      });

      return jsonResponse(res, 201, { ok: true, reportId: created.$id, created_at: created.created_at });
    }

    if (action === 'listForModeration') {
      const userLabels = Array.isArray(auth.user?.labels) ? auth.user.labels : [];
      const isModerator = userLabels.includes('admin') || userLabels.includes('moderator') || deps.isModerator === true;
      if (!isModerator) {
        return jsonResponse(res, 403, { ok: false, error: 'ممنوع: مراجعة التبليغات مخصصة للمشرفين المعتمدين فقط' });
      }
      const list = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_REPORTS,
        queries: [Query.orderDesc('created_at'), Query.limit(100)]
      });
      return jsonResponse(res, 200, { ok: true, reports: list.rows || [] });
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
