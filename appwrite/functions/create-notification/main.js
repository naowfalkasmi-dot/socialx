/**
 * Appwrite Function: sx_create_notification (V5)
 *
 * الإصلاح الأمني الحرج:
 * - ممنوع إنشاء إشعار عشوائي لأي مستخدم دون إثبات وقوع الحدث الاجتماعي الحقيقي على الخادم!
 * - لا يُوثق بـ user_id أو actor_id المرسل من المتصفح، بل يُستخرج المستلم والفاعل من السجل الفعلي:
 *   - like    -> يتحقق من وجود صف حقيقي في post_likes + يستمد المستلم من post.user_id
 *   - comment -> يتحقق من وجود صف حقيقي في post_comments يملكه المتصل + يستمد المستلم من المنشور أو التعليق الأب
 *   - follow  -> يتحقق من وجود صف حقيقي في follows حيث follower_id = المتصل
 *   - match   -> يتحقق من وجود تطابق متبادل حقيقي في match_likes بالاتجاهين
 * - يمنع تكرار الإشعارات للحدث نفسه عبر event_key فريد.
 * - يحصر التحديث على حقل read: true للمستلم الحقيقي فقط.
 */
import { TABLES } from './shared/server-config.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  resolveErrorStatusCode,
  safeGetRow,
  areUsersBlocked,
  areUsersMatched,
  emitVerifiedNotification,
  Query
} from './shared/sdk/server.js';

