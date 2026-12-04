/**
 * Appwrite Function: sx_manage_user_data
 * إدارة إعدادات المستخدم (user_settings)، المنشورات المحفوظة (saved_posts)، العناصر المخفية (hidden_items)، وتصدير البيانات الشخصية (exportMyData)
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

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, databaseId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || '').trim();

    if (action === 'saveSettings') {
      const settingsObj = body.settings && typeof body.settings === 'object'
        ? body.settings
        : typeof body.data === 'string'
          ? JSON.parse(body.data)
          : null;

      if (!settingsObj || typeof settingsObj !== 'object' || Array.isArray(settingsObj)) {
        return jsonResponse(res, 400, { ok: false, error: 'بيانات الإعدادات غير صالحة' });
      }

      const serialized = JSON.stringify(settingsObj);
      if (serialized.length > 5000) {
        return jsonResponse(res, 400, { ok: false, error: 'حجم بيانات الإعدادات يتجاوز الحد المسموح (5000 حرف)' });
      }

      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.USER_SETTINGS,
        queries: [Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      const existing = (existingRes.rows || [])[0];
      const nowIso = new Date().toISOString();

      if (!existing) {
        const rowData = {
          user_id: auth.userId,
          data: serialized,
          updated_at: nowIso
        };
        const created = await tablesDB.createRow({
          databaseId,
          tableId: TABLES.USER_SETTINGS,
          rowId: ID.unique(),
          data: rowData,
          permissions: generateRowPermissions(TABLES.USER_SETTINGS, rowData)
        });
        return jsonResponse(res, 201, { ok: true, settings: created });
      }

      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.USER_SETTINGS,
        rowId: existing.$id,
        data: { data: serialized, updated_at: nowIso }
      });
      return jsonResponse(res, 200, { ok: true, settings: updated });
    }

    if (action === 'getSettings') {
      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.USER_SETTINGS,
        queries: [Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      const row = (existingRes.rows || [])[0] || null;
      return jsonResponse(res, 200, {
        ok: true,
        settings: row ? JSON.parse(row.data) : null,
        raw: row
      });
    }

    if (action === 'toggleSavePost') {
      const postId = String(body.post_id || '').trim();
      if (!postId) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور مطلوب' });

      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.SAVED_POSTS,
        queries: [Query.equal('user_id', auth.userId), Query.equal('post_id', postId), Query.limit(1)]
      });
      const existing = (existingRes.rows || [])[0];
      if (existing) {
        await tablesDB.deleteRow({ databaseId, tableId: TABLES.SAVED_POSTS, rowId: existing.$id });
        return jsonResponse(res, 200, { ok: true, saved: false });
      }

      const post = await tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: postId });
      if (!post) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });

      const rowData = {
        user_id: auth.userId,
        post_id: postId,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.SAVED_POSTS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.SAVED_POSTS, rowData)
      });
      return jsonResponse(res, 201, { ok: true, saved: true, row: created });
    }

    if (action === 'hideItem' || action === 'unhideItem') {
      const targetId = String(body.target_id || '').trim();
      const targetType = String(body.target_type || '').trim();
      if (!targetId) return jsonResponse(res, 400, { ok: false, error: 'معرف العنصر target_id مطلوب' });
      if (targetType !== 'post' && targetType !== 'comment') {
        return jsonResponse(res, 400, { ok: false, error: 'نوع العنصر target_type يجب أن يكون post أو comment' });
      }

      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.HIDDEN_ITEMS,
        queries: [
          Query.equal('user_id', auth.userId),
          Query.equal('target_id', targetId),
          Query.equal('target_type', targetType),
          Query.limit(1)
        ]
      });
      const existing = (existingRes.rows || [])[0];

      if (action === 'unhideItem') {
        if (!existing) return jsonResponse(res, 200, { ok: true, hidden: false });
        await tablesDB.deleteRow({ databaseId, tableId: TABLES.HIDDEN_ITEMS, rowId: existing.$id });
        return jsonResponse(res, 200, { ok: true, hidden: false });
      }

      if (existing) {
        return jsonResponse(res, 200, { ok: true, hidden: true, row: existing });
      }

      const rowData = {
        user_id: auth.userId,
        target_id: targetId,
        target_type: targetType,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.HIDDEN_ITEMS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.HIDDEN_ITEMS, rowData)
      });
      return jsonResponse(res, 201, { ok: true, hidden: true, row: created });
    }

    if (action === 'exportMyData') {
      const [
        profileRes,
        postsRes,
        followingRes,
        followersRes,
        matchProfileRes,
        datingLikesRes,
        msgsSentRes,
        msgsRecvRes,
        settingsRes,
        savedRes,
        hiddenRes
      ] = await Promise.all([
        tablesDB.listRows({ databaseId, tableId: TABLES.PROFILES, queries: [Query.equal('user_id', auth.userId), Query.limit(1)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.POSTS, queries: [Query.equal('user_id', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.FOLLOWS, queries: [Query.equal('follower_id', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.FOLLOWS, queries: [Query.equal('following_id', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.MATCH_PROFILES, queries: [Query.equal('user_id', auth.userId), Query.limit(1)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.MATCH_LIKES, queries: [Query.equal('from_user', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.MESSAGES, queries: [Query.equal('sender_id', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.MESSAGES, queries: [Query.equal('receiver_id', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.USER_SETTINGS, queries: [Query.equal('user_id', auth.userId), Query.limit(1)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.SAVED_POSTS, queries: [Query.equal('user_id', auth.userId), Query.limit(250)] }),
        tablesDB.listRows({ databaseId, tableId: TABLES.HIDDEN_ITEMS, queries: [Query.equal('user_id', auth.userId), Query.limit(250)] })
      ]);

      return jsonResponse(res, 200, {
        ok: true,
        exportData: {
          exported_at: new Date().toISOString(),
          user_id: auth.userId,
          profile: (profileRes.rows || [])[0] || null,
          posts: postsRes.rows || [],
          following: followingRes.rows || [],
          followers: followersRes.rows || [],
          dating_profile: (matchProfileRes.rows || [])[0] || null,
          dating_likes: datingLikesRes.rows || [],
          messages_sent: msgsSentRes.rows || [],
          messages_received: msgsRecvRes.rows || [],
          settings: (settingsRes.rows || [])[0] ? JSON.parse(settingsRes.rows[0].data) : null,
          saved_posts: savedRes.rows || [],
          hidden_items: hiddenRes.rows || []
        }
      });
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
