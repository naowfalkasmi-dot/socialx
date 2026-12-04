/**
 * Appwrite Function: sx_manage_post
 * إدارة المنشورات (إنشاء منشور نص/صورة/ريل، تعديل النص مع edited_at، حذف المنشور مع تنظيف الوسائط والتفاعلات)
 */
import { TABLES } from '../../config.js';
import { generateRowPermissions } from '../../permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  safeDeleteOwnedStorageFile,
  Query,
  ID
} from '../../sdk/server.js';

async function deletePostCascade(tablesDB, storage, databaseId, storageBucketId, postRow, ownerId) {
  if (postRow.image_url) {
    await safeDeleteOwnedStorageFile(storage, storageBucketId, postRow.image_url, ownerId);
  }
  if (postRow.video_url) {
    await safeDeleteOwnedStorageFile(storage, storageBucketId, postRow.video_url, ownerId);
  }

  for (const relTable of [TABLES.POST_LIKES, TABLES.POST_COMMENTS, TABLES.SAVED_POSTS]) {
    const relRows = await tablesDB.listRows({
      databaseId,
      tableId: relTable,
      queries: [Query.equal('post_id', postRow.$id), Query.limit(250)]
    });
    for (const r of (relRows.rows || [])) {
      await tablesDB.deleteRow({ databaseId, tableId: relTable, rowId: r.$id });
    }
  }

  await tablesDB.deleteRow({
    databaseId,
    tableId: TABLES.POSTS,
    rowId: postRow.$id
  });
}

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, storage, databaseId, storageBucketId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = body.action || 'create';

    if (action === 'create') {
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const imageUrl = typeof body.image_url === 'string' ? body.image_url.trim() : '';
      const videoUrl = typeof body.video_url === 'string' ? body.video_url.trim() : '';

      if (!content && !imageUrl && !videoUrl) {
        return jsonResponse(res, 400, { ok: false, error: 'يجب إدخال نص أو إرفاق صورة أو فيديو للمنشور' });
      }
      if (content.length > 1500) {
        return jsonResponse(res, 400, { ok: false, error: 'نص المنشور يجب ألا يتجاوز 1500 حرفاً' });
      }
      if (imageUrl.length > 500 || videoUrl.length > 500) {
        return jsonResponse(res, 400, { ok: false, error: 'رابط الوسائط يتجاوز الطول المسموح به (500 حرف)' });
      }

      const rowData = {
        user_id: auth.userId,
        content: content || '',
        image_url: imageUrl || '',
        video_url: videoUrl || '',
        created_at: new Date().toISOString(),
        edited_at: null
      };

      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.POSTS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.POSTS, rowData)
      });

      return jsonResponse(res, 201, { ok: true, post: created });
    }

    if (action === 'update') {
      const postId = String(body.post_id || '').trim();
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      if (!postId) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور مطلوب' });
      if (content.length > 1500) {
        return jsonResponse(res, 400, { ok: false, error: 'نص المنشور يجب ألا يتجاوز 1500 حرفاً' });
      }

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: postId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بتعديل منشور مستخدم آخر' });
      }
      if (!content && !existing.image_url && !existing.video_url) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكن ترك المنشور فارغاً بالكامل' });
      }

      // تقييد التعديل على content و edited_at فقط (منع تغيير user_id أو created_at)
      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.POSTS,
        rowId: postId,
        data: {
          content,
          edited_at: new Date().toISOString()
        }
      });

      return jsonResponse(res, 200, { ok: true, post: updated });
    }

    if (action === 'delete') {
      const postId = String(body.post_id || '').trim();
      if (!postId) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: postId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف منشور مستخدم آخر' });
      }

      await deletePostCascade(tablesDB, storage, databaseId, storageBucketId, existing, auth.userId);
      return jsonResponse(res, 200, { ok: true, deletedPostId: postId });
    }

    if (action === 'deleteAllMyPosts') {
      const myPosts = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.POSTS,
        queries: [Query.equal('user_id', auth.userId), Query.limit(250)]
      });
      let deletedCount = 0;
      for (const p of (myPosts.rows || [])) {
        await deletePostCascade(tablesDB, storage, databaseId, storageBucketId, p, auth.userId);
        deletedCount++;
      }
      return jsonResponse(res, 200, { ok: true, deletedCount });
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
