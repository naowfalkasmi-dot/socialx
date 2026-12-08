/**
 * Appwrite Function: sx_manage_match_profile
 * إدارة بروفايل التعارف (18+)، واكتشاف البطاقات المتاحة بأمان، واسترجاع صندوق التطابقات المتبادلة فقط
 */
import { TABLES } from '../../config.js';
import { generateRowPermissions } from '../../permissions.js';
import {
  createServerServices,
  authenticateCaller,
  rejectSpoofedIdentity,
  parseJsonBody,
  jsonResponse,
  requireMatchEligibility,
  getBlockedPeerIds,
  safeDeleteOwnedStorageFile,
  Query,
  ID
} from '../../sdk/server.js';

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

export async function handle(context, customDeps = null) {
  const { req, res, error: logError } = context;
  try {
    const deps = customDeps || createServerServices();
    const { tablesDB, storage, databaseId, storageBucketId } = deps;
    const auth = await authenticateCaller(req, deps);
    const body = parseJsonBody(req);
    rejectSpoofedIdentity(body, auth.userId, ['user_id']);

    const action = String(body.action || 'upsert').trim();

    if (action === 'upsert') {
      const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : '';
      const age = Number(body.age);
      const city = typeof body.city === 'string' ? body.city.trim() : '';
      const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
      const photoUrl = typeof body.photo_url === 'string' ? body.photo_url.trim() : '';
      const visible = body.visible === undefined ? true : body.visible;
      if (typeof visible !== 'boolean') {
        return jsonResponse(res, 400, { ok: false, error: 'قيمة الظهور visible يجب أن تكون true أو false منطقية' });
      }
      const interests = sanitizeInterests(body.interests);

      if (displayName.length < 2 || displayName.length > 40) {
        return jsonResponse(res, 400, { ok: false, error: 'اسم العرض يجب أن يكون بين 2 و40 حرفاً' });
      }
      if (!Number.isInteger(age) || age < 18 || age > 100) {
        return jsonResponse(res, 403, { ok: false, error: 'قسم التعارف مخصص للبالغين (العمر بين 18 و100 سنة)' });
      }
      if (city.length > 80 || bio.length > 500 || photoUrl.length > 500) {
        return jsonResponse(res, 400, { ok: false, error: 'تجاوز أحد الحقول (المدينة/النبذة/الصورة) الحد الأقصى للطول' });
      }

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
          permissions: generateRowPermissions(TABLES.MATCH_PROFILES, rowData)
        });
        return jsonResponse(res, 201, { ok: true, matchProfile: created });
      }

      if (existing.photo_url && existing.photo_url !== photoUrl) {
        await safeDeleteOwnedStorageFile(storage, storageBucketId, existing.photo_url, auth.userId);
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
      return jsonResponse(res, 200, { ok: true, matchProfile: updated });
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
      const requestedAgeMin = body.ageMin !== undefined ? Number(body.ageMin) : 18;
      const requestedAgeMax = body.ageMax !== undefined ? Number(body.ageMax) : 100;
      if (!Number.isInteger(requestedAgeMin) || !Number.isInteger(requestedAgeMax)) {
        return jsonResponse(res, 400, { ok: false, error: 'حدود العمر يجب أن تكون أعداداً صحيحة' });
      }
      const ageMin = Math.max(18, Math.min(100, requestedAgeMin));
      const ageMax = Math.max(18, Math.min(100, requestedAgeMax));
      if (ageMin > ageMax) {
        return jsonResponse(res, 400, { ok: false, error: 'الحد الأدنى للعمر لا يمكن أن يتجاوز الحد الأقصى' });
      }
      const myProfile = await requireMatchEligibility(tablesDB, databaseId, auth.userId);
      const sameCity = Boolean(body.sameCity);
      const needPhoto = Boolean(body.needPhoto);

      const [candidatesRes, myLikesRes, myPassesRes, blockedIds] = await Promise.all([
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MATCH_PROFILES,
          queries: [Query.equal('visible', true), Query.limit(100)]
        }),
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MATCH_LIKES,
          queries: [Query.equal('from_user', auth.userId), Query.limit(250)]
        }),
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MATCH_PASSES,
          queries: [Query.equal('from_user', auth.userId), Query.limit(250)]
        }),
        getBlockedPeerIds(tablesDB, databaseId, auth.userId)
      ]);

      const excluded = new Set([auth.userId, ...blockedIds]);
      for (const l of (myLikesRes.rows || [])) excluded.add(l.to_user);
      for (const p of (myPassesRes.rows || [])) excluded.add(p.to_user);

      const filtered = (candidatesRes.rows || []).filter(c => {
        if (excluded.has(c.user_id)) return false;
        if (!c.visible || typeof c.age !== 'number' || c.age < 18) return false;
        if (c.age < ageMin || c.age > ageMax) return false;
        if (sameCity && myProfile.city && (c.city || '').toLowerCase() !== myProfile.city.toLowerCase()) return false;
        if (needPhoto && !c.photo_url) return false;
        return true;
      });

      return jsonResponse(res, 200, { ok: true, candidates: filtered });
    }

    if (action === 'getMatchInbox') {
      await requireMatchEligibility(tablesDB, databaseId, auth.userId);
      const [outgoingLikesRes, incomingLikesRes, blockedIds] = await Promise.all([
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MATCH_LIKES,
          queries: [Query.equal('from_user', auth.userId), Query.limit(250)]
        }),
        tablesDB.listRows({
          databaseId,
          tableId: TABLES.MATCH_LIKES,
          queries: [Query.equal('to_user', auth.userId), Query.limit(250)]
        }),
        getBlockedPeerIds(tablesDB, databaseId, auth.userId)
      ]);

      const likedByMe = new Set((outgoingLikesRes.rows || []).map(r => r.to_user));
      const mutualIds = [];
      for (const inc of (incomingLikesRes.rows || [])) {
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
        if (!profile) continue;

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

    return jsonResponse(res, 400, { ok: false, error: `إجراء غير مدعوم: ${action}` });
  } catch (err) {
    if (logError) logError(err.message);
    return jsonResponse(res, err.statusCode || 500, { ok: false, error: err.message });
  }
}

export default async function main(context) {
  return handle(context);
}
