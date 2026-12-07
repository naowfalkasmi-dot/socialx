/**
 * Appwrite Function: sx_manage_interaction (V5)
 * إدارة الإعجابات والتعليقات والردود المتداخلة والمتابعات مع منع التكرار وإصدار إشعارات موثقة بأمان
 */
import { TABLES } from '../../server-config.js';
import { generateRowPermissions } from '../../permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  areUsersBlocked,
  emitVerifiedNotification,
  Query,
  ID
} from '../../sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, databaseId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id', 'follower_id', 'actor_id']);

    const action = String(body.action || '').trim();

    if (action === 'likePost') {
      const postId = String(body.post_id || '').trim();
      if (!postId) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور مطلوب' });

      const post = await tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: postId });
      if (!post) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });

      if (await areUsersBlocked(tablesDB, databaseId, auth.userId, post.user_id)) {
        return jsonResponse(res, 403, { ok: false, error: 'لا يمكن التفاعل مع هذا المنشور لوجود حظر قائم' });
      }

      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.POST_LIKES,
        queries: [Query.equal('post_id', postId), Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      if ((existing.rows || []).length > 0) {
        return jsonResponse(res, 200, { ok: true, like: existing.rows[0], duplicate: true });
      }

      const rowData = {
        post_id: postId,
        user_id: auth.userId,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.POST_LIKES,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.POST_LIKES, rowData, decisionFlags)
      });

      await emitVerifiedNotification(tablesDB, databaseId, {
        recipientId: post.user_id,
        actorId: auth.userId,
        type: 'like',
        bodyText: post.content ? post.content.slice(0, 100) : 'أعجب بمنشورك',
        eventKey: `like:${postId}:${auth.userId}`
      }, decisionFlags);

      return jsonResponse(res, 201, { ok: true, like: created });
    }

    if (action === 'unlikePost') {
      const postId = String(body.post_id || '').trim();
      if (!postId) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور مطلوب' });
      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.POST_LIKES,
        queries: [Query.equal('post_id', postId), Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      const row = (existing.rows || [])[0];
      if (!row) return jsonResponse(res, 200, { ok: true, removed: false });
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.POST_LIKES, rowId: row.$id });
      return jsonResponse(res, 200, { ok: true, removed: true });
    }

    if (action === 'addComment') {
      const postId = String(body.post_id || '').trim();
      const commentBody = typeof body.body === 'string' ? body.body.trim() : '';
      const parentCommentId = body.parent_comment_id ? String(body.parent_comment_id).trim() : null;

      if (!postId) return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور مطلوب' });
      if (!commentBody || commentBody.length > 300) {
        return jsonResponse(res, 400, { ok: false, error: 'نص التعليق يجب أن يكون بين 1 و300 حرف' });
      }

      const post = await tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: postId });
      if (!post) return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });

      if (await areUsersBlocked(tablesDB, databaseId, auth.userId, post.user_id)) {
        return jsonResponse(res, 403, { ok: false, error: 'لا يمكن التعليق على منشور مستخدم محظور' });
      }

      let parentComment = null;
      if (parentCommentId) {
        parentComment = await tablesDB.getRow({ databaseId, tableId: TABLES.POST_COMMENTS, rowId: parentCommentId });
        if (!parentComment || parentComment.post_id !== postId) {
          return jsonResponse(res, 400, { ok: false, error: 'التعليق الأب غير موجود ضمن هذا المنشور' });
        }
      }

      const rowData = {
        post_id: postId,
        user_id: auth.userId,
        body: commentBody,
        parent_comment_id: parentCommentId,
        created_at: new Date().toISOString(),
        edited_at: null
      };

      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.POST_COMMENTS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.POST_COMMENTS, rowData, decisionFlags)
      });

      const recipientId = parentComment ? parentComment.user_id : post.user_id;
      await emitVerifiedNotification(tablesDB, databaseId, {
        recipientId,
        actorId: auth.userId,
        type: 'comment',
        bodyText: commentBody.slice(0, 120),
        eventKey: `comment:${created.$id}`
      }, decisionFlags);

      return jsonResponse(res, 201, { ok: true, comment: created });
    }

    if (action === 'editComment') {
      const commentId = String(body.comment_id || '').trim();
      const commentBody = typeof body.body === 'string' ? body.body.trim() : '';
      if (!commentId) return jsonResponse(res, 400, { ok: false, error: 'معرف التعليق مطلوب' });
      if (!commentBody || commentBody.length > 300) {
        return jsonResponse(res, 400, { ok: false, error: 'نص التعليق يجب أن يكون بين 1 و300 حرف' });
      }

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.POST_COMMENTS, rowId: commentId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'التعليق غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بتعديل تعليق مستخدم آخر' });
      }

      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.POST_COMMENTS,
        rowId: commentId,
        data: {
          body: commentBody,
          edited_at: new Date().toISOString()
        }
      });
      return jsonResponse(res, 200, { ok: true, comment: updated });
    }

    if (action === 'deleteComment') {
      const commentId = String(body.comment_id || '').trim();
      if (!commentId) return jsonResponse(res, 400, { ok: false, error: 'معرف التعليق مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.POST_COMMENTS, rowId: commentId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'التعليق غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف تعليق مستخدم آخر' });
      }

      const hiddenRows = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.HIDDEN_ITEMS,
        queries: [Query.equal('target_id', commentId), Query.equal('target_type', 'comment'), Query.limit(250)]
      });
      for (const h of (hiddenRows.rows || [])) {
        await tablesDB.deleteRow({ databaseId, tableId: TABLES.HIDDEN_ITEMS, rowId: h.$id });
      }

      await tablesDB.deleteRow({ databaseId, tableId: TABLES.POST_COMMENTS, rowId: commentId });
      return jsonResponse(res, 200, { ok: true, deletedCommentId: commentId });
    }

    if (action === 'follow') {
      const followingId = String(body.following_id || '').trim();
      if (!followingId) return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المتابَع مطلوب' });
      if (followingId === auth.userId) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكنك متابعة نفسك' });
      }

      if (await areUsersBlocked(tablesDB, databaseId, auth.userId, followingId)) {
        return jsonResponse(res, 403, { ok: false, error: 'لا يمكن متابعة مستخدم لوجود حظر قائم' });
      }

      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.FOLLOWS,
        queries: [Query.equal('follower_id', auth.userId), Query.equal('following_id', followingId), Query.limit(1)]
      });
      if ((existing.rows || []).length > 0) {
        return jsonResponse(res, 200, { ok: true, follow: existing.rows[0], duplicate: true });
      }

      const rowData = {
        follower_id: auth.userId,
        following_id: followingId,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.FOLLOWS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.FOLLOWS, rowData, decisionFlags)
      });

      await emitVerifiedNotification(tablesDB, databaseId, {
        recipientId: followingId,
        actorId: auth.userId,
        type: 'follow',
        bodyText: 'بدأ بمتابعتك',
        eventKey: `follow:${auth.userId}:${followingId}`
      }, decisionFlags);

      return jsonResponse(res, 201, { ok: true, follow: created });
    }

    if (action === 'unfollow') {
      const followingId = String(body.following_id || '').trim();
      if (!followingId) return jsonResponse(res, 400, { ok: false, error: 'معرف المستخدم المتابَع مطلوب' });

      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.FOLLOWS,
        queries: [Query.equal('follower_id', auth.userId), Query.equal('following_id', followingId), Query.limit(1)]
      });
      const row = (existing.rows || [])[0];
      if (!row) return jsonResponse(res, 200, { ok: true, removed: false });

      await tablesDB.deleteRow({ databaseId, tableId: TABLES.FOLLOWS, rowId: row.$id });
      return jsonResponse(res, 200, { ok: true, removed: true });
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
