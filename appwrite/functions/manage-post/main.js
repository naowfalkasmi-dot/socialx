/**
 * Appwrite Function: sx_manage_post (V5)
 * إدارة المنشورات والريلز مع تنظيف جميع التفاعلات والوسائط المملوكة وحماية حقول الملكية والتاريخ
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
  deleteMatchingRows,
  safeDeleteOwnedStorageFile,
  validateAndAssertOwnedStorageMedia,
  Query,
  ID
} from './shared/sdk/server.js';

async function deletePostCascade(tablesDB, storage, databaseId, storageBucketId, postRow, ownerId) {
  if (postRow.image_url) {
    await safeDeleteOwnedStorageFile(storage, storageBucketId, postRow.image_url, ownerId, tablesDB, databaseId, TABLES.POSTS, postRow.$id);
  }
  if (postRow.video_url) {
    await safeDeleteOwnedStorageFile(storage, storageBucketId, postRow.video_url, ownerId, tablesDB, databaseId, TABLES.POSTS, postRow.$id);
  }

  for (const relTable of [TABLES.POST_LIKES, TABLES.SAVED_POSTS]) {
    await deleteMatchingRows(tablesDB, databaseId, relTable, [Query.equal('post_id', postRow.$id)]);
  }

  const attemptedComments = new Set();
  for (let b = 0; b < 100; b++) {
    const commentBatchRes = await tablesDB.listRows({
      databaseId,
      tableId: TABLES.POST_COMMENTS,
      queries: [Query.equal('post_id', postRow.$id), Query.limit(100)]
    });
    const commentBatch = commentBatchRes?.rows || [];
    if (commentBatch.length === 0) break;
    let progressed = 0;
    for (const comment of commentBatch) {
      if (!comment?.$id || attemptedComments.has(comment.$id)) continue;
      attemptedComments.add(comment.$id);
      progressed++;
      await deleteMatchingRows(tablesDB, databaseId, TABLES.HIDDEN_ITEMS, [
        Query.equal('target_id', comment.$id),
        Query.equal('target_type', 'comment')
      ]);
      try {
        await tablesDB.deleteRow({ databaseId, tableId: TABLES.POST_COMMENTS, rowId: comment.$id });
      } catch (err) {
        if (resolveErrorStatusCode(err) !== 404) throw err;
      }
    }
    if (commentBatch.length < 100 || progressed === 0) break;
  }

  await deleteMatchingRows(tablesDB, databaseId, TABLES.HIDDEN_ITEMS, [
    Query.equal('target_id', postRow.$id),
    Query.equal('target_type', 'post')
  ]);

  await tablesDB.deleteRow({
    databaseId,
    tableId: TABLES.POSTS,
    rowId: postRow.$id
  });
}

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, storage, databaseId, storageBucketId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const rawImageUrl = typeof body.image_url === 'string' ? body.image_url.trim() : '';
      const rawVideoUrl = typeof body.video_url === 'string' ? body.video_url.trim() : '';

      if (!content && !rawImageUrl && !rawVideoUrl) {
        return jsonResponse(res, 400, { ok: false, error: 'يجب إدخال نص أو إرفاق صورة أو فيديو للمنشور' });
      }
      if (content.length > 1500) {
        return jsonResponse(res, 400, { ok: false, error: 'نص المنشور يجب ألا يتجاوز 1500 حرفاً' });
      }

      const imageUrl = await validateAndAssertOwnedStorageMedia(storage, storageBucketId, rawImageUrl, auth.userId);
      const videoUrl = await validateAndAssertOwnedStorageMedia(storage, storageBucketId, rawVideoUrl, auth.userId);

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
        permissions: generateRowPermissions(TABLES.POSTS, rowData, decisionFlags)
      });

      return jsonResponse(res, 201, { ok: true, post: created });
    }

    if (action === 'update') {
      const postId = String(body.post_id || '').trim();
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      if (!postId || postId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور غير صالح' });
      if (content.length > 1500) {
        return jsonResponse(res, 400, { ok: false, error: 'نص المنشور يجب ألا يتجاوز 1500 حرفاً' });
      }

      const existing = await safeGetRow(tablesDB, databaseId, TABLES.POSTS, postId);
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بتعديل منشور مستخدم آخر' });
      }
      if (!content && !existing.image_url && !existing.video_url) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكن ترك المنشور فارغاً بالكامل' });
      }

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
      if (!postId || postId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور غير صالح' });

      const existing = await safeGetRow(tablesDB, databaseId, TABLES.POSTS, postId);
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف منشور مستخدم آخر' });
      }

      await deletePostCascade(tablesDB, storage, databaseId, storageBucketId, existing, auth.userId);
      return jsonResponse(res, 200, { ok: true, deletedPostId: postId });
    }

    if (action === 'deleteAllMyPosts') {
      let deletedCount = 0;
      const attemptedPosts = new Set();
      for (let b = 0; b < 100; b++) {
        const myPosts = await tablesDB.listRows({
          databaseId,
          tableId: TABLES.POSTS,
          queries: [Query.equal('user_id', auth.userId), Query.limit(100)]
        });
        const batch = myPosts.rows || [];
        if (batch.length === 0) break;
        let progressed = 0;
        for (const p of batch) {
          if (!p?.$id || attemptedPosts.has(p.$id)) continue;
          attemptedPosts.add(p.$id);
          progressed++;
          await deletePostCascade(tablesDB, storage, databaseId, storageBucketId, p, auth.userId);
          deletedCount++;
        }
        if (batch.length < 100 || progressed === 0) break;
      }
      return jsonResponse(res, 200, { ok: true, deletedCount });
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
