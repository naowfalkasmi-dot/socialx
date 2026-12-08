/**
 * Appwrite Function: sx_create_notification
 * إنشاء إشعار فقط بعد إثبات الحدث الأصلي من قاعدة البيانات، مع تحديث القراءة والحذف للمالك.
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

async function verifyNotificationEvent(tablesDB, databaseId, actorId, body) {
  const type = String(body.type || '').trim();

  if (type === 'like') {
    const postId = String(body.post_id || '').trim();
    if (!postId) return null;
    const [post, likes] = await Promise.all([
      tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: postId }),
      tablesDB.listRows({
        databaseId,
        tableId: TABLES.POST_LIKES,
        queries: [Query.equal('post_id', postId), Query.equal('user_id', actorId), Query.limit(1)]
      })
    ]);
    if (!post || post.user_id === actorId || (likes.rows || []).length === 0) return null;
    return { recipientId: post.user_id, type, bodyText: post.content ? post.content.slice(0, 100) : 'أعجب بمنشورك' };
  }

  if (type === 'comment') {
    const commentId = String(body.comment_id || '').trim();
    if (!commentId) return null;
    const comment = await tablesDB.getRow({ databaseId, tableId: TABLES.POST_COMMENTS, rowId: commentId });
    if (!comment || comment.user_id !== actorId) return null;
    const post = await tablesDB.getRow({ databaseId, tableId: TABLES.POSTS, rowId: comment.post_id });
    if (!post) return null;
    let recipientId = post.user_id;
    if (comment.parent_comment_id) {
      const parent = await tablesDB.getRow({
        databaseId,
        tableId: TABLES.POST_COMMENTS,
        rowId: comment.parent_comment_id
      });
      if (!parent || parent.post_id !== comment.post_id) return null;
      recipientId = parent.user_id;
    }
    if (!recipientId || recipientId === actorId) return null;
    return { recipientId, type, bodyText: String(comment.body || '').slice(0, 120) };
  }

  if (type === 'follow') {
    const followingId = String(body.following_id || '').trim();
    if (!followingId || followingId === actorId) return null;
    const follows = await tablesDB.listRows({
      databaseId,
      tableId: TABLES.FOLLOWS,
      queries: [
        Query.equal('follower_id', actorId),
        Query.equal('following_id', followingId),
        Query.limit(1)
      ]
    });
    if ((follows.rows || []).length === 0) return null;
    return { recipientId: followingId, type, bodyText: 'بدأ بمتابعتك' };
  }

  if (type === 'match') {
    const peerId = String(body.peer_id || '').trim();
    if (!peerId || peerId === actorId) return null;
    const [outgoing, incoming] = await Promise.all([
      tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_LIKES,
        queries: [Query.equal('from_user', actorId), Query.equal('to_user', peerId), Query.limit(1)]
      }),
      tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_LIKES,
        queries: [Query.equal('from_user', peerId), Query.equal('to_user', actorId), Query.limit(1)]
      })
    ]);
    if ((outgoing.rows || []).length === 0 || (incoming.rows || []).length === 0) return null;
    return { recipientId: peerId, type, bodyText: 'لديك تطابق جديد في SocialX Match' };
  }

  return null;
}

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, databaseId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      // actor_id لا يأتي من العميل؛ يتم اشتقاقه من جلسة Appwrite الموثقة.
      rejectSpoofedIdentity(body, auth.userId, ['actor_id']);
      const event = await verifyNotificationEvent(tablesDB, databaseId, auth.userId, body);
      if (!event) {
        return jsonResponse(res, 403, {
          ok: false,
          error: 'لا يمكن إنشاء الإشعار دون إثبات الحدث الأصلي وملكية الفاعل له'
        });
      }

      const rowData = {
        user_id: event.recipientId,
        actor_id: auth.userId,
        type: event.type,
        body: event.bodyText,
        read: false,
        created_at: new Date().toISOString()
      };
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.NOTIFICATIONS, rowData)
      });

      return jsonResponse(res, 201, { ok: true, notification: created });
    }

    if (action === 'markRead') {
      const notificationId = String(body.notification_id || '').trim();
      if (!notificationId) return jsonResponse(res, 400, { ok: false, error: 'معرف الإشعار مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.NOTIFICATIONS, rowId: notificationId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'الإشعار غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بتحديث إشعار مستخدم آخر' });
      }

      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        rowId: notificationId,
        data: { read: true }
      });
      return jsonResponse(res, 200, { ok: true, notification: updated });
    }

    if (action === 'markAllRead') {
      const unread = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        queries: [Query.equal('user_id', auth.userId), Query.equal('read', false), Query.limit(100)]
      });
      let updatedCount = 0;
      for (const n of (unread.rows || [])) {
        await tablesDB.updateRow({
          databaseId,
          tableId: TABLES.NOTIFICATIONS,
          rowId: n.$id,
          data: { read: true }
        });
        updatedCount++;
      }
      return jsonResponse(res, 200, { ok: true, updatedCount });
    }

    if (action === 'delete') {
      const notificationId = String(body.notification_id || '').trim();
      if (!notificationId) return jsonResponse(res, 400, { ok: false, error: 'معرف الإشعار مطلوب' });

      const existing = await tablesDB.getRow({ databaseId, tableId: TABLES.NOTIFICATIONS, rowId: notificationId });
      if (!existing) return jsonResponse(res, 404, { ok: false, error: 'الإشعار غير موجود' });
      if (existing.user_id !== auth.userId) {
        return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بحذف إشعار مستخدم آخر' });
      }
      await tablesDB.deleteRow({ databaseId, tableId: TABLES.NOTIFICATIONS, rowId: notificationId });
      return jsonResponse(res, 200, { ok: true, deletedId: notificationId });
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
