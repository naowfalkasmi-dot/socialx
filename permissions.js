/**
 * SocialX V5 - Unified Table, Row & Storage File Permissions Engine
 *
 * ملاحظة:
 * - يمكن استيراد هذا الملف على الخادم (Node / Appwrite Functions / setup-appwrite-schema.js)
 *   كما يحتوي على تمثيل متوافق مع صيغة صلاحيات Appwrite القياسية دون استخدام `process`.
 * - جميع الجداول الـ 16 مفعّل عليها `rowSecurity: true`.
 * - باكت التخزين `socialx_media` لا يمنح أي صلاحية `read("any")` أو `read("users")` على مستوى Bucket
 *   لضمان عدم تجاوز `fileSecurity: true` والوصول إلى الملفات الخاصة عبر معرف الملف فقط.
 */

import { Permission, Role } from 'node-appwrite';
import { DECISION_FLAGS, TABLES } from './config.js';

export function getSocialReadRole(flags = DECISION_FLAGS) {
  return flags.SOCIAL_READ_VISIBILITY === 'public_any' ? Role.any() : Role.users();
}

export function buildTablePolicies(flags = DECISION_FLAGS) {
  const socialReadRole = getSocialReadRole(flags);
  const adminTeamId = flags.MATCH_REPORTS_ACCESS === 'admins_team' && flags.ADMINS_TEAM_ID
    ? flags.ADMINS_TEAM_ID
    : null;

  return {
    [TABLES.PROFILES]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'profiles.user_id');
        return [Permission.read(socialReadRole)];
      }
    },

    [TABLES.POSTS]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'posts.user_id');
        return [Permission.read(socialReadRole)];
      }
    },

    [TABLES.POST_LIKES]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'post_likes.user_id');
        return [
          Permission.read(socialReadRole),
          Permission.delete(Role.user(row.user_id))
        ];
      }
    },

    [TABLES.POST_COMMENTS]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'post_comments.user_id');
        return [
          Permission.read(socialReadRole),
          Permission.delete(Role.user(row.user_id))
        ];
      }
    },

    [TABLES.FOLLOWS]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.follower_id, 'follows.follower_id');
        return [
          Permission.read(socialReadRole),
          Permission.delete(Role.user(row.follower_id))
        ];
      }
    },

    [TABLES.MATCH_PROFILES]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'match_profiles.user_id');
        return [Permission.read(Role.user(row.user_id))];
      }
    },

    [TABLES.MATCH_LIKES]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.from_user, 'match_likes.from_user');
        return [
          Permission.read(Role.user(row.from_user)),
          Permission.delete(Role.user(row.from_user))
        ];
      }
    },

    [TABLES.MATCH_PASSES]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.from_user, 'match_passes.from_user');
        return [
          Permission.read(Role.user(row.from_user)),
          Permission.delete(Role.user(row.from_user))
        ];
      }
    },

    [TABLES.MATCH_BLOCKS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.blocker, 'match_blocks.blocker');
        return [
          Permission.read(Role.user(row.blocker)),
          Permission.delete(Role.user(row.blocker))
        ];
      }
    },

    [TABLES.MATCH_REPORTS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: () => {
        if (adminTeamId) {
          return [
            Permission.read(Role.team(adminTeamId)),
            Permission.update(Role.team(adminTeamId))
          ];
        }
        return [];
      }
    },

    [TABLES.MESSAGES]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.sender_id, 'messages.sender_id');
        assertId(row.receiver_id, 'messages.receiver_id');
        if (row.sender_id === row.receiver_id) {
          throw new Error('لا يمكن إنشاء صلاحيات رسالة حيث المرسل والمستقبل متطابقان');
        }
        return [
          Permission.read(Role.user(row.sender_id)),
          Permission.read(Role.user(row.receiver_id))
        ];
      }
    },

    [TABLES.STORIES]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'stories.user_id');
        return [Permission.read(socialReadRole)];
      }
    },

    [TABLES.USER_SETTINGS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'user_settings.user_id');
        return [Permission.read(Role.user(row.user_id))];
      }
    },

    [TABLES.NOTIFICATIONS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'notifications.user_id');
        return [
          Permission.read(Role.user(row.user_id)),
          Permission.delete(Role.user(row.user_id))
        ];
      }
    },

    [TABLES.SAVED_POSTS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'saved_posts.user_id');
        return [
          Permission.read(Role.user(row.user_id)),
          Permission.delete(Role.user(row.user_id))
        ];
      }
    },

    [TABLES.HIDDEN_ITEMS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false,
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'hidden_items.user_id');
        return [
          Permission.read(Role.user(row.user_id)),
          Permission.delete(Role.user(row.user_id))
        ];
      }
    }
  };
}

function assertId(val, label) {
  if (typeof val !== 'string' || val.trim().length === 0 || val.length > 36) {
    throw new Error(`قيمة معرف غير صالحة لتوليد الصلاحيات في ${label}`);
  }
}

export function generateRowPermissions(tableId, rowData, flags = DECISION_FLAGS) {
  const policies = buildTablePolicies(flags);
  const policy = policies[tableId];
  if (!policy) {
    throw new Error(`جدول غير معرّف في مصفوفة الصلاحيات: ${tableId}`);
  }
  return policy.generateRowPermissions(rowData);
}

