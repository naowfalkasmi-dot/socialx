/**
 * SocialX - Unified Table & Row Permissions Engine (Appwrite TablesDB)
 *
 * هذا الملف يطبّق الصلاحيات الفعلية على مستوى الجدول وعلى مستوى كل صف (Row Permissions)
 * وعلى مستوى ملفات التخزين (File Permissions) بحيث تُستدعى برمجياً عند كل عملية إنشاء
 * داخل Appwrite Functions، ويُتحقق منها داخل setup-appwrite-schema.js.
 *
 * مبادئ الأمان المطبقة:
 * 1. تفعيل rowSecurity: true على جميع الجداول الـ 16.
 * 2. عدم منح صلاحية Create على الجداول للعميل مباشرة عندما يكون هناك حقل ملكية (user_id / sender_id / ...)
 *    لمنع انتحال هوية المستخدم أو تمرير صلاحيات صف مزورة.
 * 3. عدم منح صلاحية Update على الصف للعميل مباشرة في الجداول التي تحتوي حقولاً حساسة أو غير قابلة للتغيير،
 *    لأن Appwrite لا يدعم تقييد Update على مستوى العمود (Column-Level ACL). التحديثات تمر عبر Functions.
 * 4. إغلاق القراءة على مستوى الجدول (Table Read: []) لأي جدول يحتوي بيانات خاصة أو حساسة أو تتطلب أهلية.
 */

import { Permission, Role } from 'node-appwrite';
import { DECISION_FLAGS, TABLES } from './config.js';

export function getSocialReadRole(flags = DECISION_FLAGS) {
  return flags.SOCIAL_READ_VISIBILITY === 'public_any' ? Role.any() : Role.users();
}

/**
 * تعريف سياسات الجداول الـ 16 (Table-Level & Row-Level)
 */