const ALLOWED_NOTIFICATION_TYPES = new Set(['like', 'comment', 'follow', 'match']);

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, databaseId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    const action = String(body.action || 'create').trim();

    if (action === 'create') {
      rejectSpoofedIdentity(body, auth.userId, ['actor_id']);
      const type = String(body.type || '').trim();
      if (!ALLOWED_NOTIFICATION_TYPES.has(type)) {
        return jsonResponse(res, 400, { ok: false, error: 'نوع الإشعار غير مدعوم' });
      }

      let recipientId = '';
      let bodyText = '';
      let eventKey = '';

      if (type === 'like') {
        const postId = String(body.post_id || '').trim();
        if (!postId || postId.length > 36) {
          return jsonResponse(res, 400, { ok: false, error: 'معرف المنشور post_id غير صالح للتحقق من حدوث الإعجاب' });
        }
        const post = await safeGetRow(tablesDB, databaseId, TABLES.POSTS, postId);
        if (!post) {
          return jsonResponse(res, 404, { ok: false, error: 'المنشور غير موجود' });
        }
        const likeRes = await tablesDB.listRows({
          databaseId,
          tableId: TABLES.POST_LIKES,
          queries: [Query.equal('post_id', postId), Query.equal('user_id', auth.userId), Query.limit(1)]
        });
        if ((likeRes.rows || []).length === 0) {
          return jsonResponse(res, 403, { ok: false, error: 'مرفوض: لا يوجد إعجاب فعلي مسجل لهذا المنشور' });
        }
        recipientId = post.user_id;
        bodyText = post.content ? post.content.slice(0, 100) : 'أعجب بمنشورك';
        eventKey = `like:${postId}:${auth.userId}`;
      } else if (type === 'comment') {
        const commentId = String(body.comment_id || '').trim();
        if (!commentId || commentId.length > 36) {
          return jsonResponse(res, 400, { ok: false, error: 'معرف التعليق comment_id غير صالح للتحقق من حدوث التعليق' });
        }
        const comment = await safeGetRow(tablesDB, databaseId, TABLES.POST_COMMENTS, commentId);
        if (!comment || comment.user_id !== auth.userId) {
          return jsonResponse(res, 403, { ok: false, error: 'مرفوض: التعليق غير موجود أو لا يعود للمستخدم المتصل' });
        }
        const post = await safeGetRow(tablesDB, databaseId, TABLES.POSTS, comment.post_id);
        if (!post) {
          return jsonResponse(res, 404, { ok: false, error: 'المنشور المرتبط بالتعليق غير موجود' });
        }
        if (comment.parent_comment_id) {
          const parentComment = await safeGetRow(tablesDB, databaseId, TABLES.POST_COMMENTS, comment.parent_comment_id);
          recipientId = parentComment ? parentComment.user_id : post.user_id;
        } else {
          recipientId = post.user_id;
        }
        bodyText = comment.body ? comment.body.slice(0, 120) : '';
        eventKey = `comment:${commentId}`;
      } else if (type === 'follow') {
        const followingId = String(body.following_id || body.user_id || '').trim();
        if (!followingId || followingId.length > 36) {
          return jsonResponse(res, 400, { ok: false, error: 'معرف المتابَع غير صالح للتحقق من حدوث المتابعة' });
        }
        const followRes = await tablesDB.listRows({
          databaseId,
          tableId: TABLES.FOLLOWS,
          queries: [Query.equal('follower_id', auth.userId), Query.equal('following_id', followingId), Query.limit(1)]
        });
        if ((followRes.rows || []).length === 0) {
          return jsonResponse(res, 403, { ok: false, error: 'مرفوض: لا توجد متابعة فعلية مسجلة' });
        }
        recipientId = followingId;
        bodyText = 'بدأ بمتابعتك';
        eventKey = `follow:${auth.userId}:${followingId}`;
      } else if (type === 'match') {
        const peerId = String(body.peer_id || body.user_id || '').trim();
        if (!peerId || peerId.length > 36) {
          return jsonResponse(res, 400, { ok: false, error: 'معرف الطرف الآخر غير صالح للتحقق من التطابق المتبادل' });
        }
        const matched = await areUsersMatched(tablesDB, databaseId, auth.userId, peerId);
        if (!matched) {
          return jsonResponse(res, 403, { ok: false, error: 'مرفوض: لا يوجد تطابق متبادل حقيقي بين المستخدمين' });
        }
        recipientId = peerId;
        bodyText = 'لديك تطابق جديد في SocialX Match';
        const pair = [auth.userId, peerId].sort().join(':');
        eventKey = `match:${pair}:${peerId}`;
      }

      if (!recipientId || recipientId === auth.userId) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكن إنشاء إشعار لنفس المستخدم' });
      }
      if (await areUsersBlocked(tablesDB, databaseId, auth.userId, recipientId)) {
        return jsonResponse(res, 403, { ok: false, error: 'لا يمكن إرسال إشعار لمستخدم بينكما حظر' });
      }

      const result = await emitVerifiedNotification(tablesDB, databaseId, {
        recipientId,
        actorId: auth.userId,
        type,
        bodyText,
        eventKey
      }, decisionFlags);

      if (!result) {
        return jsonResponse(res, 400, { ok: false, error: 'تعذر إنشاء الإشعار' });
      }
      return jsonResponse(res, result.duplicate ? 200 : 201, {
        ok: true,
        notification: result.notification,
        duplicate: result.duplicate
      });
    }

    if (action === 'markRead') {
      const ids = Array.isArray(body.notification_ids)
        ? body.notification_ids.map(x => String(x || '').trim()).filter(Boolean)
        : body.notification_id
          ? [String(body.notification_id).trim()]
          : [];

      if (ids.length === 0 || ids.some(nid => nid.length > 36)) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف الإشعار غير صالح' });
      }

      const rows = [];
      for (const nid of ids) {
        const existing = await safeGetRow(tablesDB, databaseId, TABLES.NOTIFICATIONS, nid);
        if (!existing) return jsonResponse(res, 404, { ok: false, error: 'الإشعار غير موجود' });
        if (existing.user_id !== auth.userId) {
          return jsonResponse(res, 403, { ok: false, error: 'غير مسموح لك بتحديث إشعار مستخدم آخر' });
        }
        rows.push(existing);
      }

      const updatedRows = [];
      for (const existing of rows) {
        const updated = await tablesDB.updateRow({
          databaseId,
          tableId: TABLES.NOTIFICATIONS,
          rowId: existing.$id,
          data: { read: true }
        });
        updatedRows.push(updated);
      }

      return jsonResponse(res, 200, {
        ok: true,
        notification: updatedRows[0] || null,
        updatedCount: updatedRows.length
      });
    }

    if (action === 'markAllRead') {
      let updatedCount = 0;
      for (let page = 0; page < 50; page++) {
        const unread = await tablesDB.listRows({
          databaseId,
          tableId: TABLES.NOTIFICATIONS,
          queries: [Query.equal('user_id', auth.userId), Query.equal('read', false), Query.limit(100)]
        });
        const batch = unread.rows || [];
        if (batch.length === 0) break;
        for (const n of batch) {
          await tablesDB.updateRow({
            databaseId,
            tableId: TABLES.NOTIFICATIONS,
            rowId: n.$id,
            data: { read: true }
          });
          updatedCount++;
        }
        if (batch.length < 100) break;
      }
      return jsonResponse(res, 200, { ok: true, updatedCount });
    }

    if (action === 'delete') {
      const notificationId = String(body.notification_id || '').trim();
      if (!notificationId || notificationId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف الإشعار غير صالح' });

      const existing = await safeGetRow(tablesDB, databaseId, TABLES.NOTIFICATIONS, notificationId);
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
    return jsonResponse(res, resolveErrorStatusCode(err), { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
