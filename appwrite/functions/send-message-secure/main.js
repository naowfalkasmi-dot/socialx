/**
 * Appwrite Function: sx_send_message_secure (V5)
 * المراسلة الخاصة بين المتطابقين فقط + تحديث read_at للمستقبل حصراً مع منع تعديل نص الرسالة أو أطرافها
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
  requireMatchEligibility,
  areUsersBlocked,
  areUsersMatched,
  Query,
  ID
} from './shared/sdk/server.js';

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, databaseId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['sender_id']);

    const action = String(body.action || 'send').trim();

    if (action === 'send') {
      const receiverId = String(body.receiver_id || '').trim();
      const message = typeof body.message === 'string' ? body.message.trim() : '';

      if (!receiverId || receiverId.length > 36) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف المستلم receiver_id غير صالح' });
      }
      if (receiverId === auth.userId) {
        return jsonResponse(res, 400, { ok: false, error: 'لا يمكنك إرسال رسالة لنفسك' });
      }
      if (!message || message.length > 500) {
        return jsonResponse(res, 400, { ok: false, error: 'نص الرسالة يجب أن يكون بين 1 و500 حرف' });
      }

      await requireMatchEligibility(tablesDB, databaseId, auth.userId);

      if (await areUsersBlocked(tablesDB, databaseId, auth.userId, receiverId)) {
        return jsonResponse(res, 403, { ok: false, error: 'لا يمكن مراسلة هذا المستخدم لوجود حظر قائم' });
      }
      if (!(await areUsersMatched(tablesDB, databaseId, auth.userId, receiverId))) {
        return jsonResponse(res, 403, { ok: false, error: 'المراسلة مقتصرة على المستخدمين المتطابقين فقط' });
      }

      const rowData = {
        sender_id: auth.userId,
        receiver_id: receiverId,
        message,
        read_at: null,
        created_at: new Date().toISOString()
      };

      // الصلاحيات: القراءة حصرياً للمرسل والمستلم فقط، بدون أي صلاحية تحديث أو حذف للعميل
      const created = await tablesDB.createRow({
        databaseId,
        tableId: TABLES.MESSAGES,
        rowId: ID.unique(),
        data: rowData,
        permissions: generateRowPermissions(TABLES.MESSAGES, rowData, decisionFlags)
      });

      return jsonResponse(res, 201, { ok: true, message: created });
    }

    if (action === 'markRead') {
      if (body.message !== undefined || body.receiver_id !== undefined || body.sender_id !== undefined) {
        return jsonResponse(res, 403, {
          ok: false,
          error: 'ممنوع: يقتصر markRead على تحديث read_at فقط ولا يُسمح بتعديل نص الرسالة أو أطرافها'
        });
      }

      const messageIds = Array.isArray(body.message_ids)
        ? body.message_ids.map(id => String(id || '').trim()).filter(Boolean)
        : body.message_id ? [String(body.message_id).trim()] : [];

      if (messageIds.length === 0 || messageIds.some(id => id.length > 36)) {
        return jsonResponse(res, 400, { ok: false, error: 'معرف الرسالة أو قائمة الرسائل غير صالحة' });
      }

      // التحقق أولاً من ملكية الاستلام لجميع الرسائل قبل أي تحديث
      const targetMessages = [];
      for (const msgId of messageIds) {
        const msg = await safeGetRow(tablesDB, databaseId, TABLES.MESSAGES, msgId);
        if (!msg) {
          return jsonResponse(res, 404, { ok: false, error: 'الرسالة غير موجودة' });
        }
        if (msg.receiver_id !== auth.userId) {
          return jsonResponse(res, 403, { ok: false, error: 'غير مسموح إلا للمستلم بتعليم الرسالة كمقروءة' });
        }
        targetMessages.push(msg);
      }

      const nowIso = new Date().toISOString();
      const updatedIds = [];
      for (const msg of targetMessages) {
        if (!msg.read_at) {
          await tablesDB.updateRow({
            databaseId,
            tableId: TABLES.MESSAGES,
            rowId: msg.$id,
            data: { read_at: nowIso }
          });
        }
        updatedIds.push(msg.$id);
      }

      return jsonResponse(res, 200, { ok: true, updatedIds, read_at: nowIso });
    }

    if (action === 'listConversation') {
      const peerId = String(body.peer_id || '').trim();
      if (!peerId || peerId.length > 36) return jsonResponse(res, 400, { ok: false, error: 'معرف الطرف الآخر peer_id غير صالح' });

      await requireMatchEligibility(tablesDB, databaseId, auth.userId);
      if (await areUsersBlocked(tablesDB, databaseId, auth.userId, peerId)) {
        return jsonResponse(res, 403, { ok: false, error: 'تم حظر هذه المحادثة' });
      }
      if (!(await areUsersMatched(tablesDB, databaseId, auth.userId, peerId))) {
        return jsonResponse(res, 403, { ok: false, error: 'لا يوجد تطابق قائم لعرض المحادثة' });
      }

      const [sentRes, recvRes] = await Promise.all([
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MESSAGES,
          queries: [Query.equal('sender_id', auth.userId), Query.equal('receiver_id', peerId), Query.limit(100)]
        }),
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MESSAGES,
          queries: [Query.equal('sender_id', peerId), Query.equal('receiver_id', auth.userId), Query.limit(100)]
        })
      ]);

      const messages = [...(sentRes.rows || []), ...(recvRes.rows || [])]
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

      return jsonResponse(res, 200, { ok: true, messages });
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
