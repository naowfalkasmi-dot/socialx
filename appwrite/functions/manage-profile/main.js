/**
 * Appwrite Function: sx_manage_profile (V5)
 * إدارة الملف الشخصي للمستخدم مع منع انتحال الهوية وحماية created_at والتحقق من روابط HTTPS وحذف الصورة القديمة المملوكة فقط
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
  safeDeleteOwnedStorageFile,
  validateAndAssertOwnedStorageMedia,
  Query,
  ID
} from './shared/sdk/server.js';

const USERNAME_RE = /^[\p{L}\p{N}_]{3,20}$/u;

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, storage, databaseId, storageBucketId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || 'upsert').trim();

    if (action === 'upsert' || action === 'update') {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
      const rawAvatarUrl = typeof body.avatar_url === 'string' ? body.avatar_url.trim() : '';

      if (body.username !== undefined && !USERNAME_RE.test(username)) {
        return jsonResponse(res, 400, {
          ok: false,
          error: 'اسم المستخدم يجب أن يكون بين 3 و20 حرفاً (أحرف أو أرقام أو _) فقط'
        });
      }
      if (bio.length > 150) {
        return jsonResponse(res, 400, { ok: false, error: 'النبذة التعريفية يجب ألا تتجاوز 150 حرفاً' });
      }

      const avatarUrl = await validateAndAssertOwnedStorageMedia(storage, storageBucketId, rawAvatarUrl, auth.userId);

      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.PROFILES,
        queries: [Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      const existing = (existingRes.rows || [])[0];

      if (username) {
        const dupRes = await tablesDB.listRows({
          databaseId,
          tableId: TABLES.PROFILES,
          queries: [Query.equal('username', username), Query.limit(1)]
        });
        const dup = (dupRes.rows || [])[0];
        if (dup && dup.user_id !== auth.userId) {
          return jsonResponse(res, 409, { ok: false, error: 'اسم المستخدم محجوز بالفعل لمستخدم آخر' });
        }
      }

      if (!existing) {
        if (!username || !USERNAME_RE.test(username)) {
          return jsonResponse(res, 400, { ok: false, error: 'اسم المستخدم الصحيح مطلوب لإنشاء الملف الشخصي' });
        }
        const rowData = {
          user_id: auth.userId,
          username,
          bio,
          avatar_url: avatarUrl,
          created_at: new Date().toISOString()
        };
        const created = await tablesDB.createRow({
          databaseId,
          tableId: TABLES.PROFILES,
          rowId: ID.unique(),
          data: rowData,
          permissions: generateRowPermissions(TABLES.PROFILES, rowData, decisionFlags)
        });
        return jsonResponse(res, 201, { ok: true, profile: created });
      }

      // تقييد التحديث على الحقول المسموحة فقط (منع تغيير user_id و created_at)
      const updateData = {};
      if (body.username !== undefined) updateData.username = username;
      if (body.bio !== undefined) updateData.bio = bio;
      if (body.avatar_url !== undefined) updateData.avatar_url = avatarUrl;

      if (body.avatar_url !== undefined && existing.avatar_url && existing.avatar_url !== avatarUrl) {
        await safeDeleteOwnedStorageFile(storage, storageBucketId, existing.avatar_url, auth.userId, tablesDB, databaseId, TABLES.PROFILES, existing.$id);
      }

      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.PROFILES,
        rowId: existing.$id,
        data: updateData
      });
      return jsonResponse(res, 200, { ok: true, profile: updated });
    }

    if (action === 'removeAvatar') {
      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.PROFILES,
        queries: [Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      const existing = (existingRes.rows || [])[0];
      if (!existing) {
        return jsonResponse(res, 404, { ok: false, error: 'الملف الشخصي غير موجود' });
      }
      if (existing.avatar_url) {
        await safeDeleteOwnedStorageFile(storage, storageBucketId, existing.avatar_url, auth.userId, tablesDB, databaseId, TABLES.PROFILES, existing.$id);
      }
      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.PROFILES,
        rowId: existing.$id,
        data: { avatar_url: '' }
      });
      return jsonResponse(res, 200, { ok: true, profile: updated });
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