export function buildTablePolicies(flags = DECISION_FLAGS) {
  const socialReadRole = getSocialReadRole(flags);
  const adminTeamId = flags.MATCH_REPORTS_ACCESS === 'admins_team' && flags.ADMINS_TEAM_ID
    ? flags.ADMINS_TEAM_ID
    : null;

  return {
    [TABLES.PROFILES]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false, // عبر Function manage-profile لضمان user_id = caller
      clientUpdateAllowed: false, // عبر Function manage-profile لمنع تغيير user_id/created_at
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'profiles.user_id');
        return [
          Permission.read(socialReadRole)
        ];
      }
    },

    [TABLES.POSTS]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false, // عبر Function manage-post
      clientUpdateAllowed: false, // عبر Function manage-post (تعديل content و edited_at فقط)
      clientDeleteAllowed: false, // عبر Function manage-post لحذف الوسائط المرتبطة أيضاً
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'posts.user_id');
        return [
          Permission.read(socialReadRole)
        ];
      }
    },

    [TABLES.POST_LIKES]: {
      rowSecurity: true,
      tablePermissions: [Permission.read(socialReadRole)],
      clientCreateAllowed: false, // عبر Function manage-interaction لضمان user_id وتوليد الإشعار
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // الحذف الآمن لإلغاء الإعجاب مسموح لصاحب الإعجاب فقط عبر Row Permission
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
      clientCreateAllowed: false, // عبر Function manage-interaction
      clientUpdateAllowed: false, // عبر Function manage-interaction (تعديل body و edited_at فقط)
      clientDeleteAllowed: true,  // الحذف الآمن مسموح لصاحب التعليق فقط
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
      clientCreateAllowed: false, // عبر Function manage-interaction
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // إلغاء المتابعة مسموح للمتابع فقط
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
      // هام: Table Permissions فارغة تماماً لمنع غير المؤهلين من الاستعلام المباشر أو قراءة الملفات المخفية عبر Realtime
      tablePermissions: [],
      clientCreateAllowed: false, // عبر Function manage-match-profile
      clientUpdateAllowed: false, // عبر Function manage-match-profile
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'match_profiles.user_id');
        // القراءة المباشرة مسموحة لصاحب الملف فقط؛ التصفح للآخرين يتم حصراً عبر Function تتحقق من الأهلية و visible والحظر
        return [
          Permission.read(Role.user(row.user_id))
        ];
      }
    },

    [TABLES.MATCH_LIKES]: {
      rowSecurity: true,
      tablePermissions: [], // مغلق عن العموم والمستلم لمنع كشف الإعجاب السري قبل التطابق
      clientCreateAllowed: false, // عبر Function handle-match-swipe
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // صاحب الإعجاب فقط يمكنه سحبه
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
      clientCreateAllowed: false, // عبر Function handle-match-swipe
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // لإعادة التخطيات من الإعدادات لصاحبها فقط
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
      clientCreateAllowed: false, // عبر Function manage-match-safety (لإزالة الإعجابات المتبادلة أيضاً)
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // إلغاء الحظر لصاحب الحظر فقط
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
      clientCreateAllowed: false, // عبر Function submit-report
      clientUpdateAllowed: false,
      clientDeleteAllowed: false,
      generateRowPermissions: () => {
        if (adminTeamId) {
          return [
            Permission.read(Role.team(adminTeamId)),
            Permission.update(Role.team(adminTeamId))
          ];
        }
        return []; // الخادم والمشرفون عبر Function فقط
      }
    },

    [TABLES.MESSAGES]: {
      rowSecurity: true,
      tablePermissions: [], // مغلق لمنع أي طرف ثالث من القراءة أو Realtime
      clientCreateAllowed: false, // عبر Function send-message-secure (التحقق من التطابق وعدم الحظر)
      clientUpdateAllowed: false, // تحديث read_at يمر حصراً عبر Function لمنع تغيير نص الرسالة أو الهويات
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
      clientCreateAllowed: false, // عبر Function manage-story لفرض expires_at = +24h من الخادم
      clientUpdateAllowed: false,
      clientDeleteAllowed: false, // عبر Function manage-story لحذف الملف من Storage أيضاً
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'stories.user_id');
        return [
          Permission.read(socialReadRole)
        ];
      }
    },

    [TABLES.USER_SETTINGS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false, // عبر Function manage-user-data
      clientUpdateAllowed: false, // عبر Function manage-user-data لمنع تعديل user_id
      clientDeleteAllowed: false,
      generateRowPermissions: (row) => {
        assertId(row.user_id, 'user_settings.user_id');
        return [
          Permission.read(Role.user(row.user_id))
        ];
      }
    },

    [TABLES.NOTIFICATIONS]: {
      rowSecurity: true,
      tablePermissions: [],
      clientCreateAllowed: false, // عبر Function create-notification حصرياً
      clientUpdateAllowed: false, // تحديث read:true عبر Function لمنع تزوير actor_id أو type أو body
      clientDeleteAllowed: true,  // حذف الإشعار مسموح لصاحبه فقط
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
      clientCreateAllowed: false, // عبر Function manage-user-data
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // إلغاء الحفظ لصاحب الحفظ فقط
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
      clientCreateAllowed: false, // عبر Function manage-user-data
      clientUpdateAllowed: false,
      clientDeleteAllowed: true,  // إلغاء الإخفاء لصاحبه فقط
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

/**
 * الدالة الفعلية الموحدة التي تستدعيها Functions لإنشاء مصفوفة الصلاحيات لأي صف جديد
 */
export function generateRowPermissions(tableId, rowData, flags = DECISION_FLAGS) {
  const policies = buildTablePolicies(flags);
  const policy = policies[tableId];
  if (!policy) {
    throw new Error(`جدول غير معرّف في مصفوفة الصلاحيات: ${tableId}`);
  }
  return policy.generateRowPermissions(rowData);
}

/**
 * توليد صلاحيات باكت التخزين socialx_media وصلاحيات الملفات الفردية
 */
export function getStorageBucketPermissions(flags = DECISION_FLAGS) {
  const socialReadRole = getSocialReadRole(flags);
  // القراءة على مستوى الباكت فارغة عند تفعيل fileSecurity: true لضمان عدم قراءة ملفات خاصة إلا بصلاحية الملف
  // والرفع مسموح فقط للمستخدمين المسجلين (أو عبر Function) مع تحديد صلاحيات الملف للمالك
  return {
    fileSecurity: true,
    bucketPermissions: [
      Permission.create(Role.users()),
      Permission.read(socialReadRole) // تنبيه: إذا كانت هناك ملفات خاصة تماماً في الباكت يجب جعل bucket read فارغاً [] وتعيين read على كل ملف
    ],
    recommendedStrictBucketPermissions: [
      Permission.create(Role.users()) // Table/Bucket Read فارغ [] وجميع الملفات تعتمد File Security فردياً
    ]
  };
}

export function generateFilePermissions(ownerId, visibility = 'social', flags = DECISION_FLAGS) {
  assertId(ownerId, 'storage.ownerId');
  const readRole = visibility === 'private'
    ? Role.user(ownerId)
    : visibility === 'match'
      ? Role.users()
      : getSocialReadRole(flags);

  return [
    Permission.read(readRole),
    Permission.delete(Role.user(ownerId))
  ];
}

/**
 * التحقق البرمجي من عدم وجود تعارضات بين صلاحيات الجدول وصلاحيات الصفوف
 */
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
      errors.push(`الجدول ${tableId} يحتوي صلاحية كتابة/حذف عامة على مستوى الجدول وهذا ممنوع أمنياً`);
    }
    if (privateTables.includes(tableId) && hasTableRead) {
      errors.push(`الجدول الخاص ${tableId} يمنح صلاحية قراءة على مستوى الجدول وهذا يكشف صفوفاً خاصة`);
    }
    if (policy.clientUpdateAllowed) {
      errors.push(`الجدول ${tableId} يسمح بالتحديث المباشر من المتصفح رغم عدم وجود Column-Level ACL في Appwrite`);
    }
  }

  // التحقق الفعلي من مخرجات generateRowPermissions لجدول messages الحساس
  const msgPerms = generateRowPermissions(TABLES.MESSAGES, { sender_id: 'u1', receiver_id: 'u2' }, flags);
  if (msgPerms.some(p => p.startsWith('update(') || p.includes('any') || p.includes('users'))) {
    errors.push('صلاحيات صف messages تسمح بالتحديث أو القراءة العامة وهذا خرق أمني');
  }

  return { valid: errors.length === 0, errors };
}
