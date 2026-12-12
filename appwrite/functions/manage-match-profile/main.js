/**
 * Appwrite Function: sx_manage_match_profile (V5)
 * إدارة بروفايل التعارف (18-100)، واكتشاف البطاقات المتاحة بأمان، وصندوق التطابقات المتبادلة،
 * والتفويض وتقديم وسائط التعارف المحمية بأمان بدون صلاحيات قراءة عامة
 */
import { TABLES, STORAGE_SPEC, MATCH_RULES } from './shared/server-config.js';
import { generateRowPermissions } from './shared/permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  resolveErrorStatusCode,
  requireMatchEligibility,
  areUsersBlocked,
  areUsersMatched,
  getBlockedPeerIds,
  extractStorageFileId,
  safeDeleteOwnedStorageFile,
  validateAndAssertOwnedStorageMedia,
  listAllRows,
  readStorageFileBinary,
  Query,
  ID
} from './shared/sdk/server.js';

const ALLOWED_MATCH_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function sanitizeInterests(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map(item => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 10)
      .map(item => item.slice(0, 60));
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 10)
      .map(s => s.slice(0, 60));
  }
  return [];
}

function resolveSafeImageMime(fileMeta) {
  const declared = typeof fileMeta?.mimeType === 'string' ? fileMeta.mimeType.trim().toLowerCase() : '';
  if (declared) {
    if (!ALLOWED_MATCH_IMAGE_MIMES.has(declared)) {
      const err = new Error('نوع ملف الصورة غير مسموح به لصور التعارف');
      err.statusCode = 403;
      throw err;
    }
    return declared;
  }
  const name = String(fileMeta?.name || '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function resolveAuthorizedMatchMedia(deps, callerId, body, { requireFile = false } = {}) {
  const { tablesDB, storage, databaseId, storageBucketId } = deps;
  const targetUserId = String(body.target_user_id || '').trim();
  if (!targetUserId || targetUserId.length > 36) {
    const err = new Error('معرف المستخدم المستهدف target_user_id غير صالح');
    err.statusCode = 400;
    throw err;
  }

  await requireMatchEligibility(tablesDB, databaseId, callerId);

  const isSelf = targetUserId === callerId;
  if (!isSelf && (await areUsersBlocked(tablesDB, databaseId, callerId, targetUserId))) {
    const err = new Error('ممنوع: لا يمكن الوصول إلى صور مستخدم بينكما حظر');
    err.statusCode = 403;
    throw err;
  }

  const targetRes = await tablesDB.listRows({
    databaseId,
    tableId: TABLES.MATCH_PROFILES,
    queries: [Query.equal('user_id', targetUserId), Query.limit(1)]
  });
  const targetProfile = (targetRes.rows || [])[0];
  if (
    !targetProfile ||
    typeof targetProfile.age !== 'number' ||
    !Number.isInteger(targetProfile.age) ||
    targetProfile.age < MATCH_RULES.minAge ||
    targetProfile.age > MATCH_RULES.maxAge
  ) {
    const err = new Error('ملف التعارف غير متاح');
    err.statusCode = 404;
    throw err;
  }

  const isMatched = !isSelf && (await areUsersMatched(tablesDB, databaseId, callerId, targetUserId));
  if (!isSelf && !targetProfile.visible && !isMatched) {
    const err = new Error('ممنوع: هذا الملف مخفي حالياً عن الاكتشاف');
    err.statusCode = 403;
    throw err;
  }

  const requestedFileId = body.file_id ? String(body.file_id).trim() : '';
  const profileFileId = extractStorageFileId(targetProfile.photo_url, storageBucketId);

  if (requestedFileId && (!profileFileId || requestedFileId !== profileFileId)) {
    const err = new Error('ممنوع: الملف المطلوب لا يخص بروفايل التعارف المستهدف');
    err.statusCode = 403;
    throw err;
  }

  const effectiveFileId = requestedFileId || profileFileId || '';
  if (!effectiveFileId) {
    if (requireFile) {
      const err = new Error('لا توجد صورة مرفقة لملف التعارف المستهدف');
      err.statusCode = 404;
      throw err;
    }
    return {
      targetUserId,
      targetProfile,
      fileId: null,
      fileMeta: null,
      mimeType: null
    };
  }

  let fileMeta = null;
  try {
    fileMeta = await storage.getFile({ bucketId: storageBucketId, fileId: effectiveFileId });
  } catch {
    const err = new Error('ملف صورة التعارف غير موجود في التخزين أو تم حذفه');
    err.statusCode = 404;
    throw err;
  }

  const filePerms = Array.isArray(fileMeta?.$permissions) ? fileMeta.$permissions : [];
  const ownerDeletePerm = `delete("user:${targetUserId}")`;
  if (!filePerms.includes(ownerDeletePerm)) {
    const err = new Error('ممنوع: ملف الصورة المطلوب ليس مملوكاً لصاحب ملف التعارف');
    err.statusCode = 403;
    throw err;
  }

  const mimeType = resolveSafeImageMime(fileMeta);

  return {
    targetUserId,
    targetProfile,
    fileId: effectiveFileId,
    fileMeta,
    mimeType
  };
}

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices({ request: req });
    const { tablesDB, storage, databaseId, storageBucketId, decisionFlags } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || 'upsert').trim();

    if (action === 'upsert') {
      const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : '';
      const age = Number(body.age);
      const city = typeof body.city === 'string' ? body.city.trim() : '';
      const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
      const rawPhotoUrl = typeof body.photo_url === 'string' ? body.photo_url.trim() : '';
      const visible = body.visible === undefined ? true : Boolean(body.visible);
      const interests = sanitizeInterests(body.interests);

      if (displayName.length < 2 || displayName.length > 40) {
        return jsonResponse(res, 400, { ok: false, error: 'اسم العرض يجب أن يكون بين 2 و40 حرفاً' });
      }
      if (!Number.isInteger(age) || age < MATCH_RULES.minAge || age > MATCH_RULES.maxAge) {
        return jsonResponse(res, 403, {
          ok: false,
          error: `قسم التعارف مخصص للبالغين (العمر بين ${MATCH_RULES.minAge} و${MATCH_RULES.maxAge} سنة)`
        });
      }
      if (city.length > 80 || bio.length > 500) {
        return jsonResponse(res, 400, { ok: false, error: 'تجاوز أحد الحقول (المدينة/النبذة) الحد الأقصى للطول' });
      }

      const photoUrl = await validateAndAssertOwnedStorageMedia(storage, storageBucketId, rawPhotoUrl, auth.userId);

      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_PROFILES,
        queries: [Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      const existing = (existingRes.rows || [])[0];

      if (!existing) {
        const rowData = {
          user_id: auth.userId,
          display_name: displayName,
          age,
          city,
          bio,
          interests,
          photo_url: photoUrl,
          visible
        };
        const created = await tablesDB.createRow({
          databaseId,
          tableId: TABLES.MATCH_PROFILES,
          rowId: ID.unique(),
          data: rowData,
          permissions: generateRowPermissions(TABLES.MATCH_PROFILES, rowData, decisionFlags)
        });
        return jsonResponse(res, 201, {
          ok: true,
          matchProfile: created,
          ageSelfDeclaredNotice: 'العمر مسجل كإقرار ذاتي من المستخدم ولا يغني عن التحقق القانوني عند الحاجة'
        });
      }

      if (existing.photo_url && existing.photo_url !== photoUrl) {
        await safeDeleteOwnedStorageFile(storage, storageBucketId, existing.photo_url, auth.userId, tablesDB, databaseId, TABLES.MATCH_PROFILES, existing.$id);
      }

      const updated = await tablesDB.updateRow({
        databaseId,
        tableId: TABLES.MATCH_PROFILES,
        rowId: existing.$id,
        data: {
          display_name: displayName,
          age,
          city,
          bio,
          interests,
          photo_url: photoUrl,
          visible
        }
      });
      return jsonResponse(res, 200, {
        ok: true,
        matchProfile: updated,
        ageSelfDeclaredNotice: 'العمر مسجل كإقرار ذاتي من المستخدم ولا يغني عن التحقق القانوني عند الحاجة'
      });
    }

    if (action === 'getMyProfile') {
      const existingRes = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.MATCH_PROFILES,
        queries: [Query.equal('user_id', auth.userId), Query.limit(1)]
      });
      return jsonResponse(res, 200, { ok: true, matchProfile: (existingRes.rows || [])[0] || null });
    }

    if (action === 'discover') {
      const myProfile = await requireMatchEligibility(tablesDB, databaseId, auth.userId);
      const rawMin = body.ageMin !== undefined ? Number(body.ageMin) : MATCH_RULES.minAge;
      const rawMax = body.ageMax !== undefined ? Number(body.ageMax) : MATCH_RULES.maxAge;
      const ageMin = Number.isFinite(rawMin) ? Math.max(MATCH_RULES.minAge, Math.min(MATCH_RULES.maxAge, rawMin)) : MATCH_RULES.minAge;
      const ageMax = Number.isFinite(rawMax) ? Math.min(MATCH_RULES.maxAge, Math.max(MATCH_RULES.minAge, rawMax)) : MATCH_RULES.maxAge;
      const sameCity = Boolean(body.sameCity);
      const needPhoto = Boolean(body.needPhoto);

      const [candidateRows, myLikeRows, myPassRows, blockedIds] = await Promise.all([
        listAllRows(tablesDB, databaseId, TABLES.MATCH_PROFILES, [Query.equal('visible', true)], 100),
        listAllRows(tablesDB, databaseId, TABLES.MATCH_LIKES, [Query.equal('from_user', auth.userId)], 100),
        listAllRows(tablesDB, databaseId, TABLES.MATCH_PASSES, [Query.equal('from_user', auth.userId)], 100),
        getBlockedPeerIds(tablesDB, databaseId, auth.userId)
      ]);

      const excluded = new Set([auth.userId, ...blockedIds]);
      for (const l of myLikeRows) excluded.add(l.to_user);
      for (const p of myPassRows) excluded.add(p.to_user);

      const filtered = candidateRows.filter(c => {
        if (excluded.has(c.user_id)) return false;
        if (!c.visible || typeof c.age !== 'number' || !Number.isInteger(c.age)) return false;
        if (c.age < MATCH_RULES.minAge || c.age > MATCH_RULES.maxAge) return false;
        if (c.age < ageMin || c.age > ageMax) return false;
        if (sameCity && myProfile.city && (c.city || '').toLowerCase() !== myProfile.city.toLowerCase()) return false;
        if (needPhoto && !c.photo_url) return false;
        return true;
      }).slice(0, 100);

      return jsonResponse(res, 200, { ok: true, candidates: filtered });
    }

    if (action === 'getMatchInbox') {
      await requireMatchEligibility(tablesDB, databaseId, auth.userId);
      const [outgoingLikesRows, incomingLikesRows, blockedIds] = await Promise.all([
        listAllRows(tablesDB, databaseId, TABLES.MATCH_LIKES, [Query.equal('from_user', auth.userId)], 100),
        listAllRows(tablesDB, databaseId, TABLES.MATCH_LIKES, [Query.equal('to_user', auth.userId)], 100),
        getBlockedPeerIds(tablesDB, databaseId, auth.userId)
      ]);

      const likedByMe = new Set(outgoingLikesRows.map(r => r.to_user));
      const mutualIds = [];
      for (const inc of incomingLikesRows) {
        if (likedByMe.has(inc.from_user) && !blockedIds.has(inc.from_user)) {
          mutualIds.push(inc.from_user);
        }
      }

      const matches = [];
      for (const peerId of mutualIds) {
        const [profRes, sentRes, recvRes] = await Promise.all([
          tablesDB.listRows({
            databaseId,
            tableId: TABLES.MATCH_PROFILES,
            queries: [Query.equal('user_id', peerId), Query.limit(1)]
          }),
          tablesDB.listRows({
            databaseId,
            tableId: TABLES.MESSAGES,
            queries: [Query.equal('sender_id', auth.userId), Query.equal('receiver_id', peerId), Query.limit(50)]
          }),
          tablesDB.listRows({
            databaseId,
            tableId: TABLES.MESSAGES,
            queries: [Query.equal('sender_id', peerId), Query.equal('receiver_id', auth.userId), Query.limit(50)]
          })
        ]);
        const profile = (profRes.rows || [])[0];
        if (
          !profile ||
          typeof profile.age !== 'number' ||
          !Number.isInteger(profile.age) ||
          profile.age < MATCH_RULES.minAge ||
          profile.age > MATCH_RULES.maxAge
        ) continue;

        const allMsgs = [...(sentRes.rows || []), ...(recvRes.rows || [])]
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        const unreadCount = (recvRes.rows || []).filter(m => !m.read_at).length;

        matches.push({
          profile,
          lastMessage: allMsgs[0] || null,
          unreadCount
        });
      }

      return jsonResponse(res, 200, { ok: true, matches });
    }

    if (action === 'authorizeMatchMedia') {
      const resolved = await resolveAuthorizedMatchMedia(deps, auth.userId, body, { requireFile: false });
      return jsonResponse(res, 200, {
        ok: true,
        authorized: true,
        ownerId: resolved.targetUserId,
        fileId: resolved.fileId,
        photo_url: resolved.targetProfile.photo_url || ''
      });
    }

    if (action === 'getMatchMedia') {
      const resolved = await resolveAuthorizedMatchMedia(deps, auth.userId, body, { requireFile: true });
      const buffer = await readStorageFileBinary(storage, storageBucketId, resolved.fileId, {
        maxBytes: STORAGE_SPEC.maxImageSizeBytes
      });
      return jsonResponse(res, 200, {
        ok: true,
        authorized: true,
        ownerId: resolved.targetUserId,
        fileId: resolved.fileId,
        mimeType: resolved.mimeType,
        size: buffer.length,
        dataBase64: buffer.toString('base64')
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
