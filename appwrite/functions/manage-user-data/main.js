/**
 * Appwrite Function: sx_manage_user_data (V5)
 * إدارة إعدادات المستخدم (user_settings)، المنشورات المحفوظة (saved_posts)، العناصر المخفية (hidden_items)، وتصدير البيانات الشخصية (exportMyData)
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
  Query,
  ID
} from './shared/sdk/server.js';

function safeParseSettingsJson(rawData) {
  if (!rawData || typeof rawData !== 'string') return null;
  try {
    return JSON.parse(rawData);
  } catch {
    return null;
  }
}

function sanitizeSettingsObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (forbidden.has(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = {};
      for (const [nk, nv] of Object.entries(v)) {
        if (!forbidden.has(nk)) nested[nk] = nv;
      }
      clean[k] = nested;
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, databaseId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || '').trim();

    if (action === 'saveSettings') {
      let rawObj = null;
      if (body.settings && typeof body.settings === 'object' && !Array.isArray(body.settings)) {
        rawObj = body.settings;
      } else if (typeof body.data === 'string') {
        try {
          rawObj = JSON.parse(body.data);
        } catch {
          return jsonResponse(res, 400, { ok: false, error: 'صيغة JSON لبيانات الإعدادات غير صالحة' });
        }
      }

      const settingsObj = sanitizeSettingsObject(rawObj);
      if (!settingsObj) {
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
          permissions: generateRowPermissions(TABLES.USER_SETTINGS, rowData, decisionFlags)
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
        settings: row ? safeParseSettingsJson(row.data) : null,
        raw: row
      });
    }

    if (action === 'listSavedPosts') {
      const savedRows = await listAllRows(
        tablesDB,
        databaseId,
        TABLES.SAVED_POSTS,
        [Query.equal('user_id', auth.userId)]
      );
      return jsonResponse(res, 200, { ok: true, savedPosts: savedRows });
    }

    if (action === 'listHiddenItems') {
      const hiddenRows = await listAllRows(
        tablesDB,
        databaseId,
        TABLES.HIDDEN_ITEMS,
        [Query.equal('user_id', auth.userId)]
      );
      return jsonResponse(res, 200, { ok: true, hiddenItems: hiddenRows });
    }

    if (action === 'toggleSavePost') {
      const postId = String(body.post_id || '').trim();
      if (!postId || postId.length > 36) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور غير صالح' });
      }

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

      const post = await safeGetRow(tablesDB, databaseId, TABLES.POSTS, postId);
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
        permissions: generateRowPermissions(TABLES.SAVED_POSTS, rowData, decisionFlags)
      });
      return jsonResponse(res, 201, { ok: true, saved: true, row: created });
    }

    if (action === 'hideItem' || action === 'unhideItem') {
      const targetId = String(body.target_id || '').trim();
      const targetType = String(body.target_type || '').trim();
      if (!targetId || targetId.length > 36) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف العنصر target_id غير صالح' });
      }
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
        if (existing.user_id !== auth.userId) {
          return jsonResponse(res, 403, { ok: false, error: 'غير مسموح بإلغاء إخفاء عنصر مستخدم آخر' });
        }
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
        permissions: generateRowPermissions(TABLES.HIDDEN_ITEMS, rowData, decisionFlags)
      });
      return jsonResponse(res, 201, { ok: true, hidden: true, row: created });
    }

    if (action === 'exportMyData') {
      const [
        profileRes,
        postsRows,
        followingRows,
        followersRows,
        matchProfileRes,
        datingLikesRows,
        msgsSentRows,
        msgsRecvRows,
        settingsRes,
        savedRows,
        hiddenRows
      ] = await Promise.all([
        tablesDB.listRows({ databaseId, tableId: TABLES.PROFILES, queries: [Query.equal('user_id', auth.userId), Query.limit(1)] }),
        listAllRows(tablesDB, databaseId, TABLES.POSTS, [Query.equal('user_id', auth.userId)]),
        listAllRows(tablesDB, databaseId, TABLES.FOLLOWS, [Query.equal('follower_id', auth.userId)]),
        listAllRows(tablesDB, databaseId, TABLES.FOLLOWS, [Query.equal('following_id', auth.userId)]),
        tablesDB.listRows({ databaseId, tableId: TABLES.MATCH_PROFILES, queries: [Query.equal('user_id', auth.userId), Query.limit(1)] }),
        listAllRows(tablesDB, databaseId, TABLES.MATCH_LIKES, [Query.equal('from_user', auth.userId)]),
        listAllRows(tablesDB, databaseId, TABLES.MESSAGES, [Query.equal('sender_id', auth.userId)]),
        listAllRows(tablesDB, databaseId, TABLES.MESSAGES, [Query.equal('receiver_id', auth.userId)]),
        tablesDB.listRows({ databaseId, tableId: TABLES.USER_SETTINGS, queries: [Query.equal('user_id', auth.userId), Query.limit(1)] }),
        listAllRows(tablesDB, databaseId, TABLES.SAVED_POSTS, [Query.equal('user_id', auth.userId)]),
        listAllRows(tablesDB, databaseId, TABLES.HIDDEN_ITEMS, [Query.equal('user_id', auth.userId)])
      ]);

      return jsonResponse(res, 200, {
        ok: true,
        exportData: {
          exported_at: new Date().toISOString(),
          user_id: auth.userId,
          profile: (profileRes.rows || [])[0] || null,
          posts: postsRows,
          following: followingRows,
          followers: followersRows,
          dating_profile: (matchProfileRes.rows || [])[0] || null,
          dating_likes: datingLikesRows,
          messages_sent: msgsSentRows,
          messages_received: msgsRecvRows,
          settings: (settingsRes.rows || [])[0] ? safeParseSettingsJson(settingsRes.rows[0].data) : null,
          saved_posts: savedRows,
          hidden_items: hiddenRows
        }
      });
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
