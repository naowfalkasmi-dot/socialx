/**
 * Appwrite Function: sx_submit_report (V5)
 * إرسال بلاغات الأمان والسلامة مع عزل تام عن المستخدمين والخصوم وحصر المراجعة بالمشرفين المعتمدين
 */
import { DEFAULT_DECISION_FLAGS, TABLES } from './shared/server-config.js';
import { generateRowPermissions } from './shared/permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  resolveErrorStatusCode,
  Query,
  ID
} from './shared/sdk/server.js';

async function isAuthorizedModerator(auth, deps, decisionFlags) {
  if (deps.isModerator === true) return true;
  const userLabels = Array.isArray(auth.user?.labels) ? auth.user.labels : [];
  if (userLabels.includes('admin') || userLabels.includes('moderator')) {
    return true;
  }

  if (decisionFlags?.MATCH_REPORTS_ACCESS === 'admins_team' && decisionFlags?.ADMINS_TEAM_ID && deps.teams) {
    try {
      const memberships = await deps.teams.listMemberships({
        teamId: decisionFlags.ADMINS_TEAM_ID,
        queries: [Query.equal('userId', auth.userId), Query.limit(1)]
      });
      const member = (memberships.memberships || [])[0];
      if (member && member.confirm !== false) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, databaseId } = deps;
    const decisionFlags = deps.decisionFlags || DEFAULT_DECISION_FLAGS;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['reporter']);

    const action = String(body.action || 'create').trim();

    if (action === 'update' || action === 'delete' || action === 'list' || action === 'get') {
      return jsonResponse(res, 403, {
        ok: false,
        error: 'ممنوع: سجلات البلاغات محمية ولا يمكن للمستخدمين قراءتها أو تعديلها أو حذفها'
      });
    }

    if (action === 'create') {
      const reportedUserId = String(body.reported || '').trim();
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

      if (!reportedUserId || reportedUserId.length > 36) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المبلّغ عنه غير صالح' });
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
        permissions: generateRowPermissions(TABLES.MATCH_REPORTS, rowData, decisionFlags)
      });

      return jsonResponse(res, 201, { ok: true, reportId: created.$id, created_at: created.created_at });
    }

    if (action === 'listForModeration') {
      const allowed = await isAuthorizedModerator(auth, deps, decisionFlags);
      if (!allowed) {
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
    return jsonResponse(res, resolveErrorStatusCode(err), { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