/**
 * صلاحيات باكت التخزين socialx_media (إلغاء أي قراءة على مستوى الباكت!)
 * في Appwrite، وجود read("users") أو read("any") على الباكت يسمح بالوصول لأي ملف
 * حتى مع تفعيل fileSecurity: true. لذا يجب الاقتصار على create("users") فقط على مستوى الباكت.
 */
export function getStorageBucketPermissions() {
  return {
    fileSecurity: true,
    bucketPermissions: [
      Permission.create(Role.users())
    ]
  };
}

/**
 * توليد صلاحيات كل ملف بشكل مستقل حسب نوع الوسائط:
 * - social: ملفات عامة/اجتماعية (صور المنشورات والريلز والقصص والصور الشخصية حسب SOCIAL_READ_VISIBILITY)
 * - private: ملفات خاصة بالمستخدم فقط (تصدير، مسودات، صور خاصة)
 * - match_media: صور بروفايل التعارف (مقفولة على المالك فقط، ويُمنح الوصول للمؤهلين غير المحظورين عبر الخادم فقط)
 * - direct_message: مرفقات الرسائل (تُقرأ حصراً من المالك والمستلم peerId فقط)
 */
export function generateFilePermissions(ownerId, visibility = 'private', options = {}) {
  assertId(ownerId, 'storage.ownerId');
  const flags = options.flags || DECISION_FLAGS;

  if (visibility === 'private' || visibility === 'match_media') {
    return [
      Permission.read(Role.user(ownerId)),
      Permission.delete(Role.user(ownerId))
    ];
  }

  if (visibility === 'direct_message') {
    assertId(options.peerId, 'storage.peerId');
    if (options.peerId === ownerId) {
      throw new Error('لا يمكن مشاركة مرفق رسالة خاصة مع نفس المرسل فقط');
    }
    return [
      Permission.read(Role.user(ownerId)),
      Permission.read(Role.user(options.peerId)),
      Permission.delete(Role.user(ownerId))
    ];
  }

  if (visibility === 'social') {
    const socialReadRole = getSocialReadRole(flags);
    return [
      Permission.read(socialReadRole),
      Permission.delete(Role.user(ownerId))
    ];
  }

  throw new Error(`سياسة خصوصية غير مدعومة للملف: ${visibility}`);
}

export function validatePermissionsConsistency(flags = DECISION_FLAGS) {
  const policies = buildTablePolicies(flags);
  const errors = [];
  const privateTables = [
    TABLES.MATCH_PROFILES,
    TABLES.MATCH_LIKES,
    TABLES.MATCH_PASSES,
    TABLES.MATCH_BLOCKS,
    TABLES.MATCH_REPORTS,
    TABLES.MESSAGES,
    TABLES.USER_SETTINGS,
    TABLES.NOTIFICATIONS,
    TABLES.SAVED_POSTS,
    TABLES.HIDDEN_ITEMS
  ];

  for (const [tableId, policy] of Object.entries(policies)) {
    if (!policy.rowSecurity) {
      errors.push(`الجدول ${tableId} لا يفعّل rowSecurity`);
    }
    const hasTableRead = policy.tablePermissions.some(p => p.startsWith('read('));
    const hasTableWrite = policy.tablePermissions.some(p =>
      p.startsWith('create(') || p.startsWith('update(') || p.startsWith('delete(')
    );
    if (hasTableWrite) {
      errors.push(`الجدول ${tableId} يحتوي صلاحية كتابة/حذف على مستوى الجدول وهذا ممنوع أمنياً`);
    }
    if (privateTables.includes(tableId) && hasTableRead) {
      errors.push(`الجدول الخاص ${tableId} يمنح صلاحية قراءة على مستوى الجدول وهذا يكشف صفوفاً خاصة`);
    }
    if (policy.clientUpdateAllowed) {
      errors.push(`الجدول ${tableId} يسمح بالتحديث المباشر من المتصفح رغم عدم وجود Column-Level ACL في Appwrite`);
    }
  }

  if (flags.MATCH_REPORTS_ACCESS === 'admins_team' && !flags.ADMINS_TEAM_ID) {
    errors.push('تم تفعيل SX_MATCH_REPORTS_ACCESS=admins_team دون تحديد SX_ADMINS_TEAM_ID');
  }

  const msgPerms = generateRowPermissions(TABLES.MESSAGES, { sender_id: 'u1', receiver_id: 'u2' }, flags);
  if (msgPerms.some(p => p.startsWith('update(') || p.includes('any') || p.includes('users'))) {
    errors.push('صلاحيات صف messages تسمح بالتحديث أو القراءة العامة وهذا خرق أمني');
  }

  const bucketSpec = getStorageBucketPermissions();
  if (!bucketSpec.fileSecurity || bucketSpec.bucketPermissions.some(p => p.startsWith('read('))) {
    errors.push('باكت التخزين لا يجب أن يمنح أي صلاحية read على مستوى الباكت عند تفعيل fileSecurity');
  }

  const privateFilePerms = generateFilePermissions('u1', 'private', { flags });
  if (privateFilePerms.some(p => p.includes('users') || p.includes('any'))) {
    errors.push('صلاحيات الملف الخاص تحتوي قراءة عامة أو لجميع المستخدمين');
  }

  return { valid: errors.length === 0, errors };
}
