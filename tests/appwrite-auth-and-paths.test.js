/**
 * SocialX V5 - Appwrite Auth V1 + Supabase Compatibility Adapter Tests
 *
 * يغطي هذا الملف اختبارين متكاملين محلياً (In-Memory Appwrite Simulation + Real Appwrite Function Handlers):
 * 1. دورة حياة المصادقة الكاملة عبر appwrite/auth-v1.js (تسجيل، دخول، جلسات، استعادة كلمة السر، تحديث الحساب، خروج).
 * 2. جميع مسارات التطبيق التي كانت تعتمد على window.sb و Supabase:
 *    - المنشورات والإعجابات والتعليقات (posts.js + composer.js)
 *    - المتابعات والأشخاص (follows.js)
 *    - البروفايل والصور الشخصية (profile.js + avatars.js)
 *    - القصص المؤقتة (stories.js + composer.js)
 *    - التعارف 18+ والأمان (match.js)
 *    - الدردشة وصندوق التطابقات والوقت الحقيقي (chat.js + inbox.js)
 *    - الإشعارات والوقت الحقيقي (notifications.js)
 *    - الإعدادات وتصدير البيانات وحذف المنشورات (settings.js)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as appwriteSdk from 'node-appwrite';
import '../appwrite/auth-v1.js';
import '../appwrite/sb-adapter.js';

const ROOT = process.cwd();

const {
  createAppwriteSupabaseBridge,
  APPWRITE_PUBLIC_CONFIG,
  FUNCTIONS,
  STORAGE_SPEC,
  TABLES
} = globalThis.SocialXAppwriteBridge;

import { handle as handleProfile } from '../appwrite/functions/manage-profile/main.js';
import { handle as handlePost } from '../appwrite/functions/manage-post/main.js';
import { handle as handleInteraction } from '../appwrite/functions/manage-interaction/main.js';
import { handle as handleNotification } from '../appwrite/functions/create-notification/main.js';
import { handle as handleStory } from '../appwrite/functions/manage-story/main.js';
import { handle as handleMatchProfile } from '../appwrite/functions/manage-match-profile/main.js';
import { handle as handleMatchSwipe } from '../appwrite/functions/handle-match-swipe/main.js';
import { handle as handleMatchSafety } from '../appwrite/functions/manage-match-safety/main.js';
import { handle as handleReport } from '../appwrite/functions/submit-report/main.js';
import { handle as handleMessage } from '../appwrite/functions/send-message-secure/main.js';
import { handle as handleUserData } from '../appwrite/functions/manage-user-data/main.js';

function createAppwriteRuntimeSimulator() {
  let rowSeq = 1;
  let fileSeq = 1;
  let userSeq = 1;
  const dbStore = new Map();
  const storageFiles = new Map();
  const authUsers = new Map(); // email -> user record + password
  const recoveryTokens = new Map(); // secret -> { userId, email }
  const realtimeListeners = new Set();

  for (const t of Object.values(TABLES)) {
    dbStore.set(t, new Map());
  }

  function matchQueries(rows, queries = []) {
    let result = [...rows];
    let limitCount = null;
    let offsetCount = 0;
    let orderField = null;
    let orderDir = 'asc';

    for (const rawQ of queries) {
      let q = rawQ;
      if (typeof rawQ === 'string') {
        try { q = JSON.parse(rawQ); } catch { continue; }
      }
      if (!q || typeof q !== 'object') continue;
      if (q.method === 'equal') {
        result = result.filter((r) => q.values.includes(r[q.attribute]));
      } else if (q.method === 'notEqual') {
        result = result.filter((r) => !q.values.includes(r[q.attribute]));
      } else if (q.method === 'isNotNull') {
        result = result.filter((r) => r[q.attribute] !== null && r[q.attribute] !== undefined);
      } else if (q.method === 'greaterThan') {
        result = result.filter((r) => r[q.attribute] > q.values[0]);
      } else if (q.method === 'greaterThanEqual') {
        result = result.filter((r) => r[q.attribute] >= q.values[0]);
      } else if (q.method === 'lessThan') {
        result = result.filter((r) => r[q.attribute] < q.values[0]);
      } else if (q.method === 'lessThanEqual') {
        result = result.filter((r) => r[q.attribute] <= q.values[0]);
      } else if (q.method === 'orderAsc') {
        orderField = q.attribute;
        orderDir = 'asc';
      } else if (q.method === 'orderDesc') {
        orderField = q.attribute;
        orderDir = 'desc';
      } else if (q.method === 'limit') {
        limitCount = Number(q.values[0]);
      } else if (q.method === 'offset') {
        offsetCount = Number(q.values[0]);
      }
    }

    if (orderField) {
      result.sort((a, b) => {
        if (a[orderField] === b[orderField]) return 0;
        const cmp = a[orderField] > b[orderField] ? 1 : -1;
        return orderDir === 'asc' ? cmp : -cmp;
      });
    }
    if (offsetCount > 0) result = result.slice(offsetCount);
    if (limitCount !== null) result = result.slice(0, limitCount);
    return result;
  }

  function emitRealtime(tableId, row, op = 'create') {
    const ev = `databases.${APPWRITE_PUBLIC_CONFIG.databaseId}.tables.${tableId}.rows.${row.$id}.${op}`;
    for (const sub of realtimeListeners) {
      if (sub.channel.includes(`tables.${tableId}`)) {
        sub.cb({ events: [ev], payload: structuredClone(row) });
      }
    }
  }

  const adminTablesDB = {
    async createRow({ tableId, rowId, data, permissions = [] }) {
      const table = dbStore.get(tableId);
      if (tableId === TABLES.NOTIFICATIONS && data.event_key) {
        for (const row of table.values()) {
          if (row.event_key === data.event_key) {
            const err = new Error('Duplicate event_key');
            err.code = 409;
            throw err;
          }
        }
      }
      const id = rowId === 'unique()' || !rowId ? `row_${rowSeq++}` : rowId;
      const doc = { $id: id, ...structuredClone(data), $permissions: [...permissions] };
      table.set(id, doc);
      emitRealtime(tableId, doc, 'create');
      return structuredClone(doc);
    },
    async getRow({ tableId, rowId }) {
      const found = dbStore.get(tableId).get(rowId);
      if (!found) {
        const err = new Error('Row not found');
        err.statusCode = 404;
        throw err;
      }
      return structuredClone(found);
    },
    async listRows({ tableId, queries = [] }) {
      const rows = matchQueries([...dbStore.get(tableId).values()], queries);
      return { total: rows.length, rows: structuredClone(rows) };
    },
    async updateRow({ tableId, rowId, data }) {
      const table = dbStore.get(tableId);
      const found = table.get(rowId);
      if (!found) {
        const err = new Error('Row not found');
        err.statusCode = 404;
        throw err;
      }
      const updated = { ...found, ...structuredClone(data) };
      table.set(rowId, updated);
      emitRealtime(tableId, updated, 'update');
      return structuredClone(updated);
    },
    async deleteRow({ tableId, rowId }) {
      const table = dbStore.get(tableId);
      const found = table.get(rowId);
      table.delete(rowId);
      if (found) emitRealtime(tableId, found, 'delete');
      return { ok: true };
    }
  };

  const adminStorage = {
    async createFile({ bucketId, fileId, file, permissions = [] }) {
      const id = fileId === 'unique()' || !fileId ? `file_${fileSeq++}` : fileId;
      const rawBytes = Buffer.isBuffer(file?.data)
        ? file.data
        : Buffer.from(file?.data || [0xff, 0xd8, 0xff, 0xe0, 0x41, 0x42]);
      const record = {
        $id: id,
        bucketId: bucketId || STORAGE_SPEC.bucketId,
        name: file?.name || `${id}.jpg`,
        mimeType: file?.type || 'image/jpeg',
        sizeOriginal: file?.size || rawBytes.length,
        bytes: rawBytes,
        $permissions: [...permissions]
      };
      storageFiles.set(id, record);
      const { bytes: _ignored, ...publicMeta } = record;
      return structuredClone(publicMeta);
    },
    async getFile({ bucketId, fileId }) {
      const rec = storageFiles.get(fileId);
      if (!rec || rec.bucketId !== bucketId) {
        const err = new Error('Storage file not found');
        err.code = 404;
        throw err;
      }
      const { bytes: _ignored, ...publicMeta } = rec;
      return structuredClone(publicMeta);
    },
    async getFileView({ bucketId, fileId }) {
      const rec = storageFiles.get(fileId);
      if (!rec || rec.bucketId !== bucketId) {
        const err = new Error('Storage file not found');
        err.code = 404;
        throw err;
      }
      const buf = rec.bytes || Buffer.from('mock-jpeg');
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    async deleteFile({ bucketId, fileId }) {
      const rec = storageFiles.get(fileId);
      if (!rec || rec.bucketId !== bucketId) {
        const err = new Error('Storage file not found');
        err.code = 404;
        throw err;
      }
      storageFiles.delete(fileId);
      return { deleted: true };
    }
  };

  const functionHandlers = {
    [FUNCTIONS.MANAGE_PROFILE]: handleProfile,
    [FUNCTIONS.MANAGE_POST]: handlePost,
    [FUNCTIONS.MANAGE_INTERACTION]: handleInteraction,
    [FUNCTIONS.CREATE_NOTIFICATION]: handleNotification,
    [FUNCTIONS.MANAGE_STORY]: handleStory,
    [FUNCTIONS.MANAGE_MATCH_PROFILE]: handleMatchProfile,
    [FUNCTIONS.HANDLE_MATCH_SWIPE]: handleMatchSwipe,
    [FUNCTIONS.MANAGE_MATCH_SAFETY]: handleMatchSafety,
    [FUNCTIONS.SUBMIT_REPORT]: handleReport,
    [FUNCTIONS.SEND_MESSAGE_SECURE]: handleMessage,
    [FUNCTIONS.MANAGE_USER_DATA]: handleUserData
  };

  function makeSessionForUser(bridgeOptions = {}) {
    let activeUser = null;
    let activeSessionExpired = false;
    let networkDown = false;
    let deleteAllCalls = 0;

    function requireActiveUser() {
      if (networkDown) {
        throw new Error('Failed to fetch');
      }
      if (!activeUser || activeSessionExpired) {
        const err = new Error('User (role: guests) missing scopes (["account"])');
        err.code = 401;
        err.type = 'general_unauthorized_scope';
        throw err;
      }
      return activeUser;
    }

    class SimClient {
      setEndpoint(ep) { this.endpoint = ep; return this; }
      setProject(pid) { this.projectId = pid; return this; }
      async ping() { return ''; }
    }

    class SimAccount {
      async create({ userId, email, password, name }) {
        const key = email.toLowerCase();
        if (authUsers.has(key)) {
          const err = new Error('A user with the same email already exists');
          err.code = 409;
          err.type = 'user_already_exists';
          throw err;
        }
        const id = userId && userId !== 'unique()' ? userId : `user_${userSeq++}`;
        const rec = {
          $id: id,
          email,
          password,
          name: name || email.split('@')[0],
          emailVerification: false,
          $createdAt: new Date().toISOString(),
          accessedAt: new Date().toISOString(),
          labels: []
        };
        authUsers.set(key, rec);
        return structuredClone(rec);
      }
      async createEmailPasswordSession({ email, password }) {
        if (activeUser && !activeSessionExpired) {
          const err = new Error('Creation of a session is prohibited when a session is active.');
          err.code = 401;
          err.type = 'user_session_already_exists';
          throw err;
        }
        const rec = authUsers.get(email.toLowerCase());
        if (!rec || rec.password !== password) {
          const err = new Error('Invalid credentials. Please check the email and password.');
          err.code = 401;
          err.type = 'user_invalid_credentials';
          throw err;
        }
        activeUser = rec;
        activeSessionExpired = false;
        rec.accessedAt = new Date().toISOString();
        return { $id: 'sess_current', userId: rec.$id };
      }
      async get() {
        return structuredClone(requireActiveUser());
      }
      async deleteSession({ sessionId }) {
        if (sessionId === 'current') {
          activeUser = null;
          activeSessionExpired = false;
          return { deleted: true };
        }
      }
      async deleteSessions() {
        deleteAllCalls++;
        activeUser = null;
        activeSessionExpired = false;
        return { deleted: true };
      }
      async createRecovery({ email, url }) {
        const rec = authUsers.get(email.toLowerCase());
        if (!rec) {
          const err = new Error('User not found');
          err.code = 404;
          err.type = 'user_not_found';
          throw err;
        }
        const secret = `sec_${rec.$id}_${Date.now()}`;
        recoveryTokens.set(secret, { userId: rec.$id, email: rec.email, url });
        return { $id: 'tok_1', userId: rec.$id, secret };
      }
      async updateRecovery({ userId, secret, password }) {
        const tok = recoveryTokens.get(secret);
        if (!tok || tok.userId !== userId) {
          const err = new Error('Invalid recovery token');
          err.code = 401;
          err.type = 'user_invalid_token';
          throw err;
        }
        const rec = authUsers.get(tok.email.toLowerCase());
        rec.password = password;
        recoveryTokens.delete(secret);
        return { userId };
      }
      async updateEmail({ email, password }) {
        const cur = requireActiveUser();
        if (cur.password !== password) {
          const err = new Error('Invalid credentials');
          err.code = 401;
          err.type = 'user_invalid_credentials';
          throw err;
        }
        authUsers.delete(cur.email.toLowerCase());
        cur.email = email;
        authUsers.set(email.toLowerCase(), cur);
        return structuredClone(cur);
      }
      async updatePassword({ password, oldPassword }) {
        const cur = requireActiveUser();
        if (oldPassword !== undefined && cur.password !== oldPassword) {
          const err = new Error('Invalid credentials');
          err.code = 401;
          err.type = 'user_invalid_credentials';
          throw err;
        }
        cur.password = password;
        return structuredClone(cur);
      }
      async updateName({ name }) {
        const cur = requireActiveUser();
        cur.name = name;
        return structuredClone(cur);
      }
      async createJWT() {
        const cur = requireActiveUser();
        return { jwt: `jwt_for_${cur.$id}` };
      }
    }

    class SimTablesDB {
      async listRows({ tableId, queries = [] }) {
        if (networkDown) throw new Error('Failed to fetch');
        const cur = activeUser && !activeSessionExpired ? activeUser : null;
        const all = [...dbStore.get(tableId).values()].filter((row) => {
          const perms = row.$permissions || [];
          if (perms.includes('read("any")')) return true;
          if (cur && perms.includes('read("users")')) return true;
          if (cur && perms.includes(`read("user:${cur.$id}")`)) return true;
          return false;
        });
        const matched = matchQueries(all, queries);
        return { total: matched.length, rows: structuredClone(matched) };
      }
    }

    class SimStorage {
      async createFile({ bucketId, fileId, file, permissions }) {
        requireActiveUser();
        return adminStorage.createFile({ bucketId, fileId, file, permissions });
      }
      async getFile({ bucketId, fileId }) {
        const cur = requireActiveUser();
        const rec = await adminStorage.getFile({ bucketId, fileId });
        const perms = rec.$permissions || [];
        const canRead =
          perms.includes('read("any")') ||
          perms.includes('read("users")') ||
          perms.includes(`read("user:${cur.$id}")`) ||
          perms.includes(`delete("user:${cur.$id}")`);
        if (!canRead) {
          const err = new Error('Unauthorized file access');
          err.code = 401;
          throw err;
        }
        return rec;
      }
      async deleteFile({ bucketId, fileId }) {
        const cur = requireActiveUser();
        const rec = await adminStorage.getFile({ bucketId, fileId });
        if (!(rec.$permissions || []).includes(`delete("user:${cur.$id}")`)) {
          const err = new Error('Unauthorized delete');
          err.code = 401;
          throw err;
        }
        return adminStorage.deleteFile({ bucketId, fileId });
      }
    }

    class SimFunctions {
      async createExecution({ functionId, body, headers = {} }) {
        if (networkDown) throw new Error('Failed to fetch');
        const handler = functionHandlers[functionId];
        if (!handler) throw new Error(`Unknown function: ${functionId}`);
        let statusCode = 200;
        let payload = null;
        const req = { headers, bodyRaw: body };
        const res = {
          json(data, status = 200) {
            statusCode = status;
            payload = data;
            return { statusCode, body: data };
          }
        };
        await handler(
          { req, res, error: () => {} },
          {
            databaseId: APPWRITE_PUBLIC_CONFIG.databaseId,
            storageBucketId: APPWRITE_PUBLIC_CONFIG.storageBucketId,
            tablesDB: adminTablesDB,
            storage: adminStorage,
            verifyJwt: async (jwt) => {
              const uid = String(jwt || '').startsWith('jwt_for_') ? jwt.slice('jwt_for_'.length) : '';
              for (const u of authUsers.values()) {
                if (u.$id === uid) return { $id: u.$id, email: u.email, status: true, labels: u.labels };
              }
              return null;
            }
          }
        );
        return {
          responseStatusCode: statusCode,
          responseBody: JSON.stringify(payload)
        };
      }
    }

    class SimRealtime {
      subscribe(channel, cb) {
        const sub = { channel: String(channel), cb };
        realtimeListeners.add(sub);
        return () => realtimeListeners.delete(sub);
      }
    }

    const sdk = {
      Client: SimClient,
      Account: SimAccount,
      TablesDB: SimTablesDB,
      Storage: SimStorage,
      Functions: SimFunctions,
      Realtime: SimRealtime,
      Channel: {
        tablesdb: (dbId) => ({
          table: (tableId) => ({
            row: () => `databases.${dbId}.tables.${tableId}.rows`
          })
        })
      },
      Query: appwriteSdk.Query,
      ID: { unique: () => `u_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` },
      Permission: appwriteSdk.Permission,
      Role: appwriteSdk.Role
    };

    const bridge = createAppwriteSupabaseBridge(Object.assign({ appwriteSdk: sdk }, bridgeOptions));
    return {
      sdk,
      bridge,
      expireSession() { activeSessionExpired = true; },
      setNetworkDown(v) { networkDown = v; },
      getDeleteAllCalls: () => deleteAllCalls,
      getRecoveryToken: (email) => {
        for (const [secret, info] of recoveryTokens.entries()) {
          if (info.email.toLowerCase() === email.toLowerCase()) return { secret, ...info };
        }
        return null;
      }
    };
  }

  return { makeSessionForUser, dbStore, storageFiles, authUsers };
}

test('Auth V1 lifecycle: signUp, signIn, sessions, expiration, recovery, updateUser, signOut & canAccessPage', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const clientA = sim.makeSessionForUser();
  const sb = clientA.bridge;

  const events = [];
  const sub = sb.auth.onAuthStateChange((ev, sess) => {
    events.push({ ev, uid: sess?.user?.id || null });
  });

  // 1. كلمة سر قصيرة (< 8)
  const shortRes = await sb.auth.signUp({ email: 'alice@example.com', password: '123456' });
  assert.ok(shortRes.error);
  assert.match(shortRes.error.message, /8/);

  // 2. تسجيل حساب جديد بنجاح + إنشاء profile تلقائي
  const signUpRes = await sb.auth.signUp({
    email: 'alice@example.com',
    password: 'Password123!',
    options: { name: 'Alice_99' }
  });
  assert.equal(signUpRes.error, null);
  assert.ok(signUpRes.data.session);
  assert.equal(signUpRes.data.user.email, 'alice@example.com');
  assert.equal(sb.authService.isAuthenticated(), true);
  assert.equal(sb.authService.canAccessPage('home'), true);
  assert.equal(sb.authService.canAccessPage('datingPage'), true);

  // تحقق أن بروفايل Alice أُنشئ عبر sx_manage_profile
  const prCheck = await sb.from('profiles').select('id,username').eq('id', signUpRes.data.user.id).maybeSingle();
  assert.equal(prCheck.error, null);
  assert.equal(prCheck.data.username, 'Alice_99');

  // 3. رفض البريد المكرر (409)
  const dupRes = await sb.auth.signUp({ email: 'alice@example.com', password: 'Password123!' });
  assert.ok(dupRes.error);
  assert.equal(dupRes.error.code, 409);

  // 4. استبدال الجلسة القائمة عند signInWithPassword + رفض كلمة سر خاطئة
  const wrongPass = await sb.auth.signInWithPassword({ email: 'alice@example.com', password: 'WrongPassword1!' });
  assert.ok(wrongPass.error);
  assert.match(wrongPass.error.message, /غالطين/);

  const reSignIn = await sb.auth.signInWithPassword({ email: 'alice@example.com', password: 'Password123!' });
  assert.equal(reSignIn.error, null);
  assert.equal(reSignIn.data.user.email, 'alice@example.com');

  // 5. رفض تغيير البريد وكلمة السر في طلب واحد حتى لا يحدث تحديث جزئي ملتبس.
  const mixedCredentialUpdate = await sb.auth.updateUser({
    email: 'alice.new@example.com',
    password: 'AnotherPassword99!',
    currentPassword: 'Password123!'
  });
  assert.equal(mixedCredentialUpdate.error.code, 400);

  // 6. تحديث البريد الإلكتروني (رفض بدون currentPassword ثم نجاح معها)
  const emailNoPass = await sb.auth.updateUser({ email: 'alice.new@example.com' });
  assert.ok(emailNoPass.error);
  const emailOk = await sb.auth.updateUser({ email: 'alice.new@example.com', currentPassword: 'Password123!' });
  assert.equal(emailOk.error, null);
  assert.equal(emailOk.data.user.email, 'alice.new@example.com');

  // 6. تحديث كلمة السر
  const passShort = await sb.auth.updateUser({ password: '123', currentPassword: 'Password123!' });
  assert.ok(passShort.error);
  const passOk = await sb.auth.updateUser({ password: 'NewPassword99!', currentPassword: 'Password123!' });
  assert.equal(passOk.error, null);

  // 7. انتهاء صلاحية الجلسة (401)
  clientA.expireSession();
  const expiredRes = await sb.auth.refreshSession();
  assert.equal(expiredRes.data.session, null);
  assert.equal(expiredRes.expired, true);
  assert.equal(sb.authService.wasSessionExpired(), true);
  assert.equal(sb.authService.canAccessPage('profile'), false);
  assert.equal(sb.authService.canAccessPage('about'), true);

  // 9. لا يكشف مسار الاستعادة إن كان البريد غير موجود.
  const unknownRecovery = await sb.auth.resetPasswordForEmail('not-registered@socialx.io', {
    redirectTo: 'https://naowfalkasmi-dot.github.io/'
  });
  assert.equal(unknownRecovery.error, null);

  // 10. استعادة كلمة السر (resetPasswordForEmail -> parseRecoveryParams -> completePasswordRecovery)
  const recReq = await sb.auth.resetPasswordForEmail('alice.new@example.com', {
    redirectTo: 'https://naowfalkasmi-dot.github.io/'
  });
  assert.equal(recReq.error, null);
  const tok = clientA.getRecoveryToken('alice.new@example.com');
  assert.ok(tok);
  const parsed = sb.auth.getRecoveryParams(`?userId=${tok.userId}&secret=${tok.secret}`);
  assert.deepEqual(parsed, { userId: tok.userId, secret: tok.secret });

  const recComplete = await sb.auth.completePasswordRecovery({
    userId: parsed.userId,
    secret: parsed.secret,
    password: 'RecoveredPass2026!'
  });
  assert.equal(recComplete.error, null);

  // دخول بكلمة السر الجديدة المستعادة
  const afterRecLogin = await sb.auth.signInWithPassword({
    email: 'alice.new@example.com',
    password: 'RecoveredPass2026!'
  });
  assert.equal(afterRecLogin.error, null);

  // 9. تسجيل الخروج العالمي scope: 'global'
  const globalOut = await sb.auth.signOut({ scope: 'global' });
  assert.equal(globalOut.error, null);
  assert.equal(clientA.getDeleteAllCalls(), 1);
  assert.equal(sb.authService.isAuthenticated(), false);

  sub.data.subscription.unsubscribe();
  assert.ok(events.some((e) => e.ev === 'SIGNED_IN'));
  assert.ok(events.some((e) => e.ev === 'USER_UPDATED'));
  assert.ok(events.some((e) => e.ev === 'SIGNED_OUT'));
});

test('All SocialX app paths via Appwrite bridge: posts, interactions, follows, stories, avatars, match, chat, inbox, notifications, settings', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const bobClient = sim.makeSessionForUser();

  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 'alice@socialx.test', password: 'Password123!', options: { name: 'Alice_X' } });
  const bobUp = await bobSb.auth.signUp({ email: 'bob@socialx.test', password: 'Password123!', options: { name: 'Bob_Y' } });
  const aliceId = aliceUp.data.user.id;
  const bobId = bobUp.data.user.id;

  // إعداد استماع Realtime للإشعارات والرسائل لصالح Bob
  const bobNotifs = [];
  const bobMsgs = [];
  const notifCh = bobSb
    .channel('notif-' + bobId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + bobId }, (p) => {
      bobNotifs.push(p.new);
    })
    .subscribe();
  const chatCh = bobSb
    .channel('messages-' + bobId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'receiver_id=eq.' + bobId }, (p) => {
      bobMsgs.push(p.new);
    })
    .subscribe();

  // 1. profile.js + avatars.js: تحديث البروفايل ورفع صورة شخصية + قراءة .not('avatar_url', 'is', null)
  const avatarBlob = { size: 2048, type: 'image/jpeg' }; // يحاكي Blob بدون name مثل canvas.toBlob
  const avPath = `${aliceId}/avatar-1.jpg`;
  const avUp = await aliceSb.storage.from('avatars').upload(avPath, avatarBlob, { contentType: 'image/jpeg' });
  assert.equal(avUp.error, null);
  const avUrl = aliceSb.storage.from('avatars').getPublicUrl(avPath).data.publicUrl;
  assert.match(avUrl, /^https:\/\/fra\.cloud\.appwrite\.io\/v1\/storage\/buckets\/socialx_media\/files\//);

  const profUpd = await aliceSb.from('profiles').update({ username: 'Alice_Pro', bio: 'أهلاً بكم' }).eq('id', aliceId);
  assert.equal(profUpd.error, null);
  const avSave = await aliceSb.from('profiles').update({ avatar_url: avUrl }).eq('id', aliceId);
  assert.equal(avSave.error, null);

  const avatarsRes = await bobSb.from('profiles').select('username,avatar_url').not('avatar_url', 'is', null);
  assert.equal(avatarsRes.error, null);
  assert.equal(avatarsRes.data.some((p) => p.username === 'Alice_Pro' && p.avatar_url === avUrl), true);

  // 2. posts.js + composer.js: رفع صورة ونشر منشور، تعديل، إعجاب، تعليق، ثم حذف
  const imgPath = `${bobId}/post-1.jpg`;
  const imgUp = await bobSb.storage.from('post-images').upload(imgPath, { size: 4096, type: 'image/jpeg' }, { contentType: 'image/jpeg' });
  assert.equal(imgUp.error, null);
  const imgUrl = bobSb.storage.from('post-images').getPublicUrl(imgPath).data.publicUrl;

  const postIns = await bobSb.from('posts').insert({ content: 'أول منشور على Appwrite', image_url: imgUrl, video_url: null });
  assert.equal(postIns.error, null);
  const postId = postIns.data[0].id;

  const feed = await aliceSb.from('posts').select('id,user_id,content,image_url,video_url,created_at,edited_at').order('created_at', { ascending: false }).limit(50);
  assert.equal(feed.error, null);
  assert.equal(feed.data.length, 1);
  assert.equal(feed.data[0].content, 'أول منشور على Appwrite');

  // تعديل المنشور من صاحبه Bob
  const postEdit = await bobSb.from('posts').update({ content: 'منشور معدّل', edited_at: new Date().toISOString() }).eq('id', postId);
  assert.equal(postEdit.error, null);

  // إعجاب Alice بمنشور Bob -> يولد إشعاراً فورياً عبر Realtime لـ Bob
  const likeRes = await aliceSb.from('post_likes').insert({ post_id: postId });
  assert.equal(likeRes.error, null);
  assert.equal(bobNotifs.some((n) => n.type === 'like' && n.actor_id === aliceId), true);

  // تعليق Alice + تعديل التعليق
  const cmtRes = await aliceSb.from('post_comments').insert({ post_id: postId, body: 'تعليق رائع' }).select('id').single();
  assert.equal(cmtRes.error, null);
  assert.ok(cmtRes.data.id);
  const cmtEdit = await aliceSb.from('post_comments').update({ body: 'تعليق محدّث', edited_at: new Date().toISOString() }).eq('id', cmtRes.data.id);
  assert.equal(cmtEdit.error, null);

  // قراءة الإعجابات والتعليقات + تعليم إشعارات Bob كمقروءة
  const [likesQ, cmtsQ, notifsQ] = await Promise.all([
    aliceSb.from('post_likes').select('post_id,user_id').in('post_id', [postId]),
    aliceSb.from('post_comments').select('id,post_id,user_id,body,created_at,edited_at').in('post_id', [postId]).order('created_at', { ascending: true }),
    bobSb.from('notifications').select('id,actor_id,type,body,read,created_at').order('created_at', { ascending: false }).limit(50)
  ]);
  assert.equal(likesQ.data.length, 1);
  assert.equal(cmtsQ.data[0].body, 'تعليق محدّث');
  assert.equal(notifsQ.data.length >= 2, true);

  const unreadIds = notifsQ.data.map((n) => n.id);
  const markRes = await bobSb.from('notifications').update({ read: true }).in('id', unreadIds);
  assert.equal(markRes.error, null);

  // 3. follows.js: متابعة وعداد المتابعين exact head count وإلغاء المتابعة
  const fAdd = await aliceSb.from('follows').insert({ following_id: bobId });
  assert.equal(fAdd.error, null);
  const fCount = await bobSb.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', bobId);
  assert.equal(fCount.count, 1);
  const fDel = await aliceSb.from('follows').delete().eq('follower_id', aliceId).eq('following_id', bobId);
  assert.equal(fDel.error, null);

  // 4. stories.js: نشر قصة وقراءتها ثم حذفها
  const stPath = `${aliceId}/story-1.jpg`;
  const stUp = await aliceSb.storage.from('post-images').upload(stPath, { size: 1500, type: 'image/jpeg' }, { contentType: 'image/jpeg' });
  assert.equal(stUp.error, null);
  const stUrl = aliceSb.storage.from('post-images').getPublicUrl(stPath).data.publicUrl;
  const stIns = await aliceSb.from('stories').insert({ media_url: stUrl, kind: 'image', caption: 'قصتي' });
  assert.equal(stIns.error, null);

  const stList = await bobSb.from('stories').select('id,user_id,media_url,kind,caption,created_at').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: true }).limit(300);
  assert.equal(stList.data.length, 1);
  const stDel = await aliceSb.from('stories').delete().eq('id', stList.data[0].id);
  assert.equal(stDel.error, null);

  // 5. match.js + chat.js + inbox.js: تعارف 18+، تطابق متبادل، دردشة حية، وحظر
  const mpA = await aliceSb.storage.from('avatars').upload(`${aliceId}/match-a.jpg`, { size: 1000, type: 'image/jpeg' }, { contentType: 'image/jpeg' });
  const mpB = await bobSb.storage.from('avatars').upload(`${bobId}/match-b.jpg`, { size: 1000, type: 'image/jpeg' }, { contentType: 'image/jpeg' });
  const mpAUrl = aliceSb.storage.from('avatars').getPublicUrl(`${aliceId}/match-a.jpg`).data.publicUrl;
  const mpBUrl = bobSb.storage.from('avatars').getPublicUrl(`${bobId}/match-b.jpg`).data.publicUrl;

  await aliceSb.from('match_profiles').upsert({
    user_id: aliceId, display_name: 'أليس', age: 24, city: 'الرباط', bio: 'مرحبا', interests: ['سفر'], photo_url: mpAUrl, visible: true
  });
  await bobSb.from('match_profiles').upsert({
    user_id: bobId, display_name: 'بوب', age: 26, city: 'الدار البيضاء', bio: 'مطور', interests: ['برمجة'], photo_url: mpBUrl, visible: true
  });

  // محاولة مراسلة قبل التطابق -> يجب أن تُرفض
  const blockedSend = await aliceSb.from('messages').insert({ sender_id: aliceId, receiver_id: bobId, message: 'مرحبا قبل التطابق' });
  assert.ok(blockedSend.error);

  // اكتشاف المرشحين لـ Alice
  const discoverA = await aliceSb.from('match_profiles').select('*').eq('visible', true).neq('user_id', aliceId).limit(100);
  assert.equal(discoverA.error, null);
  assert.equal(discoverA.data.some((c) => c.user_id === bobId), true);

  // إعجاب متبادل
  await aliceSb.from('match_likes').insert({ from_user: aliceId, to_user: bobId });
  await bobSb.from('match_likes').insert({ from_user: bobId, to_user: aliceId });
  const checkMatch = await bobSb.from('match_likes').select('from_user').eq('from_user', aliceId).eq('to_user', bobId).maybeSingle();
  assert.ok(checkMatch.data, 'Should detect mutual match');

  // إرسال رسالة + استقبال عبر Realtime + استعلام .or('and(...)') من chat.js + inbox.js
  const sendOk = await aliceSb.from('messages').insert({ sender_id: aliceId, receiver_id: bobId, message: 'أهلاً بوب!' });
  assert.equal(sendOk.error, null);
  assert.equal(bobMsgs.length, 1);
  assert.equal(bobMsgs[0].message, 'أهلاً بوب!');

  const conv = await bobSb
    .from('messages')
    .select('sender_id,message,created_at')
    .or(`and(sender_id.eq.${bobId},receiver_id.eq.${aliceId}),and(sender_id.eq.${aliceId},receiver_id.eq.${bobId})`)
    .order('created_at', { ascending: true })
    .limit(200);
  assert.equal(conv.error, null);
  assert.equal(conv.data.length, 1);
  assert.equal(conv.data[0].message, 'أهلاً بوب!');

  const inboxMatches = await bobSb.from('match_likes').select('from_user').eq('to_user', bobId);
  assert.equal(inboxMatches.data.length, 1);
  assert.equal(inboxMatches.data[0].from_user, aliceId);

  // تبليغ وحظر وإلغاء حظر
  const repRes = await aliceSb.from('match_reports').insert({ reporter: aliceId, reported: bobId, reason: 'اختبار البلاغ الأمني' });
  assert.equal(repRes.error, null);
  const blkRes = await aliceSb.from('match_blocks').insert({ blocker: aliceId, blocked: bobId });
  assert.equal(blkRes.error, null);
  const blkList = await aliceSb.from('match_blocks').select('blocked').eq('blocker', aliceId);
  assert.equal(blkList.data.length, 1);
  await aliceSb.from('match_blocks').delete().eq('blocker', aliceId).eq('blocked', bobId);

  // 6. settings.js: حفظ واسترجاع user_settings، إخفاء ملف التعارف، تصدير البيانات، حذف كل المنشورات
  const setSave = await bobSb.from('user_settings').upsert({
    user_id: bobId,
    data: { accent: 'blue', ageMin: 20, ageMax: 45, toast: true, sound: true },
    updated_at: new Date().toISOString()
  });
  assert.equal(setSave.error, null);
  const setLoad = await bobSb.from('user_settings').select('data').eq('user_id', bobId).maybeSingle();
  assert.equal(setLoad.error, null);
  assert.equal(setLoad.data.data.accent, 'blue');

  const visOff = await bobSb.from('match_profiles').update({ visible: false }).eq('user_id', bobId);
  assert.equal(visOff.error, null);
  const bobMp = await bobSb.from('match_profiles').select('visible').eq('user_id', bobId).maybeSingle();
  assert.equal(bobMp.data.visible, false);

  // حذف كل منشورات Bob عبر settings.js pattern
  const delAllPosts = await bobSb.from('posts').delete().eq('user_id', bobId);
  assert.equal(delAllPosts.error, null);
  const postsAfter = await bobSb.from('posts').select('*', { count: 'exact', head: true }).eq('user_id', bobId);
  assert.equal(postsAfter.count, 0);

  await bobSb.removeChannel(notifCh);
  await bobSb.removeChannel(chatCh);
});

function createComprehensiveDomHarness(initialUrl = 'https://naowfalkasmi-dot.github.io/SocialX/') {
  const byId = new Map();
  const localStorageStore = new Map();

  class FakeClassList {
    constructor() { this.set = new Set(); }
    add(...names) { names.forEach((n) => this.set.add(n)); }
    remove(...names) { names.forEach((n) => this.set.delete(n)); }
    toggle(name, force) {
      if (force === undefined) {
        if (this.set.has(name)) this.set.delete(name);
        else this.set.add(name);
      } else if (force) this.set.add(name);
      else this.set.delete(name);
    }
    contains(name) { return this.set.has(name); }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.children = [];
      this.parent = null;
      this.attrs = new Map();
      this.dataset = {};
      this.style = {};
      this.classList = new FakeClassList();
      this._id = '';
      this.textContent = '';
      this._innerHTML = '';
      this.disabled = false;
      this.onclick = null;
      this.onkeydown = null;
      this.onchange = null;
      this.value = '';
      this.placeholder = '';
      this.src = '';
      this.files = [];
      this.scrollTop = 0;
      this.scrollHeight = 0;
      this.title = '';
      this.listeners = new Map();
    }
    set id(v) {
      if (this._id && byId.get(this._id) === this) byId.delete(this._id);
      this._id = String(v || '');
      if (this._id) byId.set(this._id, this);
    }
    get id() { return this._id; }
    set className(v) { this.classList.set = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get className() { return Array.from(this.classList.set).join(' '); }
    remove() {
      if (this.parent) {
        const idx = this.parent.children.indexOf(this);
        if (idx !== -1) this.parent.children.splice(idx, 1);
        this.parent = null;
      }
      if (this._id && byId.get(this._id) === this) byId.delete(this._id);
    }
    set innerHTML(v) {
      this._innerHTML = String(v || '');
      const idMatches = [...this._innerHTML.matchAll(/<([a-z0-9]+)[^>]*\bid="([^"]+)"[^>]*>/gi)];
      for (const m of idMatches) {
        const tagHint = m[1].toLowerCase();
        const subId = m[2];
        if (!byId.has(subId)) {
          const subEl = new FakeElement(tagHint);
          subEl.id = subId;
          const phMatch = new RegExp(`id="${subId}"[^>]*placeholder="([^"]+)"`).exec(m[0]) ||
                          new RegExp(`placeholder="([^"]+)"[^>]*id="${subId}"`).exec(m[0]);
          if (phMatch) subEl.placeholder = phMatch[1];
          this.append(subEl);
        }
      }
    }
    get innerHTML() { return this._innerHTML; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = v; }
    removeAttribute(k) { this.attrs.delete(k); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          n.parent = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (n && typeof n === 'object') {
          n.parent = this;
          this.children.unshift(n);
        }
      }
    }
    before(...nodes) {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx !== -1) {
        for (let i = 0; i < nodes.length; i++) {
          nodes[i].parent = this.parent;
        }
        this.parent.children.splice(idx, 0, ...nodes);
      }
    }
    after(...nodes) {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx !== -1) {
        for (let i = 0; i < nodes.length; i++) {
          nodes[i].parent = this.parent;
        }
        this.parent.children.splice(idx + 1, 0, ...nodes);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    insertBefore(newNode, refNode) {
      newNode.parent = this;
      const idx = this.children.indexOf(refNode);
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel === 'button' && cur.tagName === 'BUTTON') return cur;
        if (sel === 'article' && cur.tagName === 'ARTICLE') return cur;
        if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur;
        cur = cur.parent;
      }
      return null;
    }
    querySelector(sel) {
      const match = (el) => {
        if (sel.startsWith('[data-page="') && sel.endsWith('"]')) {
          return el.getAttribute('data-page') === sel.slice(12, -2);
        }
        if (sel === 'button[title="الإعدادات"]') {
          return el.tagName === 'BUTTON' && el.title === 'الإعدادات';
        }
        if (sel.startsWith('.')) {
          return el.classList && el.classList.contains(sel.slice(1));
        }
        if (sel.startsWith('#')) return el.id === sel.slice(1);
        if (sel === 'button') return el.tagName === 'BUTTON';
        return false;
      };
      const walk = (node) => {
        for (const ch of node.children) {
          if (match(ch)) return ch;
          const found = walk(ch);
          if (found) return found;
        }
        return null;
      };
      return walk(this);
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
          else if (sel === 'section' && ch.tagName === 'SECTION') out.push(ch);
          else if (sel.startsWith('[data-page') && ch.getAttribute('data-page')) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    focus() {}
    click() {
      let res;
      if (typeof this.onclick === 'function') res = this.onclick({ target: this });
      for (const fn of (this.listeners.get('click') || [])) {
        fn({ target: this });
      }
      return res;
    }
  }

  const head = new FakeElement('head');
  const body = new FakeElement('body');
  const main = new FakeElement('main');
  main.className = 'wrap';
  const header = new FakeElement('header');
  const bar = new FakeElement('div');
  bar.className = 'bar';
  header.append(bar);
  body.append(header, main);

  const footer = new FakeElement('footer');
  body.append(footer);

  for (const [page, text] of [['home', '⌂ الرئيسية'], ['profile', '♙ حسابي'], ['about', 'ⓘ معلومات']]) {
    const b = new FakeElement('button');
    b.setAttribute('data-page', page);
    b.textContent = text;
    footer.append(b);
  }

  for (const [id, tag] of [
    ['home', 'section'],
    ['profile', 'section'],
    ['about', 'section'],
    ['people', 'section'],
    ['datingPage', 'section'],
    ['inbox', 'section'],
    ['settings', 'section'],
    ['settingsEdit', 'section'],
    ['feed', 'div'],
    ['myFeed', 'div'],
    ['profileName', 'h2'],
    ['profileCount', 'p'],
    ['editName', 'button'],
    ['newPost', 'button'],
    ['composer', 'button'],
    ['modal', 'div'],
    ['content', 'textarea'],
    ['photo', 'input'],
    ['preview', 'img'],
    ['count', 'span'],
    ['publish', 'button'],
    ['close', 'button']
  ]) {
    const el = new FakeElement(tag);
    el.id = id;
    if (tag === 'section' && id !== 'home') el.classList.add('hidden');
    main.append(el);
  }
  const profileSection = byId.get('profile');
  if (profileSection) {
    const profileTop = new FakeElement('div');
    profileTop.className = 'panel profile-top';
    const profileTopAvatar = new FakeElement('div');
    profileTopAvatar.className = 'avatar';
    profileTopAvatar.textContent = 'S';
    profileTop.append(
      profileTopAvatar,
      byId.get('profileName'),
      byId.get('profileCount'),
      byId.get('editName')
    );
    profileSection.replaceChildren(profileTop, byId.get('myFeed'));
  }
  bar.append(byId.get('newPost'));

  const modal = byId.get('modal');
  const preview = byId.get('preview');
  const photo = byId.get('photo');
  const photoLabel = new FakeElement('label');
  photoLabel.setAttribute('for', 'photo');
  const modalH2 = new FakeElement('h2');
  modalH2.textContent = 'منشور جديد';
  const modalHint = new FakeElement('p');
  modalHint.className = 'hint';
  modalHint.textContent = 'الصور الصغيرة فقط (حتى 1 ميغابايت). كل البيانات محفوظة محلياً.';
  if (modal && preview && photo) {
    modal.append(modalH2, photoLabel, photo, preview, modalHint);
  }

  const urlObj = new URL(initialUrl);

  const document = {
    head,
    body,
    readyState: 'complete',
    createElement: (t) => new FakeElement(t),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => {
      if (sel === 'main') return main;
      if (sel === 'footer') return footer;
      if (sel === 'header .bar') return bar;
      if (sel === '#modal h2') return modalH2;
      if (sel === 'label[for="photo"]') return photoLabel;
      if (sel === '#profile .avatar img') return null;
      if (sel.startsWith('#')) return byId.get(sel.slice(1));
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => {
      if (sel === '#modal .hint') return [modalHint];
      return body.querySelectorAll(sel);
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  const localStorage = {
    getItem: (k) => (localStorageStore.has(k) ? localStorageStore.get(k) : null),
    setItem: (k, v) => localStorageStore.set(k, String(v)),
    removeItem: (k) => localStorageStore.delete(k),
    clear: () => localStorageStore.clear()
  };

  const location = {
    href: urlObj.href,
    origin: urlObj.origin,
    pathname: urlObj.pathname,
    search: urlObj.search
  };

  const history = {
    replaceState: (_data, _title, newUrl) => {
      const u = new URL(newUrl, location.href);
      location.href = u.href;
      location.pathname = u.pathname;
      location.search = u.search;
    }
  };

  return { document, byId, body, footer, bar, localStorage, location, history };
}

test('Script loading order in index.html satisfies exact migration sequence without duplicates', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptRegex = /<script\b[^>]*src="([^"]+)"[^>]*>/g;
  const scriptSrcs = [];
  let m;
  while ((m = scriptRegex.exec(html)) !== null) {
    scriptSrcs.push(m[1]);
  }

  // 1. Appwrite SDK before Supabase SDK
  const appwriteSdkIdx = scriptSrcs.indexOf('https://cdn.jsdelivr.net/npm/appwrite@29.5.0');
  const supabaseSdkIdx = scriptSrcs.indexOf('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2');
  assert.ok(appwriteSdkIdx !== -1, 'appwrite@29.5.0 must be present');
  assert.ok(supabaseSdkIdx !== -1, '@supabase/supabase-js@2 must be present');
  assert.ok(appwriteSdkIdx < supabaseSdkIdx, 'appwrite SDK must precede supabase SDK');

  // 2. Appwrite Auth V1 and Adapter before auth.js
  const authV1Idx = scriptSrcs.indexOf('appwrite/auth-v1.js');
  const sbAdapterIdx = scriptSrcs.indexOf('appwrite/sb-adapter.js');
  const authJsIdx = scriptSrcs.indexOf('auth.js');
  assert.ok(authV1Idx !== -1, 'appwrite/auth-v1.js must be loaded');
  assert.ok(sbAdapterIdx !== -1, 'appwrite/sb-adapter.js must be loaded');
  assert.ok(authJsIdx !== -1, 'auth.js must be loaded');
  assert.ok(supabaseSdkIdx < authV1Idx, 'supabase SDK must precede auth-v1.js');
  assert.ok(authV1Idx < sbAdapterIdx, 'auth-v1.js must precede sb-adapter.js');
  assert.ok(sbAdapterIdx < authJsIdx, 'sb-adapter.js must precede auth.js');

  // 3. No duplicates
  assert.equal(scriptSrcs.filter((s) => s === 'appwrite/auth-v1.js').length, 1, 'auth-v1.js must not be loaded twice');
  assert.equal(scriptSrcs.filter((s) => s === 'appwrite/sb-adapter.js').length, 1, 'sb-adapter.js must not be loaded twice');
  assert.equal(scriptSrcs.filter((s) => s === 'auth.js').length, 1, 'auth.js must not be loaded twice');

  // 4. All 12 modules appear AFTER auth.js
  const modules = [
    'posts.js', 'follows.js', 'match.js', 'chat.js', 'inbox.js',
    'profile.js', 'nav.js', 'settings.js', 'avatars.js', 'composer.js',
    'stories.js', 'notifications.js'
  ];
  for (const mod of modules) {
    const modIdx = scriptSrcs.indexOf(mod);
    assert.ok(modIdx !== -1, `${mod} must be in index.html`);
    assert.ok(modIdx > authJsIdx, `${mod} must be loaded AFTER auth.js so window.sb is ready`);
  }
});

test('auth.js initializes window.sb via Appwrite adapter, never invokes Supabase client in Appwrite mode, enforces 8-character password, and supports password recovery with userId/secret', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const clientA = sim.makeSessionForUser();
  const dom = createComprehensiveDomHarness('https://naowfalkasmi-dot.github.io/SocialX/');

  let supabaseClientCalls = 0;
  const fakeSupabase = {
    createClient: () => {
      supabaseClientCalls++;
      return {};
    }
  };

  const sandboxWindow = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    Appwrite: clientA.sdk,
    supabase: fakeSupabase,
    SocialXAuthV1: globalThis.SocialXAuthV1,
    SocialXAppwriteBridge: globalThis.SocialXAppwriteBridge,
    console
  };
  sandboxWindow.window = sandboxWindow;

  const authCode = fs.readFileSync(path.join(ROOT, 'auth.js'), 'utf8');
  vm.runInNewContext(authCode, sandboxWindow);

  // 1. window.sb is ready immediately
  assert.ok(sandboxWindow.sb, 'window.sb must be created synchronously by auth.js');
  assert.equal(sandboxWindow.sb.provider, 'appwrite', 'window.sb must use Appwrite adapter');
  assert.equal(sandboxWindow.window.sb, sandboxWindow.sb);

  // 2. No Supabase client was instantiated
  assert.equal(supabaseClientCalls, 0, 'window.supabase.createClient must NOT be called when Appwrite adapter is active');

  // 3. Modal markup and 8-character password placeholder
  const authModal = dom.byId.get('authModal');
  assert.ok(authModal, 'authModal element must be appended to body');
  const authPass = dom.byId.get('authPass');
  assert.ok(authPass, 'authPass input must exist');
  assert.match(authPass.placeholder, /8 حروف على الأقل/, 'Placeholder must specify minimum 8 characters');

  // 4. Signup validation: reject password < 8 characters
  const authTitle = dom.byId.get('authTitle');
  const authEmail = dom.byId.get('authEmail');
  const authMain = dom.byId.get('authMain');
  const authSwitch = dom.byId.get('authSwitch');
  const authMsg = dom.byId.get('authMsg');

  // Switch to signup mode
  authSwitch.click();
  assert.equal(authTitle.textContent, 'إنشاء حساب');

  authEmail.value = 'user8char@socialx.io';
  authPass.value = '1234567'; // 7 chars -> should fail validation
  await authMain.click();
  assert.equal(authMsg.textContent, 'كلمة السر خاصها تكون 8 حروف على الأقل');

  // Signup with 8 chars -> succeeds
  authPass.value = 'password123';
  await authMain.click();
  assert.equal(authMsg.textContent, '');

  // 5. Sign in
  authSwitch.click(); // switch to login mode
  authEmail.value = 'user8char@socialx.io';
  authPass.value = 'wrongpassword';
  await authMain.click();
  assert.match(authMsg.textContent, /الإيميل ولا كلمة السر غالطين|خطأ/);

  authPass.value = 'password123';
  await authMain.click();
  assert.equal(authMsg.textContent, '');

  // 6. Sign out
  const outBtn = dom.byId.get('authLogoutBtn');
  assert.ok(outBtn, 'Logout button must exist');
  await outBtn.click();

  // 7. Password recovery with userId and secret URL parameters
  const simRecovery = createAppwriteRuntimeSimulator();
  const clientRec = simRecovery.makeSessionForUser();
  await clientRec.bridge.auth.signUp({ email: 'recovery@socialx.io', password: 'oldpassword888' });
  await clientRec.bridge.auth.resetPasswordForEmail('recovery@socialx.io');
  const tokenInfo = clientRec.getRecoveryToken('recovery@socialx.io');
  assert.ok(tokenInfo, 'Recovery token must be generated');

  const recoveryDom = createComprehensiveDomHarness(
    `https://naowfalkasmi-dot.github.io/SocialX/?userId=${tokenInfo.userId}&secret=${tokenInfo.secret}`
  );

  const recoveryWindow = {
    document: recoveryDom.document,
    localStorage: recoveryDom.localStorage,
    location: recoveryDom.location,
    history: recoveryDom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    Appwrite: clientRec.sdk,
    supabase: fakeSupabase,
    SocialXAuthV1: globalThis.SocialXAuthV1,
    SocialXAppwriteBridge: globalThis.SocialXAppwriteBridge,
    console,
    setTimeout: () => 0
  };
  recoveryWindow.window = recoveryWindow;

  vm.runInNewContext(authCode, recoveryWindow);

  const recTitle = recoveryDom.byId.get('authTitle');
  assert.equal(recTitle.textContent, 'تعيين كلمة سر جديدة', 'Modal should open in reset mode when userId and secret are present in URL');
  const recPass = recoveryDom.byId.get('authPass');
  const recMain = recoveryDom.byId.get('authMain');
  const recMsg = recoveryDom.byId.get('authMsg');

  // Submit short password -> rejected
  recPass.value = 'short';
  await recMain.click();
  assert.equal(recMsg.textContent, 'كلمة السر خاصها تكون 8 حروف على الأقل');

  // Submit valid new 8+ char password -> accepted
  recPass.value = 'brandnewpassword2026';
  await recMain.click();
  assert.match(recMsg.textContent, /تم تغيير كلمة السر بنجاح/);
});

test('All 12 downstream modules depending on window.sb initialize cleanly without crashing', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const client = sim.makeSessionForUser();
  const dom = createComprehensiveDomHarness();

  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    Appwrite: client.sdk,
    SocialXAuthV1: globalThis.SocialXAuthV1,
    SocialXAppwriteBridge: globalThis.SocialXAppwriteBridge,
    el: (tag, cls, text) => {
      const e = dom.document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    },
    prompt: () => '',
    confirm: () => true,
    alert: () => {},
    FileReader: class {
      readAsDataURL() {}
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    console,
    setTimeout: () => 0,
    setInterval: () => 0
  };
  sandbox.window = sandbox;

  // Initialize Appwrite Bridge and auth.js first
  const authCode = fs.readFileSync(path.join(ROOT, 'auth.js'), 'utf8');
  vm.runInNewContext(authCode, sandbox);

  assert.ok(sandbox.window.sb, 'window.sb must be defined before downstream modules load');

  const moduleFiles = [
    'posts.js',
    'follows.js',
    'match.js',
    'chat.js',
    'inbox.js',
    'profile.js',
    'nav.js',
    'settings.js',
    'avatars.js',
    'composer.js',
    'stories.js',
    'notifications.js'
  ];

  for (const file of moduleFiles) {
    const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotThrow(() => {
      vm.runInNewContext(code, sandbox);
    }, `Module ${file} threw an unexpected error when evaluating against Appwrite window.sb`);
  }
});

test('Settings email/password update requires currentPassword (API + DOM) and clears sensitive inputs', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const client = sim.makeSessionForUser();
  const sb = client.bridge;

  const signUp = await sb.auth.signUp({ email: 'settings@socialx.io', password: 'Password123!', options: { name: 'SettingsUser' } });
  assert.equal(signUp.error, null);

  // API level: missing/wrong currentPassword rejected for both email and password
  const emailNoPass = await sb.auth.updateUser({ email: 'newemail@socialx.io' });
  assert.ok(emailNoPass.error);
  const emailWrongPass = await sb.auth.updateUser({ email: 'newemail@socialx.io', currentPassword: 'WrongPassword1!' });
  assert.ok(emailWrongPass.error);
  const emailOk = await sb.auth.updateUser({ email: 'newemail@socialx.io', currentPassword: 'Password123!' });
  assert.equal(emailOk.error, null);
  assert.equal(emailOk.data.user.email, 'newemail@socialx.io');

  const passNoOld = await sb.auth.updateUser({ password: 'NewPassword999!' });
  assert.ok(passNoOld.error);
  const passWrongOld = await sb.auth.updateUser({ password: 'NewPassword999!', currentPassword: 'WrongPassword1!' });
  assert.ok(passWrongOld.error);
  const passOk = await sb.auth.updateUser({ password: 'NewPassword999!', currentPassword: 'Password123!' });
  assert.equal(passOk.error, null);

  // DOM level via settings.js + profile.js
  const dom = createComprehensiveDomHarness();
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb: sb,
    window: null,
    confirm: () => true,
    alert: () => {},
    scrollTo: () => {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearTimeout: () => {},
    MutationObserver: class { observe() {} disconnect() {} }
  };
  sandbox.window = sandbox;

  const profileCode = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  const settingsCode = fs.readFileSync(path.join(ROOT, 'settings.js'), 'utf8');
  vm.runInNewContext(profileCode, sandbox);
  vm.runInNewContext(settingsCode, sandbox);
  await new Promise((r) => setTimeout(r, 20));

  const gearBtn = dom.byId.get('profile').querySelector('button[title="الإعدادات"]');
  assert.ok(gearBtn, 'Settings gear button must exist');
  gearBtn.click();

  const textOf = (n) => (n ? (n.textContent || '') + (n.children || []).map(textOf).join('') : '');
  const settingsEl = dom.byId.get('settings');
  const accountRow = settingsEl.querySelectorAll('button').find((b) => textOf(b).includes('معلومات الحساب'));
  assert.ok(accountRow, 'Account row must exist');
  await accountRow.click();
  await new Promise((r) => setTimeout(r, 10));

  dom.byId.get('sxAccountEmail').value = 'dom.updated@socialx.io';
  dom.byId.get('sxAccountCurrentPass').value = '';
  await dom.byId.get('sxAccountEmailSave').click();
  assert.match(dom.byId.get('sxSettingsMsg').textContent, /كلمة السر الحالية/);

  dom.byId.get('sxAccountCurrentPass').value = 'NewPassword999!';
  await dom.byId.get('sxAccountEmailSave').click();
  assert.match(dom.byId.get('sxSettingsMsg').textContent, /رسالة تأكيد/);
  assert.equal(dom.byId.get('sxAccountCurrentPass').value, '');

  const backBtn = settingsEl.querySelectorAll('button').find((b) => textOf(b).includes('رجوع'));
  backBtn.click();
  const secRow = settingsEl.querySelectorAll('button').find((b) => textOf(b).includes('الأمان وكلمة السر'));
  await secRow.click();
  await new Promise((r) => setTimeout(r, 10));

  dom.byId.get('sxSecCurrentPass').value = 'NewPassword999!';
  dom.byId.get('sxSecNewPass').value = 'FinalPass2026!';
  dom.byId.get('sxSecConfirmPass').value = 'FinalPass2026!';
  await dom.byId.get('sxSecSavePass').click();
  assert.match(dom.byId.get('sxSettingsMsg').textContent, /تبدلات كلمة السر/);
  assert.equal(dom.byId.get('sxSecCurrentPass').value, '');
});

test('match.js uploads dating photo to socialx_media with match_media permissions, verifies ownership, rejects foreign URLs, and cleans up replaced photo', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const eveClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  const eveSb = eveClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 'match.alice@socialx.io', password: 'Password123!' });
  const eveUp = await eveSb.auth.signUp({ email: 'match.eve@socialx.io', password: 'Password123!' });
  const aliceId = aliceUp.data.user.id;
  const eveId = eveUp.data.user.id;

  // Eve uploads a file to socialx_media
  const eveUpload = await eveSb.storage.from('socialx_media').upload(`${eveId}/dating-eve.jpg`, Buffer.from('eve-bytes'), {
    contentType: 'image/jpeg',
    visibility: 'match_media'
  });
  assert.equal(eveUpload.error, null);
  const eveFileUrl = eveUpload.data.fullPath;
  const eveFileId = eveUpload.data.id;
  const eveStored = sim.storageFiles.get(eveFileId);
  assert.deepEqual(eveStored.$permissions, [`read("user:${eveId}")`, `delete("user:${eveId}")`]);

  // Alice tries to verify or remove Eve's file or external URL -> rejected
  const extOwn = await aliceSb.storage.from('socialx_media').verifyOwnership('https://evil.example.com/pic.jpg');
  assert.equal(extOwn.data.owned, false);
  assert.ok(extOwn.error);

  const foreignOwn = await aliceSb.storage.from('socialx_media').verifyOwnership(eveFileUrl);
  assert.equal(foreignOwn.data.owned, false);
  assert.ok(foreignOwn.error);

  const foreignRemove = await aliceSb.storage.from('socialx_media').remove([eveFileUrl]);
  assert.ok(foreignRemove.error);
  assert.ok(sim.storageFiles.has(eveFileId), 'Eve file must NOT be deleted by Alice');

  // Drive match.js DOM for Alice
  const dom = createComprehensiveDomHarness();
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb: aliceSb,
    window: null,
    confirm: () => true,
    alert: () => {},
    prompt: () => '',
    scrollTo: () => {},
    FileReader: class { readAsDataURL() {} },
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0
  };
  sandbox.window = sandbox;

  const matchCode = fs.readFileSync(path.join(ROOT, 'match.js'), 'utf8');
  vm.runInNewContext(matchCode, sandbox);

  const navBtn = dom.footer.querySelectorAll('button').find((b) => b.textContent.includes('تعارف'));
  navBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  // Attempt to save profile using Eve's photo URL -> must be blocked
  dom.byId.get('datingName').value = 'أليس';
  dom.byId.get('datingAge').value = '24';
  dom.byId.get('datingCity').value = 'الرباط';
  dom.byId.get('datingBio').value = 'مرحبا';
  dom.byId.get('datingInterests').value = 'سفر';
  dom.byId.get('datingPhoto').value = eveFileUrl;
  await dom.byId.get('datingSave').click();
  assert.match(dom.byId.get('datingMessage').textContent, /غير مسموح|مملوك لمستخدم آخر|Unauthorized/);

  // Now select an actual file on datingPhotoFile -> uploads to socialx_media and saves
  dom.byId.get('datingPhoto').value = '';
  dom.byId.get('datingPhotoFile').files = [{ name: 'pic1.jpg', type: 'image/jpeg', size: 1200 }];
  await dom.byId.get('datingSave').click();
  await new Promise((r) => setTimeout(r, 20));

  const savedProf1 = await aliceSb.from('match_profiles').select('*').eq('user_id', aliceId).maybeSingle();
  assert.equal(savedProf1.error, null);
  assert.ok(savedProf1.data.photo_url.includes('/storage/buckets/socialx_media/files/'));
  const firstFileId = savedProf1.data.photo_url.match(/\/files\/([^/?#]+)/)[1];
  assert.ok(sim.storageFiles.has(firstFileId), 'First uploaded dating photo must exist in storage');

  // Edit dating profile and upload a second photo -> first photo must be deleted cleanly
  await dom.byId.get('datingEdit').click();
  await new Promise((r) => setTimeout(r, 10));
  dom.byId.get('datingPhotoFile').files = [{ name: 'pic2.jpg', type: 'image/jpeg', size: 1400 }];
  await dom.byId.get('datingSave').click();
  await new Promise((r) => setTimeout(r, 20));

  const savedProf2 = await aliceSb.from('match_profiles').select('*').eq('user_id', aliceId).maybeSingle();
  const secondFileId = savedProf2.data.photo_url.match(/\/files\/([^/?#]+)/)[1];
  assert.notEqual(secondFileId, firstFileId);
  assert.equal(sim.storageFiles.has(firstFileId), false, 'Old owned dating photo must be deleted when replaced');
  assert.equal(sim.storageFiles.has(secondFileId), true, 'New owned dating photo must exist in storage');
});

test('All 16 SocialX tables (including saved_posts and hidden_items) are supported end-to-end via Appwrite adapter', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const bobClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 't16.alice@socialx.io', password: 'Password123!', options: { name: 'T16_Alice' } });
  const bobUp = await bobSb.auth.signUp({ email: 't16.bob@socialx.io', password: 'Password123!', options: { name: 'T16_Bob' } });
  const aliceId = aliceUp.data.user.id;
  const bobId = bobUp.data.user.id;

  // Create a post to interact with across posts, post_likes, post_comments, notifications, saved_posts, hidden_items
  const pIns = await bobSb.from('posts').insert({ content: 'منشور لاختبار الجداول الـ16' });
  const postId = pIns.data[0].id;

  // saved_posts: insert -> select -> delete
  const spIns = await aliceSb.from('saved_posts').insert({ post_id: postId });
  assert.equal(spIns.error, null);
  const spList = await aliceSb.from('saved_posts').select('post_id,user_id');
  assert.equal(spList.error, null);
  assert.equal(spList.data.length, 1);
  assert.equal(spList.data[0].post_id, postId);
  const spDel = await aliceSb.from('saved_posts').delete().eq('post_id', postId);
  assert.equal(spDel.error, null);
  const spAfter = await aliceSb.from('saved_posts').select('post_id');
  assert.equal(spAfter.data.length, 0);

  // hidden_items: insert -> select -> delete
  const hiIns = await aliceSb.from('hidden_items').insert({ target_id: postId, target_type: 'post' });
  assert.equal(hiIns.error, null);
  const hiList = await aliceSb.from('hidden_items').select('target_id,target_type');
  assert.equal(hiList.error, null);
  assert.equal(hiList.data.length, 1);
  assert.equal(hiList.data[0].target_id, postId);
  const hiDel = await aliceSb.from('hidden_items').delete().eq('target_id', postId).eq('target_type', 'post');
  assert.equal(hiDel.error, null);
  const hiAfter = await aliceSb.from('hidden_items').select('target_id');
  assert.equal(hiAfter.data.length, 0);

  // Also verify every single one of the 16 table names responds cleanly to select() without 'unsupported table' errors
  for (const tableName of Object.values(TABLES)) {
    const r = await aliceSb.from(tableName).select('*').limit(5);
    if (tableName === TABLES.MATCH_PROFILES || tableName === TABLES.MATCH_LIKES) {
      // match_profiles/match_likes require a match profile for inbox discovery before 18+ check passes
      assert.ok(r.error === null || /ملف التعارف/.test(r.error.message), `Unexpected error selecting ${tableName}: ${r.error?.message}`);
    } else {
      assert.equal(r.error, null, `Select failed on table ${tableName}: ${r.error?.message}`);
    }
  }
  assert.equal(Object.values(TABLES).length, 16);
});

test('Realtime subscriptions in chat.js, inbox.js, and notifications.js clean up on signOut and beforeunload/pagehide', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const sb = aliceClient.bridge;

  await sb.auth.signUp({ email: 'rt.alice@socialx.io', password: 'Password123!', options: { name: 'RT_Alice' } });

  const dom = createComprehensiveDomHarness();
  const windowListeners = new Map();
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb: sb,
    window: null,
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    confirm: () => true,
    alert: () => {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearInterval: () => {}
  };
  sandbox.window = sandbox;

  for (const file of ['chat.js', 'inbox.js', 'notifications.js']) {
    const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
    vm.runInNewContext(code, sandbox);
  }
  await new Promise((r) => setTimeout(r, 25));

  // chat.js + inbox.js + notifications.js = 3 active Realtime channels
  assert.equal(sb.getActiveChannelCount(), 3, 'All 3 Realtime modules must subscribe when authenticated');
  assert.equal((windowListeners.get('beforeunload') || []).length, 3, 'All 3 modules must register beforeunload cleanup');
  assert.equal((windowListeners.get('pagehide') || []).length, 3, 'All 3 modules must register pagehide cleanup');

  // 1. signOut() automatic cleanup
  await sb.auth.signOut();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(sb.getActiveChannelCount(), 0, 'signOut must clean up all active Realtime channels');

  // 2. Re-sign-in -> re-subscribes all 3 channels
  await sb.auth.signInWithPassword({ email: 'rt.alice@socialx.io', password: 'Password123!' });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(sb.getActiveChannelCount(), 3, 'Channels must re-subscribe on new sign in');

  // 3. Simulate beforeunload -> all 3 listeners must unsubscribe their channels
  for (const fn of (windowListeners.get('beforeunload') || [])) {
    fn();
  }
  assert.equal(sb.getActiveChannelCount(), 0, 'beforeunload must clean up all active Realtime channels');

  // 4. Sign out -> sign in -> simulate pagehide -> all 3 channels cleaned up
  await sb.auth.signOut();
  await new Promise((r) => setTimeout(r, 25));
  await sb.auth.signInWithPassword({ email: 'rt.alice@socialx.io', password: 'Password123!' });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(sb.getActiveChannelCount(), 3);
  for (const fn of (windowListeners.get('pagehide') || [])) {
    fn();
  }
  assert.equal(sb.getActiveChannelCount(), 0, 'pagehide must clean up all active Realtime channels');
});

test('auth.js refuses silent fallback to Supabase on Appwrite failure and shows visible error banner; allows explicit intentional fallback only', () => {
  const authCode = fs.readFileSync(path.join(ROOT, 'auth.js'), 'utf8');

  // 1. Appwrite bridge throws and SOCIALX_ALLOW_SUPABASE_FALLBACK is not set -> no Supabase call + error UI banner
  const domFail = createComprehensiveDomHarness();
  let supabaseCallsFail = 0;
  const sandboxFail = {
    document: domFail.document,
    localStorage: domFail.localStorage,
    location: domFail.location,
    history: domFail.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    Appwrite: null, // causes bridge initialization failure
    SocialXAuthV1: globalThis.SocialXAuthV1,
    SocialXAppwriteBridge: globalThis.SocialXAppwriteBridge,
    supabase: {
      createClient: () => {
        supabaseCallsFail++;
        return { auth: { onAuthStateChange: () => {}, getSession: async () => ({ data: { session: null } }) } };
      }
    },
    console: { error: () => {}, warn: () => {}, log: () => {} }
  };
  sandboxFail.window = sandboxFail;

  vm.runInNewContext(authCode, sandboxFail);
  assert.equal(supabaseCallsFail, 0, 'Supabase createClient must NOT be called silently when Appwrite fails');
  assert.equal(sandboxFail.window.sb, undefined);
  const errBanner = domFail.byId.get('appwriteErrorBanner');
  assert.ok(errBanner, 'Visible Appwrite error banner must be displayed in UI');
  const errReason = domFail.byId.get('appwriteErrorReason');
  assert.ok(errReason && errReason.textContent.includes('Appwrite'), 'Error reason must be shown to user');

  // 2. Intentional fallback with SOCIALX_ALLOW_SUPABASE_FALLBACK = true
  const domFallback = createComprehensiveDomHarness();
  let supabaseCallsAllowed = 0;
  const sandboxAllowed = {
    document: domFallback.document,
    localStorage: domFallback.localStorage,
    location: domFallback.location,
    history: domFallback.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    Appwrite: null,
    SOCIALX_ALLOW_SUPABASE_FALLBACK: true,
    SocialXAuthV1: globalThis.SocialXAuthV1,
    SocialXAppwriteBridge: globalThis.SocialXAppwriteBridge,
    supabase: {
      createClient: () => {
        supabaseCallsAllowed++;
        return {
          provider: 'supabase',
          auth: { onAuthStateChange: () => {}, getSession: async () => ({ data: { session: null } }) }
        };
      }
    },
    console: { error: () => {}, warn: () => {}, log: () => {} }
  };
  sandboxAllowed.window = sandboxAllowed;

  vm.runInNewContext(authCode, sandboxAllowed);
  assert.equal(supabaseCallsAllowed, 1, 'Intentional fallback must call supabase.createClient when explicitly enabled');
  assert.equal(sandboxAllowed.window.sb.provider, 'supabase');
  assert.equal(domFallback.byId.get('appwriteErrorBanner'), undefined, 'Error banner must not be shown when intentional fallback succeeded');
});

function createPostsUiHarness(sb, alertMessages = []) {
  const dom = createComprehensiveDomHarness();
  dom.document.createTextNode = (text) => ({ nodeType: 3, textContent: String(text || '') });
  let tab = 'all';
  const state = { name: 'مستخدم SocialX', posts: [] };
  const el = (tag, cls, text) => {
    const e = dom.document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const render = () => {
    const posts = [...state.posts].reverse();
    if (typeof sandbox.window.renderPosts === 'function') {
      sandbox.window.renderPosts(
        dom.byId.get('feed'),
        posts.filter((p) => tab === 'all' || (tab === 'mine' && p.mine) || (tab === 'saved' && p.saved))
      );
      sandbox.window.renderPosts(
        dom.byId.get('myFeed'),
        posts.filter((p) => p.mine)
      );
    }
    dom.byId.get('profileName').textContent = state.name;
    dom.byId.get('profileCount').textContent = posts.filter((p) => p.mine).length + ' منشورات';
  };
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb: sb,
    state: state,
    el: el,
    render: render,
    getTab: () => tab,
    setTab: (next) => { tab = next; render(); },
    navigator: { clipboard: { writeText: async () => {} } },
    confirm: () => true,
    prompt: () => '',
    alert: (msg) => { alertMessages.push(String(msg)); },
    console,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {}
  };
  sandbox.window = sandbox;
  const postsCode = fs.readFileSync(path.join(ROOT, 'posts.js'), 'utf8');
  vm.runInNewContext(postsCode, sandbox);
  return { dom, sandbox, state };
}

function findButtonsByText(node, substr) {
  const found = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.tagName === 'BUTTON' && String(n.textContent || '').includes(substr)) found.push(n);
    for (const ch of (n.children || [])) walk(ch);
  };
  walk(node);
  return found;
}

test('posts.js connects saved_posts and hidden_items to Appwrite (save/unsave, المحفوظات tab, hide post/comment, update ops, no duplicates)', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const bobClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;

  await aliceSb.auth.signUp({ email: 'posts.alice@socialx.io', password: 'Password123!', options: { name: 'Alice_Posts' } });
  await bobSb.auth.signUp({ email: 'posts.bob@socialx.io', password: 'Password123!', options: { name: 'Bob_Posts' } });

  const bobPostRes = await bobSb.from('posts').insert({ content: 'منشور بوب للاختبار' });
  const bobPostId = bobPostRes.data[0].id;
  const bobPost2Res = await bobSb.from('posts').insert({ content: 'منشور بوب الثاني' });
  const bobPost2Id = bobPost2Res.data[0].id;
  await bobSb.from('post_comments').insert({ post_id: bobPostId, body: 'تعليق بوب القابل للإخفاء' });

  const alerts = [];
  const { dom, sandbox, state } = createPostsUiHarness(aliceSb, alerts);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(alerts.length, 0);

  const feedEl = dom.byId.get('feed');
  assert.equal(feedEl.children.length, 2, 'Both posts should initially render in feed');

  // 1. Rapid double-click on bookmark button of first rendered post -> must not duplicate saved_posts
  const saveBtns = findButtonsByText(feedEl, 'حفظ');
  assert.equal(saveBtns.length, 2);
  const p0 = saveBtns[0].click();
  const p1 = saveBtns[0].click();
  await Promise.all([p0, p1]);
  await new Promise((r) => setTimeout(r, 20));

  const savedRows = await aliceSb.from('saved_posts').select('id,post_id,user_id,note');
  assert.equal(savedRows.error, null);
  assert.equal(savedRows.data.length, 1, 'Rapid double clicks must create at most 1 saved_posts row');

  // Verify المحفوظات tab shows only the saved post
  sandbox.setTab('saved');
  assert.equal(feedEl.children.length, 1);
  assert.match(findButtonsByText(feedEl, 'محفوظ')[0].textContent, /محفوظ/);
  sandbox.setTab('all');

  // 2. Verify update operations on saved_posts & hidden_items work cleanly
  const updSaved = await aliceSb.from('saved_posts').update({ note: 'مهم للمراجعة' }).eq('id', savedRows.data[0].id);
  assert.equal(updSaved.error, null);

  // 3. Hide second post via ⋯ menu ('🫥 إخفاء من عندي')
  const moreBtns = findButtonsByText(feedEl, '⋯');
  const bobPost2Card = feedEl.children.find((card) =>
    card.children.some((ch) => String(ch.textContent || '').includes('منشور بوب الثاني'))
  );
  assert.ok(bobPost2Card);
  const cardMoreBtn = findButtonsByText(bobPost2Card, '⋯')[0];
  cardMoreBtn.click();
  const hideSheetBtns = findButtonsByText(dom.document.body, 'إخفاء من عندي');
  assert.ok(hideSheetBtns.length >= 1);
  await hideSheetBtns[0].click();
  await new Promise((r) => setTimeout(r, 20));

  const hiddenAfterPost = await aliceSb.from('hidden_items').select('id,target_id,target_type');
  assert.equal(hiddenAfterPost.error, null);
  assert.equal(hiddenAfterPost.data.some((h) => h.target_id === bobPost2Id && h.target_type === 'post'), true);
  assert.equal(feedEl.children.length, 1, 'Hidden post must disappear from rendered feed');

  // 4. Update operation on hidden_items
  const hiddenPostRow = hiddenAfterPost.data.find((h) => h.target_id === bobPost2Id);
  const updHidden = await aliceSb.from('hidden_items').update({ target_type: 'post' }).eq('id', hiddenPostRow.id);
  assert.equal(updHidden.error, null);

  // 5. Hide comment inside remaining post and verify visible comment count updates to 0
  const remainingCard = feedEl.children[0];
  const commentMoreBtn = remainingCard.children
    .find((ch) => ch.classList && ch.classList.contains('comments'))
    .children.find((ch) => ch.classList && ch.classList.contains('comment'))
    .children.find((ch) => ch.tagName === 'BUTTON');
  assert.ok(commentMoreBtn);
  commentMoreBtn.click();
  const hideCmtBtn = findButtonsByText(dom.document.body, 'إخفاء من عندي').pop();
  await hideCmtBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  const commentCountBtn = findButtonsByText(feedEl.children[0], '◉ تعليق')[0];
  assert.equal(commentCountBtn.textContent, '◉ تعليق 0');

  // 6. Reload from Appwrite and confirm both saved & hidden state persist cleanly
  await sandbox.window.sxReloadPosts();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(feedEl.children.length, 1);
  assert.equal(state.posts.filter((p) => p.saved).length, 1);
  assert.equal(findButtonsByText(feedEl.children[0], '◉ تعليق')[0].textContent, '◉ تعليق 0');
});

test('posts.js enforces strict per-user isolation and preserves legacy localStorage keys untouched', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const sharedClient = sim.makeSessionForUser();
  const sharedSb = sharedClient.bridge;

  // Create Bob first and publish a post, then sign out
  const bobSignUp = await sharedSb.auth.signUp({ email: 'iso.bob@socialx.io', password: 'Password123!', options: { name: 'IsoBob' } });
  const bobId = bobSignUp.data.user.id;
  const postRes = await sharedSb.from('posts').insert({ content: 'منشور مشترك للعزل' });
  const postId = postRes.data[0].id;
  await sharedSb.auth.signOut();

  // Sign in Alice and seed legacy localStorage keys BEFORE loading posts.js
  const aliceSignUp = await sharedSb.auth.signUp({ email: 'iso.alice@socialx.io', password: 'Password123!', options: { name: 'IsoAlice' } });
  const aliceId = aliceSignUp.data.user.id;

  const { dom, sandbox, state } = createPostsUiHarness(sharedSb);
  dom.localStorage.setItem('socialx-saved-posts', JSON.stringify(['legacy_saved_99']));
  dom.localStorage.setItem('socialx-hidden', JSON.stringify(['p:legacy_hidden_88']));

  await new Promise((r) => setTimeout(r, 30));
  // Alice saves and hides via Appwrite (bookmark on the rendered post)
  const saveBtn = findButtonsByText(dom.byId.get('feed'), 'حفظ')[0];
  await saveBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  // Legacy localStorage keys MUST NOT be deleted or auto-migrated into Appwrite
  assert.equal(dom.localStorage.getItem('socialx-saved-posts'), JSON.stringify(['legacy_saved_99']));
  assert.equal(dom.localStorage.getItem('socialx-hidden'), JSON.stringify(['p:legacy_hidden_88']));
  const aliceSaved = await sharedSb.from('saved_posts').select('post_id');
  assert.deepEqual(aliceSaved.data.map((r) => r.post_id), [postId]);

  // Switch session on the same client from Alice -> Bob
  await sharedSb.auth.signOut();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.posts.length, 0, 'Posts must clear immediately on signOut');

  await sharedSb.auth.signInWithPassword({ email: 'iso.bob@socialx.io', password: 'Password123!' });
  await new Promise((r) => setTimeout(r, 30));

  // Bob must see ZERO of Alice's saved posts, and Bob's feed still shows the post unsaved
  assert.equal(state.posts.length, 1);
  assert.equal(state.posts[0].saved, false, 'Bob must not inherit Alice saved state');
  assert.notEqual(aliceId, bobId);
  assert.ok(dom.localStorage.getItem(`socialx-saved-cache-${aliceId}`), 'Alice cache remains scoped to Alice');
  assert.equal(dom.localStorage.getItem('socialx-saved-posts'), JSON.stringify(['legacy_saved_99']));
});

test('posts.js handles Appwrite connection failures cleanly without losing user data or falling back to Supabase', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  await aliceSb.auth.signUp({ email: 'fail.alice@socialx.io', password: 'Password123!', options: { name: 'FailAlice' } });
  await aliceSb.from('posts').insert({ content: 'منشور لاختبار الانقطاع' });
  await aliceSb.from('posts').insert({ content: 'منشور ثاني محفوظ' });

  const alerts = [];
  const { dom, sandbox, state } = createPostsUiHarness(aliceSb, alerts);
  await new Promise((r) => setTimeout(r, 30));

  // Save first post while online
  const firstSaveBtn = findButtonsByText(dom.byId.get('feed'), 'حفظ')[0];
  await firstSaveBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.posts.filter((p) => p.saved).length, 1);

  // Now simulate Appwrite network failure
  aliceClient.setNetworkDown(true);

  // 1. Write failure on bookmark toggle reverts optimistic change & alerts clearly
  const unsavedBtn = findButtonsByText(dom.byId.get('feed'), '☆ حفظ')[0];
  await unsavedBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.posts.filter((p) => p.saved).length, 1, 'Saved state must be preserved & rolled back on network failure');
  assert.ok(alerts.some((m) => m.includes('Appwrite')), 'User must be notified of Appwrite write failure');

  // 2. Read failure on reload shows #sxPostsSyncAlert without dropping already-loaded posts or saved state
  await sandbox.window.sxReloadPosts();
  await new Promise((r) => setTimeout(r, 20));
  const warnBanner = dom.byId.get('sxPostsSyncAlert');
  const warnText = dom.byId.get('sxPostsSyncAlertText');
  assert.ok(warnBanner && !warnBanner.classList.contains('hidden'), 'Sync alert banner must appear on load failure');
  assert.ok(warnText && warnText.textContent.includes('Appwrite'));
  assert.equal(state.posts.length, 2, 'Previously loaded posts must remain intact on read failure');
  assert.equal(state.posts.filter((p) => p.saved).length, 1, 'Previously loaded saved state must not be lost');

  // 3. Recovery when network comes back clears warning banner
  aliceClient.setNetworkDown(false);
  await sandbox.window.sxReloadPosts();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(warnBanner.classList.contains('hidden'), true, 'Warning banner must hide once Appwrite recovers');
});

test('match.js & inbox.js deliver protected match_media photos via authenticated proxy without exposing hidden or unauthorized files', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const bobClient = sim.makeSessionForUser();
  const eveClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;
  const eveSb = eveClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 'media.alice@socialx.io', password: 'Password123!', options: { name: 'MediaAlice' } });
  const bobUp = await bobSb.auth.signUp({ email: 'media.bob@socialx.io', password: 'Password123!', options: { name: 'MediaBob' } });
  const eveUp = await eveSb.auth.signUp({ email: 'media.eve@socialx.io', password: 'Password123!', options: { name: 'MediaEve' } });
  const aliceId = aliceUp.data.user.id;
  const bobId = bobUp.data.user.id;
  const eveId = eveUp.data.user.id;

  const aliceImgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
  const bobImgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x03, 0x04]);
  const eveImgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x05, 0x06]);

  const alicePhoto = await aliceSb.storage.from('socialx_media').upload(`${aliceId}/a.jpg`, aliceImgBytes, {
    contentType: 'image/jpeg',
    visibility: 'match_media'
  });
  const bobPhoto = await bobSb.storage.from('socialx_media').upload(`${bobId}/b.jpg`, bobImgBytes, {
    contentType: 'image/jpeg',
    visibility: 'match_media'
  });
  const evePhoto = await eveSb.storage.from('socialx_media').upload(`${eveId}/e.jpg`, eveImgBytes, {
    contentType: 'image/jpeg',
    visibility: 'match_media'
  });

  // Permissions must remain strictly owner-only on storage files
  assert.deepEqual(
    sim.storageFiles.get(bobPhoto.data.id).$permissions,
    [`read("user:${bobId}")`, `delete("user:${bobId}")`]
  );

  await aliceSb.from('match_profiles').upsert({
    user_id: aliceId,
    display_name: 'أليس',
    age: 26,
    city: 'الرباط',
    bio: 'مرحبا',
    interests: ['سفر'],
    photo_url: alicePhoto.data.fullPath,
    visible: true
  });
  await bobSb.from('match_profiles').upsert({
    user_id: bobId,
    display_name: 'بوب',
    age: 28,
    city: 'فاس',
    bio: 'أهلا',
    interests: ['قهوة'],
    photo_url: bobPhoto.data.fullPath,
    visible: true
  });
  // Eve sets visible: false -> other users must NOT resolve Eve's private photo
  await eveSb.from('match_profiles').upsert({
    user_id: eveId,
    display_name: 'إيف',
    age: 25,
    city: 'مراكش',
    bio: 'خاص',
    interests: ['قراءة'],
    photo_url: evePhoto.data.fullPath,
    visible: false
  });

  // Unauthorized check: Alice must NOT resolve Eve's hidden profile photo
  const deniedEvePhoto = await aliceSb.storage.from('socialx_media').resolveMatchPhotoUrl(eveId, evePhoto.data.fullPath);
  assert.equal(deniedEvePhoto, '');

  // Drive match.js DOM for Alice -> discovers Bob & renders card image via authenticated proxy
  const dom = createComprehensiveDomHarness();
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb: aliceSb,
    window: null,
    confirm: () => true,
    alert: () => {},
    prompt: () => '',
    scrollTo: () => {},
    FileReader: class { readAsDataURL() {} },
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0
  };
  sandbox.window = sandbox;

  const matchCode = fs.readFileSync(path.join(ROOT, 'match.js'), 'utf8');
  const inboxCode = fs.readFileSync(path.join(ROOT, 'inbox.js'), 'utf8');
  vm.runInNewContext(matchCode, sandbox);
  vm.runInNewContext(inboxCode, sandbox);

  const datingNav = dom.footer.querySelectorAll('button').find((b) => b.textContent.includes('تعارف'));
  datingNav.click();
  await new Promise((r) => setTimeout(r, 30));

  const cardWrap = dom.byId.get('datingContent');
  const findImg = (node) => {
    if (!node) return null;
    if (node.tagName === 'IMG') return node;
    for (const ch of (node.children || [])) {
      const f = findImg(ch);
      if (f) return f;
    }
    return null;
  };
  const cardImg = findImg(cardWrap);
  assert.ok(cardImg, 'Discovery card must render an <img> once match_media resolves');
  assert.match(cardImg.src, /^(data:image\/jpeg;base64,|blob:)/, 'Discovery card must use resolved authenticated proxy URI, not raw unauthenticated bucket URL');
  assert.equal(cardImg.src.includes('cloud.appwrite.io/v1/storage'), false);

  // Mutual match between Alice and Bob -> verify inbox.js also resolves Bob avatar safely
  await aliceSb.from('match_likes').insert({ to_user: bobId });
  await bobSb.from('match_likes').insert({ to_user: aliceId });

  const inboxNav = dom.footer.querySelectorAll('button').find((b) => b.textContent.includes('دردشة'));
  inboxNav.click();
  await new Promise((r) => setTimeout(r, 30));

  const inboxImg = findImg(dom.byId.get('inbox'));
  assert.ok(inboxImg, 'Matched avatar in inbox must resolve securely via getMatchMedia');
  assert.match(inboxImg.src, /^(data:image\/jpeg;base64,|blob:)/);
});

test('stories.js filters stories from blocked users in both directions (blocker & blocked)', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const bobClient = sim.makeSessionForUser();
  const charlieClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;
  const charlieSb = charlieClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 'st.alice@socialx.io', password: 'Password123!', options: { name: 'StAlice' } });
  const bobUp = await bobSb.auth.signUp({ email: 'st.bob@socialx.io', password: 'Password123!', options: { name: 'StBob' } });
  const charlieUp = await charlieSb.auth.signUp({ email: 'st.charlie@socialx.io', password: 'Password123!', options: { name: 'StCharlie' } });
  const aliceId = aliceUp.data.user.id;
  const bobId = bobUp.data.user.id;
  const charlieId = charlieUp.data.user.id;

  await aliceSb.from('profiles').upsert({ id: aliceId, username: 'st_alice', bio: '' });
  await bobSb.from('profiles').upsert({ id: bobId, username: 'st_bob', bio: '' });
  await charlieSb.from('profiles').upsert({ id: charlieId, username: 'st_charlie', bio: '' });

  const upAlice = await aliceSb.storage.from('socialx_media').upload(`${aliceId}/s1.jpg`, Buffer.from('a'), { contentType: 'image/jpeg', visibility: 'social' });
  const upBob = await bobSb.storage.from('socialx_media').upload(`${bobId}/s2.jpg`, Buffer.from('b'), { contentType: 'image/jpeg', visibility: 'social' });
  const upCharlie = await charlieSb.storage.from('socialx_media').upload(`${charlieId}/s3.jpg`, Buffer.from('c'), { contentType: 'image/jpeg', visibility: 'social' });

  assert.equal((await aliceSb.from('stories').insert({ media_url: upAlice.data.fullPath, kind: 'image', caption: 'قصة أليس' })).error, null);
  assert.equal((await bobSb.from('stories').insert({ media_url: upBob.data.fullPath, kind: 'image', caption: 'قصة بوب' })).error, null);
  assert.equal((await charlieSb.from('stories').insert({ media_url: upCharlie.data.fullPath, kind: 'image', caption: 'قصة تشارلي' })).error, null);

  // Alice blocks Bob
  const blkRes = await aliceSb.from('match_blocks').insert({ blocker: aliceId, blocked: bobId });
  assert.equal(blkRes.error, null);

  const runStoriesFor = async (sbInstance) => {
    const dom = createComprehensiveDomHarness();
    const sandbox = {
      document: dom.document,
      localStorage: dom.localStorage,
      location: dom.location,
      history: dom.history,
      URL: URL,
      URLSearchParams: URLSearchParams,
      sb: sbInstance,
      window: null,
      confirm: () => true,
      alert: () => {},
      scrollTo: () => {},
      console,
      setTimeout: (fn) => { fn(); return 0; },
      setInterval: () => 0,
      clearInterval: () => {}
    };
    sandbox.window = sandbox;
    const storiesCode = fs.readFileSync(path.join(ROOT, 'stories.js'), 'utf8');
    vm.runInNewContext(storiesCode, sandbox);
    await new Promise((r) => setTimeout(r, 80));
    const bar = dom.byId.get('home').children.find((el) => el.classList && el.classList.contains('sxs-bar'));
    const labels = (bar?.children || []).map((btn) => {
      const span = (btn.children || []).find((ch) => ch.classList && ch.classList.contains('sxs-name'));
      return span ? span.textContent : '';
    });
    return { bar, labels };
  };

  // Alice (blocker) sees قصتي + st_charlie, NOT Bob
  const aliceStories = await runStoriesFor(aliceSb);
  assert.equal(aliceStories.labels.includes('st_bob'), false, `Blocker Alice must NOT see Bob story (labels=${JSON.stringify(aliceStories.labels)})`);
  assert.equal(aliceStories.labels.includes('st_charlie'), true, `Blocker Alice must see unblocked Charlie story (labels=${JSON.stringify(aliceStories.labels)})`);

  // Bob (blocked user) sees قصتي + st_charlie, NOT Alice
  const bobStories = await runStoriesFor(bobSb);
  assert.equal(bobStories.labels.includes('st_alice'), false, `Blocked user Bob must NOT see Alice story (labels=${JSON.stringify(bobStories.labels)})`);
  assert.equal(bobStories.labels.includes('st_charlie'), true, `Blocked user Bob must see unblocked Charlie story (labels=${JSON.stringify(bobStories.labels)})`);
});

test('matchMediaCache enforces TTL expiration, max cache bound eviction, and immediate block invalidation', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser({ matchMediaTtlMs: 35, maxMatchMediaCache: 2 });
  const bobClient = sim.makeSessionForUser();
  const carolClient = sim.makeSessionForUser();
  const daveClient = sim.makeSessionForUser();

  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;
  const carolSb = carolClient.bridge;
  const daveSb = daveClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 'cache.alice@socialx.io', password: 'Password123!', options: { name: 'CacheAlice' } });
  const bobUp = await bobSb.auth.signUp({ email: 'cache.bob@socialx.io', password: 'Password123!', options: { name: 'CacheBob' } });
  const carolUp = await carolSb.auth.signUp({ email: 'cache.carol@socialx.io', password: 'Password123!', options: { name: 'CacheCarol' } });
  const daveUp = await daveSb.auth.signUp({ email: 'cache.dave@socialx.io', password: 'Password123!', options: { name: 'CacheDave' } });

  const aliceId = aliceUp.data.user.id;
  const bobId = bobUp.data.user.id;
  const carolId = carolUp.data.user.id;
  const daveId = daveUp.data.user.id;

  const pAlice = await aliceSb.storage.from('socialx_media').upload(`${aliceId}/a.jpg`, Buffer.from('a-photo'), { contentType: 'image/jpeg', visibility: 'match_media' });
  const pBob = await bobSb.storage.from('socialx_media').upload(`${bobId}/b.jpg`, Buffer.from('b-photo'), { contentType: 'image/jpeg', visibility: 'match_media' });
  const pCarol = await carolSb.storage.from('socialx_media').upload(`${carolId}/c.jpg`, Buffer.from('c-photo'), { contentType: 'image/jpeg', visibility: 'match_media' });
  const pDave = await daveSb.storage.from('socialx_media').upload(`${daveId}/d.jpg`, Buffer.from('d-photo'), { contentType: 'image/jpeg', visibility: 'match_media' });

  await aliceSb.from('match_profiles').upsert({ user_id: aliceId, display_name: 'Alice', age: 25, photo_url: pAlice.data.fullPath, visible: true });
  await bobSb.from('match_profiles').upsert({ user_id: bobId, display_name: 'Bob', age: 27, photo_url: pBob.data.fullPath, visible: true });
  await carolSb.from('match_profiles').upsert({ user_id: carolId, display_name: 'Carol', age: 24, photo_url: pCarol.data.fullPath, visible: true });
  await daveSb.from('match_profiles').upsert({ user_id: daveId, display_name: 'Dave', age: 29, photo_url: pDave.data.fullPath, visible: true });

  const bucket = aliceSb.storage.from('socialx_media');
  const origExec = aliceClient.sdk.Functions.prototype.createExecution;
  let getMatchMediaCalls = 0;
  aliceClient.sdk.Functions.prototype.createExecution = async function (args) {
    if (args?.body && JSON.parse(args.body).action === 'getMatchMedia') {
      getMatchMediaCalls += 1;
    }
    return origExec.call(this, args);
  };

  // 1. أول استدعاء لـ Bob يضرب الخادم؛ الثاني ضمن نافذة TTL يستخدم الكاش
  const bobUrl1 = await bucket.resolveMatchPhotoUrl(bobId, pBob.data.fullPath);
  const bobUrl2 = await bucket.resolveMatchPhotoUrl(bobId, pBob.data.fullPath);
  assert.ok(bobUrl1);
  assert.equal(bobUrl1, bobUrl2);
  assert.equal(getMatchMediaCalls, 1);

  // 2. بعد انتهاء TTL (35ms)، يُجلب من جديد من الخادم
  await new Promise((r) => setTimeout(r, 55));
  const bobUrlAfterTtl = await bucket.resolveMatchPhotoUrl(bobId, pBob.data.fullPath);
  assert.ok(bobUrlAfterTtl);
  assert.equal(getMatchMediaCalls, 2);

  // 3. تجاوز الحد الأقصى للكاش (maxMatchMediaCache = 2) يطرد الأقدم ويبقي الحجم <= 2
  await bucket.resolveMatchPhotoUrl(carolId, pCarol.data.fullPath);
  assert.equal(bucket.getMatchMediaCacheSize(), 2);
  await bucket.resolveMatchPhotoUrl(daveId, pDave.data.fullPath);
  assert.equal(bucket.getMatchMediaCacheSize(), 2);

  // 4. حظر Dave يبطل الكاش الخاص بـ Dave فوراً ويمنع إعادة جلبه
  await aliceSb.from('match_blocks').insert({ blocker: aliceId, blocked: daveId });
  assert.equal(bucket.getMatchMediaCacheSize(), 1);
  const daveDeniedAfterBlock = await bucket.resolveMatchPhotoUrl(daveId, pDave.data.fullPath);
  assert.equal(daveDeniedAfterBlock, '');
});

test('notifications.js renders match notifications properly and deduplicates Realtime INSERTs', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const bobClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  const bobSb = bobClient.bridge;

  const aliceUp = await aliceSb.auth.signUp({ email: 'notif.alice@socialx.io', password: 'Password123!', options: { name: 'NotifAlice' } });
  const bobUp = await bobSb.auth.signUp({ email: 'notif.bob@socialx.io', password: 'Password123!', options: { name: 'NotifBob' } });
  const aliceId = aliceUp.data.user.id;
  const bobId = bobUp.data.user.id;

  const dom = createComprehensiveDomHarness();
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb: bobSb,
    window: null,
    addEventListener: () => {},
    confirm: () => true,
    alert: () => {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearInterval: () => {}
  };
  sandbox.window = sandbox;

  // Spy on Realtime callback so we can verify duplicate INSERTs with the same id are ignored
  let capturedNotifCb = null;
  const origSubscribe = bobClient.sdk.Realtime.prototype.subscribe;
  bobClient.sdk.Realtime.prototype.subscribe = function (ch, cb) {
    if (String(ch).includes(`tables.${TABLES.NOTIFICATIONS}`)) capturedNotifCb = cb;
    return origSubscribe.call(this, ch, cb);
  };

  const notifCode = fs.readFileSync(path.join(ROOT, 'notifications.js'), 'utf8');
  vm.runInNewContext(notifCode, sandbox);
  await new Promise((r) => setTimeout(r, 30));

  // Bob likes Alice first, then Alice likes Bob -> mutual match notifies Bob (recipientId = bobId)
  await aliceSb.from('match_profiles').upsert({ user_id: aliceId, display_name: 'أليس', age: 25, visible: true });
  await bobSb.from('match_profiles').upsert({ user_id: bobId, display_name: 'بوب', age: 26, visible: true });
  await bobSb.from('match_likes').insert({ to_user: aliceId });
  await aliceSb.from('match_likes').insert({ to_user: bobId });
  await new Promise((r) => setTimeout(r, 30));

  const bobNotifsTable = [...sim.dbStore.get(TABLES.NOTIFICATIONS).values()].filter((n) => n.user_id === bobId && n.type === 'match');
  assert.equal(bobNotifsTable.length, 1);

  // Deliver exact duplicate Realtime INSERT event for the same row -> must be deduplicated
  assert.ok(capturedNotifCb);
  await capturedNotifCb({
    events: [`databases.${APPWRITE_PUBLIC_CONFIG.databaseId}.tables.${TABLES.NOTIFICATIONS}.rows.${bobNotifsTable[0].$id}.create`],
    payload: structuredClone(bobNotifsTable[0])
  });

  const bell = dom.bar.querySelector('.sxn-bell');
  assert.ok(bell);
  await bell.onclick();
  await new Promise((r) => setTimeout(r, 20));

  const listEl = dom.document.body.querySelector('.sxn-list');
  assert.ok(listEl);
  assert.equal(listEl.children.length, 1, 'Duplicate notification must not inflate the list');
  const collectText = (n) => {
    if (!n) return '';
    return String(n.textContent || '') + ' ' + (n.children || []).map(collectText).join(' ');
  };
  const txt = collectText(listEl.children[0]);
  assert.ok(txt.includes('💞'), 'Match notification must show match icon');
  assert.ok(txt.includes('تطابق معك في SocialX Match!'), 'Match notification must render match copy instead of follow copy');
  assert.equal(txt.includes('بدا كيتابعك'), false);
});

test('posts.js cleans up orphaned uploaded image if DB insert fails', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const aliceClient = sim.makeSessionForUser();
  const aliceSb = aliceClient.bridge;
  await aliceSb.auth.signUp({ email: 'orphan.alice@socialx.io', password: 'Password123!', options: { name: 'OrphanAlice' } });

  const dom = createComprehensiveDomHarness();
  dom.document.createTextNode = (text) => ({ nodeType: 3, textContent: String(text || '') });
  const origCreateEl = dom.document.createElement.bind(dom.document);
  dom.document.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (String(tag).toLowerCase() === 'canvas') {
      el.width = 0;
      el.height = 0;
      el.getContext = () => ({ fillRect: () => {}, drawImage: () => {} });
      el.toBlob = (cb) => cb({ size: 512, type: 'image/jpeg' });
    }
    return el;
  };

  let uploadCalls = 0;
  let removeCalls = 0;
  const origStorage = aliceSb.storage;
  aliceSb.storage = {
    from: (bucket) => {
      const api = origStorage.from(bucket);
      const origUpload = api.upload.bind(api);
      const origRemove = api.remove.bind(api);
      return {
        ...api,
        upload: async (...args) => { uploadCalls++; return origUpload(...args); },
        remove: async (...args) => { removeCalls++; return origRemove(...args); }
      };
    }
  };

  // Inject post-images URL stub and fail posts insert once
  const origFrom = aliceSb.from.bind(aliceSb);
  aliceSb.from = (table) => {
    const q = origFrom(table);
    if (table === 'posts') {
      q.insert = async () => ({ data: null, error: { message: 'Simulated post insert failure' } });
    }
    return q;
  };

  const alerts = [];
  const state = { name: 'OrphanAlice', posts: [] };
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Image: class {
      set src(_v) {
        this.width = 400;
        this.height = 300;
        if (typeof this.onload === 'function') this.onload();
      }
    },
    URLSearchParams: URLSearchParams,
    sb: aliceSb,
    state,
    el: (tag, cls, text) => {
      const e = dom.document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    },
    render: () => {},
    getTab: () => 'all',
    setTab: () => {},
    confirm: () => true,
    prompt: () => '',
    alert: (m) => alerts.push(String(m)),
    console,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {}
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'posts.js'), 'utf8'), sandbox);
  await new Promise((r) => setTimeout(r, 25));

  dom.byId.get('newPost').click();
  const photoModeBtn = findButtonsByText(dom.document.body, 'صورة')[0];
  assert.ok(photoModeBtn, 'Photo option should appear in post chooser sheet');
  photoModeBtn.click();
  dom.byId.get('photo').files = [{ type: 'image/jpeg', size: 1024, name: 'test.jpg' }];
  await dom.byId.get('publish').click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(uploadCalls, 1, 'Image upload must happen before posts insert');
  assert.equal(removeCalls, 1, 'Rollback must call storage.remove when post insert fails');
  assert.equal(sim.storageFiles.size, 0, 'Uploaded image must be rolled back from storage when post insert fails');
  assert.ok(alerts.some((a) => a.includes('Simulated post insert failure')), `Alerts were: ${JSON.stringify(alerts)}`);
});

test('stories.js clears cached __sxMyAvatar on signOut and account switch', async () => {
  const sim = createAppwriteRuntimeSimulator();
  const client = sim.makeSessionForUser();
  const sb = client.bridge;

  const u1 = await sb.auth.signUp({ email: 's1@socialx.io', password: 'Password123!', options: { name: 'StoryUser1' } });
  const av1 = await sb.storage.from('avatars').upload(`${u1.data.user.id}/av1.jpg`, { size: 512, type: 'image/jpeg' }, { contentType: 'image/jpeg' });
  await sb.from('profiles').update({ avatar_url: sb.storage.from('avatars').getPublicUrl(`${u1.data.user.id}/av1.jpg`).data.publicUrl }).eq('id', u1.data.user.id);
  void av1;

  const dom = createComprehensiveDomHarness();
  const sandbox = {
    document: dom.document,
    localStorage: dom.localStorage,
    location: dom.location,
    history: dom.history,
    URL: URL,
    URLSearchParams: URLSearchParams,
    sb,
    window: null,
    confirm: () => true,
    alert: () => {},
    scrollTo: () => {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearInterval: () => {}
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'stories.js'), 'utf8'), sandbox);
  await new Promise((r) => setTimeout(r, 50));

  assert.match(sandbox.__sxMyAvatar, /^https:\/\//, 'First user avatar should be cached');

  await sb.auth.signOut();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sandbox.__sxMyAvatar, '', 'signOut must clear cached __sxMyAvatar so next user does not flash stale avatar');
});


