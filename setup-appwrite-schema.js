/**
 * SocialX - Appwrite TablesDB Schema Setup, Storage Auditor & Deep Verifier (v4)
 *
 * ملاحظة تنفيذ صارمة:
 * - الوضع الافتراضي دائماً: Dry-Run (فحص محلي أو مقارنة عن بُعد دون أي تعديل نهائياً).
 * - يُحظر الجمع بين --apply و --dry-run.
 * - يُحظر تماماً حذف أي جدول أو عمود أو فهرس أو ملف تخزين.
 * - يستخدم node-appwrite v32.6+ الرسمي بدون أي دوال deprecated (يستخدم createVarcharColumn و TablesDBIndexType و OrderBy).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Client,
  TablesDB,
  Storage,
  Query,
  TablesDBIndexType,
  OrderBy
} from 'node-appwrite';
import {
  APPWRITE_PUBLIC_CONFIG,
  DEFAULT_DECISION_FLAGS,
  STORAGE_SPEC,
  MATCH_RULES,
  TABLES,
  getServerAppwriteConfig,
  getServerDecisionFlags
} from './appwrite/server-config.js';
import {
  buildTablePolicies,
  getStorageBucketPermissions,
  validatePermissionsConsistency
} from './appwrite/permissions.js';

export const DECISION_FLAGS = DEFAULT_DECISION_FLAGS;

// ==========================================
// 1. تحليل معاملات سطر الأوامر (CLI Flags)
// ==========================================
export function parseCliFlags(argv = process.argv.slice(2), env = process.env) {
  const hasApply = argv.includes('--apply');
  const hasDryRun = argv.includes('--dry-run');

  if (hasApply && hasDryRun) {
    throw new Error('تعارض في المعاملات: لا يمكن تمرير --apply و --dry-run معاً.');
  }

  const srvCfg = getServerAppwriteConfig(env);
  const decisionFlags = getServerDecisionFlags(env);

  if (hasApply && !srvCfg.apiKey) {
    throw new Error('لا يمكن تشغيل --apply بدون APPWRITE_API_KEY صالح.');
  }

  return {
    isApplyMode: hasApply,
    isDryRunMode: !hasApply,
    endpoint: srvCfg.endpoint,
    projectId: srvCfg.projectId,
    databaseId: srvCfg.databaseId,
    databaseName: srvCfg.databaseName,
    storageBucketId: srvCfg.storageBucketId,
    apiKey: srvCfg.apiKey,
    decisionFlags,
    ledgerPath: env.SX_SCHEMA_LEDGER_PATH || path.resolve(process.cwd(), '.appwrite-schema-ledger.json')
  };
}

// ==========================================
// 2. بناء تعريف المخطط الشامل (16 جدولاً متوافقاً مع TablesDB v1.9+ والكود الأصلي)
// ==========================================
export function buildSchemaDefinitions(flags = DECISION_FLAGS) {
  const policies = buildTablePolicies(flags);

  const rawTables = [
    {
      tableId: TABLES.PROFILES,
      name: 'User Profiles',
      description: 'الملفات الشخصية للمستخدمين وأسماء العرض والنبذة والصورة الشخصية',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'معرف المستخدم في Auth' },
        { key: 'username', type: 'varchar', size: 30, required: true, description: 'اسم المستخدم الفريد' },
        { key: 'bio', type: 'varchar', size: 150, required: false, description: 'النبذة التعريفية (حتى 150 حرف)' },
        { key: 'avatar_url', type: 'varchar', size: 500, required: false, description: 'رابط الصورة الشخصية' },
        { key: 'created_at', type: 'datetime', required: true, description: 'تاريخ إنشاء الحساب' }
      ],
      indexes: [
        { key: 'unique_user_id', type: TablesDBIndexType.Unique, columns: ['user_id'], orders: [OrderBy.Asc] },
        { key: 'unique_username', type: TablesDBIndexType.Unique, columns: ['username'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.POSTS,
      name: 'Posts',
      description: 'منشورات المستخدمين (نص حتى 1500، صور، فيديو/ريلز، edited_at)',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'صاحب المنشور' },
        { key: 'content', type: 'varchar', size: 1500, required: false, description: 'نص المنشور (حتى 1500 حرف)' },
        { key: 'image_url', type: 'varchar', size: 500, required: false, description: 'رابط صورة المنشور أو غلاف الفيديو' },
        { key: 'video_url', type: 'varchar', size: 500, required: false, description: 'رابط الفيديو أو الريل' },
        { key: 'created_at', type: 'datetime', required: true, description: 'تاريخ النشر' },
        { key: 'edited_at', type: 'datetime', required: false, description: 'تاريخ آخر تعديل للمنشور' }
      ],
      indexes: [
        { key: 'idx_posts_user', type: TablesDBIndexType.Key, columns: ['user_id'], orders: [OrderBy.Asc] },
        { key: 'idx_posts_created', type: TablesDBIndexType.Key, columns: ['created_at'], orders: [OrderBy.Desc] }
      ]
    },
    {
      tableId: TABLES.POST_LIKES,
      name: 'Post Likes',
      description: 'إعجابات المنشورات مع قيد فريد مركب (post_id, user_id)',
      columns: [
        { key: 'post_id', type: 'varchar', size: 36, required: true, description: 'معرف المنشور' },
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'معرف المستخدم' },
        { key: 'created_at', type: 'datetime', required: false, description: 'تاريخ الإعجاب' }
      ],
      indexes: [
        { key: 'unique_post_user_like', type: TablesDBIndexType.Unique, columns: ['post_id', 'user_id'], orders: [OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_likes_post', type: TablesDBIndexType.Key, columns: ['post_id'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.POST_COMMENTS,
      name: 'Post Comments',
      description: 'تعليقات المنشورات والردود المتداخلة وتوثيق التعديل edited_at',
      columns: [
        { key: 'post_id', type: 'varchar', size: 36, required: true, description: 'معرف المنشور' },
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'صاحب التعليق' },
        { key: 'body', type: 'varchar', size: 300, required: true, description: 'نص التعليق (حتى 300 حرف)' },
        { key: 'parent_comment_id', type: 'varchar', size: 36, required: false, description: 'معرف التعليق الأب للردود' },
        { key: 'created_at', type: 'datetime', required: true, description: 'تاريخ التعليق' },
        { key: 'edited_at', type: 'datetime', required: false, description: 'تاريخ تعديل التعليق' }
      ],
      indexes: [
        { key: 'idx_comments_post', type: TablesDBIndexType.Key, columns: ['post_id'], orders: [OrderBy.Asc] },
        { key: 'idx_comments_parent', type: TablesDBIndexType.Key, columns: ['parent_comment_id'], orders: [OrderBy.Asc] },
        { key: 'idx_comments_created', type: TablesDBIndexType.Key, columns: ['created_at'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.FOLLOWS,
      name: 'User Follows',
      description: 'المتابعات بين المستخدمين مع منع التكرار بقيد فريد مركب',
      columns: [
        { key: 'follower_id', type: 'varchar', size: 36, required: true, description: 'المتابع' },
        { key: 'following_id', type: 'varchar', size: 36, required: true, description: 'المتابَع' },
        { key: 'created_at', type: 'datetime', required: false, description: 'تاريخ المتابعة' }
      ],
      indexes: [
        { key: 'unique_follow_pair', type: TablesDBIndexType.Unique, columns: ['follower_id', 'following_id'], orders: [OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_follows_following', type: TablesDBIndexType.Key, columns: ['following_id'], orders: [OrderBy.Asc] },
        { key: 'idx_follows_follower', type: TablesDBIndexType.Key, columns: ['follower_id'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.MATCH_PROFILES,
      name: 'SocialX Match Profiles',
      description: 'ملفات التعارف للبالغين 18+ (مصفوفة interests أصلية، قراءة مغلقة عبر الجدول)',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'معرف المستخدم الفريد' },
        { key: 'display_name', type: 'varchar', size: 40, required: true, description: 'اسم العرض (2-40 حرف)' },
        { key: 'age', type: 'integer', required: true, min: MATCH_RULES.minAge, max: MATCH_RULES.maxAge, description: 'العمر الإلزامي للبالغين (18-100 سنة)' },
        { key: 'city', type: 'varchar', size: 80, required: false, description: 'المدينة' },
        { key: 'bio', type: 'varchar', size: 500, required: false, description: 'النبذة التعريفية' },
        { key: 'interests', type: 'varchar', size: 60, array: true, required: false, description: 'مصفوفة الاهتمامات (حتى 10 عناصر)' },
        { key: 'photo_url', type: 'varchar', size: 500, required: false, description: 'رابط صورة التعارف' },
        // ملاحظة Appwrite الهامة: لا يُسمح بتمرير xdefault عند required: true، لذا نضبط required: false + xdefault: true
        { key: 'visible', type: 'boolean', required: false, xdefault: true, description: 'إظهار الملف في الاكتشاف (افتراضي true)' }
      ],
      indexes: [
        { key: 'unique_match_user', type: TablesDBIndexType.Unique, columns: ['user_id'], orders: [OrderBy.Asc] },
        { key: 'idx_match_visible', type: TablesDBIndexType.Key, columns: ['visible'], orders: [OrderBy.Asc] },
        { key: 'idx_match_city', type: TablesDBIndexType.Key, columns: ['city'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.MATCH_LIKES,
      name: 'Match Likes',
      description: 'إعجابات التعارف السرية لاكتشاف التطابق المتبادل على الخادم فقط',
      columns: [
        { key: 'from_user', type: 'varchar', size: 36, required: true, description: 'المرسل' },
        { key: 'to_user', type: 'varchar', size: 36, required: true, description: 'المستهدف' },
        { key: 'created_at', type: 'datetime', required: false, description: 'تاريخ الإعجاب' }
      ],
      indexes: [
        { key: 'unique_match_like_pair', type: TablesDBIndexType.Unique, columns: ['from_user', 'to_user'], orders: [OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_mlikes_from', type: TablesDBIndexType.Key, columns: ['from_user'], orders: [OrderBy.Asc] },
        { key: 'idx_mlikes_to', type: TablesDBIndexType.Key, columns: ['to_user'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.MATCH_PASSES,
      name: 'Match Passes',
      description: 'سجل التخطيات السري لعدم تكرار عرض البطاقات المتخطاة',
      columns: [
        { key: 'from_user', type: 'varchar', size: 36, required: true, description: 'المستخدم المتخطي' },
        { key: 'to_user', type: 'varchar', size: 36, required: true, description: 'المستخدم المتخطى عليه' },
        { key: 'created_at', type: 'datetime', required: false, description: 'تاريخ التخطي' }
      ],
      indexes: [
        { key: 'unique_match_pass_pair', type: TablesDBIndexType.Unique, columns: ['from_user', 'to_user'], orders: [OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_mpasses_from', type: TablesDBIndexType.Key, columns: ['from_user'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.MATCH_BLOCKS,
      name: 'Match Blocks',
      description: 'سجلات الحظر ثنائية الاتجاه للمستخدمين',
      columns: [
        { key: 'blocker', type: 'varchar', size: 36, required: true, description: 'صاحب الحظر' },
        { key: 'blocked', type: 'varchar', size: 36, required: true, description: 'الشخص المحظور' },
        { key: 'created_at', type: 'datetime', required: false, description: 'تاريخ الحظر' }
      ],
      indexes: [
        { key: 'unique_match_block_pair', type: TablesDBIndexType.Unique, columns: ['blocker', 'blocked'], orders: [OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_mblocks_blocker', type: TablesDBIndexType.Key, columns: ['blocker'], orders: [OrderBy.Asc] },
        { key: 'idx_mblocks_blocked', type: TablesDBIndexType.Key, columns: ['blocked'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.MATCH_REPORTS,
      name: 'Match Reports',
      description: 'بلاغات الأمان المعزولة تماماً عن المستخدمين',
      columns: [
        { key: 'reporter', type: 'varchar', size: 36, required: true, description: 'صاحب البلاغ' },
        { key: 'reported', type: 'varchar', size: 36, required: true, description: 'المبلّغ عنه' },
        { key: 'reason', type: 'varchar', size: 500, required: true, description: 'سبب البلاغ (5-500 حرف)' },
        { key: 'created_at', type: 'datetime', required: false, description: 'تاريخ البلاغ' }
      ],
      indexes: [
        { key: 'idx_mreports_reporter', type: TablesDBIndexType.Key, columns: ['reporter'], orders: [OrderBy.Asc] },
        { key: 'idx_mreports_reported', type: TablesDBIndexType.Key, columns: ['reported'], orders: [OrderBy.Asc] },
        { key: 'idx_mreports_created', type: TablesDBIndexType.Key, columns: ['created_at'], orders: [OrderBy.Desc] }
      ]
    },
    {
      tableId: TABLES.MESSAGES,
      name: 'Messages',
      description: 'المراسلات الخاصة بين المتطابقين مع read_at المحمي عبر Function',
      columns: [
        { key: 'sender_id', type: 'varchar', size: 36, required: true, description: 'المرسل' },
        { key: 'receiver_id', type: 'varchar', size: 36, required: true, description: 'المستقبل' },
        { key: 'message', type: 'varchar', size: 500, required: true, description: 'نص الرسالة (حتى 500 حرف)' },
        { key: 'read_at', type: 'datetime', required: false, description: 'وقت قراءة الرسالة' },
        { key: 'created_at', type: 'datetime', required: true, description: 'وقت الإرسال' }
      ],
      indexes: [
        { key: 'idx_msg_sender', type: TablesDBIndexType.Key, columns: ['sender_id'], orders: [OrderBy.Asc] },
        { key: 'idx_msg_receiver', type: TablesDBIndexType.Key, columns: ['receiver_id'], orders: [OrderBy.Asc] },
        { key: 'idx_msg_pair_created', type: TablesDBIndexType.Key, columns: ['sender_id', 'receiver_id', 'created_at'], orders: [OrderBy.Asc, OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_msg_created', type: TablesDBIndexType.Key, columns: ['created_at'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.STORIES,
      name: 'Stories',
      description: 'القصص المؤقتة (24 ساعة) مع تصفية expires_at',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'صاحب القصة' },
        { key: 'media_url', type: 'varchar', size: 500, required: true, description: 'رابط الوسائط' },
        { key: 'kind', type: 'varchar', size: 20, required: true, description: 'image أو video' },
        { key: 'caption', type: 'varchar', size: 200, required: false, description: 'وصف القصة' },
        { key: 'created_at', type: 'datetime', required: true, description: 'وقت الإنشاء' },
        { key: 'expires_at', type: 'datetime', required: true, description: 'وقت الانتهاء (+24 ساعة)' }
      ],
      indexes: [
        { key: 'idx_stories_user', type: TablesDBIndexType.Key, columns: ['user_id'], orders: [OrderBy.Asc] },
        { key: 'idx_stories_expires', type: TablesDBIndexType.Key, columns: ['expires_at'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.USER_SETTINGS,
      name: 'User Settings',
      description: 'تفضيلات وإعدادات المستخدم الخاصة (JSON)',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'المستخدم المالك' },
        { key: 'data', type: 'varchar', size: 5000, required: true, description: 'بيانات الإعدادات JSON' },
        { key: 'updated_at', type: 'datetime', required: true, description: 'وقت التحديث الأخير' }
      ],
      indexes: [
        { key: 'unique_settings_user', type: TablesDBIndexType.Unique, columns: ['user_id'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.NOTIFICATIONS,
      name: 'Notifications',
      description: 'إشعارات التفاعلات والمتابعات والتطابقات الموثقة والممنوعة من التكرار عبر event_key',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'المستلم' },
        { key: 'actor_id', type: 'varchar', size: 36, required: true, description: 'المستخدم الفاعل' },
        { key: 'type', type: 'varchar', size: 30, required: true, description: 'like | comment | follow | match' },
        { key: 'body', type: 'varchar', size: 300, required: false, description: 'نص الإشعار' },
        { key: 'event_key', type: 'varchar', size: 120, required: false, description: 'مفتاح فريد لمنع تكرار الإشعار للحدث نفسه' },
        // ملاحظة Appwrite: لا يُسمح بتمرير xdefault عند required: true
        { key: 'read', type: 'boolean', required: false, xdefault: false, description: 'حالة القراءة (افتراضي false)' },
        { key: 'created_at', type: 'datetime', required: true, description: 'وقت الإشعار' }
      ],
      indexes: [
        { key: 'idx_notifs_user', type: TablesDBIndexType.Key, columns: ['user_id'], orders: [OrderBy.Asc] },
        { key: 'idx_notifs_read', type: TablesDBIndexType.Key, columns: ['read'], orders: [OrderBy.Asc] },
        { key: 'idx_notifs_created', type: TablesDBIndexType.Key, columns: ['created_at'], orders: [OrderBy.Desc] },
        { key: 'unique_notif_event', type: TablesDBIndexType.Unique, columns: ['event_key'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.SAVED_POSTS,
      name: 'Saved Posts (Cross-Device)',
      description: 'المنشورات المحفوظة للمستخدم للمزامنة بين الأجهزة',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'صاحب الحفظ' },
        { key: 'post_id', type: 'varchar', size: 36, required: true, description: 'معرف المنشور' },
        { key: 'created_at', type: 'datetime', required: true, description: 'تاريخ الحفظ' }
      ],
      indexes: [
        { key: 'unique_saved_pair', type: TablesDBIndexType.Unique, columns: ['user_id', 'post_id'], orders: [OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_saved_user', type: TablesDBIndexType.Key, columns: ['user_id'], orders: [OrderBy.Asc] }
      ]
    },
    {
      tableId: TABLES.HIDDEN_ITEMS,
      name: 'Hidden Items (Cross-Device)',
      description: 'المنشورات والتعليقات المخفية للمستخدم',
      columns: [
        { key: 'user_id', type: 'varchar', size: 36, required: true, description: 'المستخدم' },
        { key: 'target_id', type: 'varchar', size: 36, required: true, description: 'معرف العنصر' },
        { key: 'target_type', type: 'varchar', size: 20, required: true, description: 'post أو comment' },
        { key: 'created_at', type: 'datetime', required: true, description: 'تاريخ الإخفاء' }
      ],
      indexes: [
        { key: 'unique_hidden_pair', type: TablesDBIndexType.Unique, columns: ['user_id', 'target_id', 'target_type'], orders: [OrderBy.Asc, OrderBy.Asc, OrderBy.Asc] },
        { key: 'idx_hidden_user', type: TablesDBIndexType.Key, columns: ['user_id'], orders: [OrderBy.Asc] }
      ]
    }
  ];

  return rawTables.map(t => {
    const policy = policies[t.tableId];
    return {
      ...t,
      rowSecurity: policy.rowSecurity,
      permissions: policy.tablePermissions,
      clientCreateAllowed: policy.clientCreateAllowed,
      clientUpdateAllowed: policy.clientUpdateAllowed,
      clientDeleteAllowed: policy.clientDeleteAllowed,
      generateRowPermissions: policy.generateRowPermissions
    };
  });
}

export const SCHEMA_DEFINITIONS = buildSchemaDefinitions();

// ==========================================
// 3. التحقق الذاتي المسبق من سلامة المخطط قبل أي اتصال أو إنشاء (Pre-Flight Validation)
// ==========================================
export function validateSchemaDefinitions(schema = SCHEMA_DEFINITIONS, flags = DECISION_FLAGS) {
  const errors = [];
  const seenTables = new Set();

  const permCheck = validatePermissionsConsistency(flags);
  if (!permCheck.valid) {
    errors.push(...permCheck.errors);
  }

  const validIndexTypes = new Set(Object.values(TablesDBIndexType));
  const validOrders = new Set(Object.values(OrderBy));

  for (const table of schema) {
    if (!table.tableId || seenTables.has(table.tableId)) {
      errors.push(`معرف جدول مكرر أو مفقود: ${table.tableId}`);
      continue;
    }
    seenTables.add(table.tableId);

    const colKeys = new Set();
    for (const col of table.columns) {
      if (!col.key || colKeys.has(col.key)) {
        errors.push(`مفتاح عمود مكرر أو مفقود في ${table.tableId}: ${col.key}`);
      }
      colKeys.add(col.key);

      // قاعدة Appwrite الإلزامية: يمنع وضع xdefault مع required: true
      if (col.required && col.xdefault !== undefined && col.xdefault !== null) {
        errors.push(`خطأ Appwrite إلزامي في ${table.tableId}.${col.key}: لا يمكن تعيين xdefault عند required: true`);
      }

      if (col.type === 'varchar') {
        if (!Number.isInteger(col.size) || col.size < 1 || col.size > 16381) {
          errors.push(`حجم varchar غير صالح في ${table.tableId}.${col.key}: ${col.size}`);
        }
      } else if (!['text', 'integer', 'boolean', 'datetime'].includes(col.type)) {
        errors.push(`نوع عمود غير مدعوم في ${table.tableId}.${col.key}: ${col.type}`);
      }
    }

    const idxKeys = new Set();
    for (const idx of table.indexes) {
      if (!idx.key || idxKeys.has(idx.key)) {
        errors.push(`مفتاح فهرس مكرر أو مفقود في ${table.tableId}: ${idx.key}`);
      }
      idxKeys.add(idx.key);

      if (!validIndexTypes.has(idx.type)) {
        errors.push(`نوع فهرس غير صالح في ${table.tableId}.${idx.key}: ${idx.type}`);
      }
      if (!Array.isArray(idx.columns) || idx.columns.length === 0) {
        errors.push(`أعمدة الفهرس فارغة في ${table.tableId}.${idx.key}`);
      } else {
        for (const colRef of idx.columns) {
          if (!colKeys.has(colRef)) {
            errors.push(`الفهرس ${table.tableId}.${idx.key} يشير إلى عمود غير موجود: ${colRef}`);
          }
        }
      }
      if (idx.orders) {
        if (idx.orders.length !== idx.columns.length) {
          errors.push(`طول orders لا يطابق columns في ${table.tableId}.${idx.key}`);
        }
        for (const o of idx.orders) {
          if (!validOrders.has(String(o).toLowerCase())) {
            errors.push(`ترتيب فهرس غير صالح في ${table.tableId}.${idx.key}: ${o}`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

// ==========================================
// 4. محرك المقارنة العميقة الصارم (Zero-False-Positive Deep Diffing)
// ==========================================
function normalizePermissions(perms) {
  if (!Array.isArray(perms)) return [];
  return [...perms].map(p => String(p).trim()).filter(Boolean).sort();
}

export function compareTables(desired, existing) {
  const diffs = [];
  if (typeof existing.rowSecurity !== 'boolean') {
    diffs.push('خاصية rowSecurity غير مقروءة من الخادم');
  } else if (existing.rowSecurity !== desired.rowSecurity) {
    diffs.push(`تعارض في rowSecurity: مطلوب [${desired.rowSecurity}] مقابل موجود [${existing.rowSecurity}]`);
  }

  const rawRemotePerms = existing.$permissions ?? existing.permissions;
  if (!Array.isArray(rawRemotePerms)) {
    diffs.push('صلاحيات الجدول ($permissions) غير متوفرة في الاستجابة ولا يمكن افتراض تطابقها');
  } else {
    const desiredPerms = normalizePermissions(desired.permissions).join(',');
    const existingPerms = normalizePermissions(rawRemotePerms).join(',');
    if (desiredPerms !== existingPerms) {
      diffs.push(`تعارض في Table Permissions: مطلوب [${desiredPerms || 'None'}] مقابل موجود [${existingPerms || 'None'}]`);
    }
  }

  if (existing.enabled === false) {
    diffs.push('الجدول معطّل (enabled: false) في Appwrite');
  }

  return diffs;
}

export function compareColumns(desired, existing) {
  const diffs = [];

  if (!existing.type) {
    diffs.push('نوع العمود غير مقروء من الخادم');
  } else if (desired.type !== existing.type) {
    diffs.push(`النوع مختلف: مطلوب [${desired.type}] مقابل موجود [${existing.type}]`);
  }

  // فحص الحجم بالاتجاهين (بما فيها نقص size من الخادم عند وجوده في المطلوب)
  if (desired.size !== undefined) {
    if (existing.size === undefined || existing.size === null) {
      diffs.push(`الحجم مفقود في العمود الموجود: مطلوب [${desired.size}] مقابل موجود [غير محدد]`);
    } else if (Number(desired.size) !== Number(existing.size)) {
      diffs.push(`الحجم مختلف: مطلوب [${desired.size}] مقابل موجود [${existing.size}]`);
    }
  }

  // فحص خاصية المصفوفة array بالاتجاهين
  const desiredArray = Boolean(desired.array);
  const existingArray = Boolean(existing.array);
  if (desiredArray !== existingArray) {
    diffs.push(`خاصية المصفوفة (array) مختلفة: مطلوب [${desiredArray}] مقابل موجود [${existingArray}]`);
  }

  if (typeof existing.required !== 'boolean') {
    diffs.push('خاصية الإلزامية (required) غير مقروءة من الخادم');
  } else if (Boolean(desired.required) !== Boolean(existing.required)) {
    diffs.push(`شرط الإلزامية مختلف: مطلوب [${desired.required}] مقابل موجود [${existing.required}]`);
  }

  // فحص min بالاتجاهين
  if (desired.min !== undefined) {
    if (existing.min === undefined || existing.min === null) {
      diffs.push(`الحد الأدنى (min) مفقود في العمود الموجود: مطلوب [${desired.min}] مقابل موجود [غير محدد]`);
    } else if (Number(desired.min) !== Number(existing.min)) {
      diffs.push(`الحد الأدنى مختلف: مطلوب [${desired.min}] مقابل موجود [${existing.min}]`);
    }
  } else if (existing.min !== undefined && existing.min !== null) {
    diffs.push(`حد أدنى غير متوقع في العمود الموجود: [${existing.min}]`);
  }

  // فحص max بالاتجاهين
  if (desired.max !== undefined) {
    if (existing.max === undefined || existing.max === null) {
      diffs.push(`الحد الأقصى (max) مفقود في العمود الموجود: مطلوب [${desired.max}] مقابل موجود [غير محدد]`);
    } else if (Number(desired.max) !== Number(existing.max)) {
      diffs.push(`الحد الأقصى مختلف: مطلوب [${desired.max}] مقابل موجود [${existing.max}]`);
    }
  } else if (existing.max !== undefined && existing.max !== null) {
    diffs.push(`حد أقصى غير متوقع في العمود الموجود: [${existing.max}]`);
  }

  // فحص default بالاتجاهين (مع مراعاة xdefault -> default في نموذج Appwrite)
  const desiredDefault = desired.xdefault !== undefined ? desired.xdefault : desired.default;
  const existingDefault = existing.default !== undefined ? existing.default : existing.xdefault;
  if (desiredDefault !== undefined) {
    if (existingDefault === undefined || existingDefault === null) {
      diffs.push(`القيمة الافتراضية مفقودة في العمود الموجود: مطلوب [${desiredDefault}] مقابل موجود [غير محدد]`);
    } else if (desiredDefault !== existingDefault) {
      diffs.push(`القيمة الافتراضية مختلفة: مطلوب [${desiredDefault}] مقابل موجود [${existingDefault}]`);
    }
  } else if (existingDefault !== undefined && existingDefault !== null) {
    diffs.push(`قيمة افتراضية غير متوقعة في العمود الموجود: [${existingDefault}]`);
  }

  if (existing.status && existing.status !== 'available') {
    diffs.push(`حالة العمود ليست متاحة (status: ${existing.status}${existing.error ? ' | ' + existing.error : ''})`);
  }

  return diffs;
}

export function compareIndexes(desired, existing) {
  const diffs = [];

  const desiredType = String(desired.type || '').toLowerCase();
  const existingType = String(existing.type || '').toLowerCase();
  if (!existingType || desiredType !== existingType) {
    diffs.push(`نوع الفهرس مختلف: مطلوب [${desiredType}] مقابل موجود [${existingType || 'غير محدد'}]`);
  }

  const desiredCols = (desired.columns || []).join(',');
  const rawExistingCols = existing.columns || existing.attributes;
  if (!Array.isArray(rawExistingCols)) {
    diffs.push('أعمدة الفهرس غير مقروءة من الخادم');
  } else {
    const existingCols = rawExistingCols.join(',');
    if (desiredCols !== existingCols) {
      diffs.push(`أعمدة الفهرس مختلفة: مطلوب [${desiredCols}] مقابل موجود [${existingCols}]`);
    }
  }

  // فحص الترتيب orders بالاتجاهين (بدون حساسية حالة الأحرف)
  const desiredOrders = (desired.orders || []).map(o => String(o).toLowerCase()).join(',');
  const existingOrders = Array.isArray(existing.orders)
    ? existing.orders.map(o => String(o).toLowerCase()).join(',')
    : '';
  if (desiredOrders !== existingOrders) {
    diffs.push(`ترتيب الفهرسة (orders) مختلف: مطلوب [${desiredOrders || 'None'}] مقابل موجود [${existingOrders || 'None'}]`);
  }

  if (existing.status && existing.status !== 'available') {
    diffs.push(`حالة الفهرس ليست متاحة (status: ${existing.status}${existing.error ? ' | ' + existing.error : ''})`);
  }

  return diffs;
}

const DANGEROUS_BUCKET_EXTENSIONS = new Set([
  'html', 'htm', 'js', 'mjs', 'cjs', 'svg', 'exe', 'bat', 'cmd', 'sh', 'php', 'jsp', 'asp', 'aspx', 'dll'
]);

export function compareStorageBucket(spec = STORAGE_SPEC, remoteBucket, flags = DECISION_FLAGS) {
  const desiredPerms = getStorageBucketPermissions(flags).bucketPermissions;
  if (!remoteBucket) {
    return {
      exists: false,
      diffs: [`باكت التخزين [${spec.bucketId}] غير موجود في Appwrite`],
      criticalSecurityFailures: [],
      expectedPermissionsNote: desiredPerms.join(', ')
    };
  }

  const diffs = [];
  const criticalSecurityFailures = [];

  if (remoteBucket.enabled === false) {
    diffs.push('باكت التخزين معطّل (enabled: false)');
  }
  if (remoteBucket.fileSecurity !== spec.fileSecurity) {
    const msg = `خرق عزل الملفات (fileSecurity): مطلوب [${spec.fileSecurity}] مقابل موجود [${remoteBucket.fileSecurity}]`;
    diffs.push(msg);
    criticalSecurityFailures.push(msg);
  }
  if (typeof remoteBucket.maximumFileSize !== 'number' || remoteBucket.maximumFileSize < spec.maximumFileSize) {
    diffs.push(`الحد الأقصى لحجم الملف أقل من المطلوب (30MB): موجود [${remoteBucket.maximumFileSize}]`);
  }

  const allowedSet = new Set(spec.allowedFileExtensions.map(e => String(e).toLowerCase()));
  const existingExts = new Set((remoteBucket.allowedFileExtensions || []).map(e => String(e).toLowerCase()));
  const missingExts = spec.allowedFileExtensions.filter(ext => !existingExts.has(ext));
  if (missingExts.length > 0) {
    diffs.push(`امتدادات ملفات ناقصة في الباكت: ${missingExts.join(', ')}`);
  }
  const unexpectedExts = [...existingExts].filter(ext => !allowedSet.has(ext));
  if (unexpectedExts.length > 0) {
    diffs.push(`امتدادات غير معتمدة في الباكت: ${unexpectedExts.join(', ')}`);
    const dangerousFound = unexpectedExts.filter(ext => DANGEROUS_BUCKET_EXTENSIONS.has(ext));
    if (dangerousFound.length > 0) {
      criticalSecurityFailures.push(`خطر XSS/تنفيذ ملفات: امتدادات خطرة مفعلة في الباكت [${dangerousFound.join(', ')}]`);
    }
  }

  if (spec.compression && remoteBucket.compression !== spec.compression) {
    diffs.push(`الضغط compression مختلف: مطلوب [${spec.compression}] مقابل موجود [${remoteBucket.compression}]`);
  }
  if (remoteBucket.antivirus !== spec.antivirus) {
    diffs.push(`فحص الفيروسات antivirus مختلف: مطلوب [${spec.antivirus}] مقابل موجود [${remoteBucket.antivirus}]`);
  }
  if (remoteBucket.encryption !== spec.encryption) {
    diffs.push(`التشفير encryption مختلف: مطلوب [${spec.encryption}] مقابل موجود [${remoteBucket.encryption}]`);
  }
  if (remoteBucket.transformations !== spec.transformations) {
    diffs.push(`تحويلات الوسائط transformations مختلف: مطلوب [${spec.transformations}] مقابل موجود [${remoteBucket.transformations}]`);
  }
  if (remoteBucket.stripMetadata !== spec.stripMetadata) {
    diffs.push(`إزالة البيانات الوصفية stripMetadata مختلف: مطلوب [${spec.stripMetadata}] مقابل موجود [${remoteBucket.stripMetadata}]`);
  }

  const remotePerms = normalizePermissions(remoteBucket.$permissions ?? remoteBucket.permissions);
  if (remotePerms.length === 0) {
    diffs.push('صلاحيات باكت التخزين فارغة (لن يتمكن المستخدمون من رفع الوسائط)');
  }
  if (remotePerms.includes('read("any")') || remotePerms.includes('read("users")')) {
    const msg = 'خرق أمني حرج: باكت التخزين يمنح صلاحية read على مستوى الباكت مما يتجاوز fileSecurity ويكشف الملفات الخاصة عبر fileId';
    diffs.push(msg);
    criticalSecurityFailures.push(msg);
  }
  if (!remotePerms.includes('create("users")')) {
    diffs.push('صلاحيات الباكت تفتقد create("users") المطلوبة لرفع الوسائط من الحسابات المصادق عليها');
  }
  const broadWritePerms = remotePerms.filter(p => p.startsWith('update(') || p.startsWith('delete('));
  if (broadWritePerms.length > 0) {
    diffs.push(`صلاحيات تعديل/حذف واسعة على مستوى الباكت يجب إزالتها: ${broadWritePerms.join(', ')}`);
  }

  return {
    exists: true,
    diffs,
    criticalSecurityFailures,
    expectedPermissionsNote: desiredPerms.join(', ')
  };
}

/**
 * مقارنة شاملة تنتج مصنفاً دقيقاً: matched / missing / conflicts / extra
 */
export function runDeepDiff({ schema = SCHEMA_DEFINITIONS, remoteTables = new Map(), remoteColumns = new Map(), remoteIndexes = new Map(), remoteBucket = null, flags = DECISION_FLAGS }) {
  const storageAudit = compareStorageBucket(STORAGE_SPEC, remoteBucket, flags);
  const report = {
    tables: [],
    extraTables: [],
    storage: storageAudit,
    summary: {
      totalSchemaTables: schema.length,
      matchedTables: 0,
      missingTables: 0,
      conflictItems: 0,
      storageConflicts: storageAudit.diffs.length,
      criticalSecurityFailures: storageAudit.criticalSecurityFailures.length,
      missingColumns: 0,
      missingIndexes: 0,
      extraTables: 0,
      extraColumns: 0,
      extraIndexes: 0
    }
  };

  const definedTableIds = new Set(schema.map(t => t.tableId));
  for (const [remoteId, remoteTbl] of remoteTables.entries()) {
    if (!definedTableIds.has(remoteId)) {
      report.extraTables.push({ tableId: remoteId, name: remoteTbl.name || '' });
      report.summary.extraTables++;
    }
  }

  for (const table of schema) {
    const existingTable = remoteTables.get(table.tableId);
    if (!existingTable) {
      report.summary.missingTables++;
      report.summary.missingColumns += table.columns.length;
      report.summary.missingIndexes += table.indexes.length;
      report.tables.push({
        tableId: table.tableId,
        status: 'missing',
        tableDiffs: [],
        columns: { matched: [], missing: table.columns.map(c => c.key), conflicts: [], extra: [] },
        indexes: { matched: [], missing: table.indexes.map(i => i.key), conflicts: [], extra: [] }
      });
      continue;
    }

    report.summary.matchedTables++;
    const tableDiffs = compareTables(table, existingTable);
    report.summary.conflictItems += tableDiffs.length;

    const existingColsMap = remoteColumns.get(table.tableId) || new Map();
    const desiredColKeys = new Set(table.columns.map(c => c.key));
    const colResult = { matched: [], missing: [], conflicts: [], extra: [] };

    for (const col of table.columns) {
      const existingCol = existingColsMap.get(col.key);
      if (!existingCol) {
        colResult.missing.push(col.key);
        report.summary.missingColumns++;
      } else {
        const cDiffs = compareColumns(col, existingCol);
        if (cDiffs.length > 0) {
          colResult.conflicts.push({ key: col.key, diffs: cDiffs });
          report.summary.conflictItems += cDiffs.length;
        } else {
          colResult.matched.push(col.key);
        }
      }
    }
    for (const remoteColKey of existingColsMap.keys()) {
      if (!desiredColKeys.has(remoteColKey)) {
        colResult.extra.push(remoteColKey);
        report.summary.extraColumns++;
      }
    }

    const existingIdxsMap = remoteIndexes.get(table.tableId) || new Map();
    const desiredIdxKeys = new Set(table.indexes.map(i => i.key));
    const idxResult = { matched: [], missing: [], conflicts: [], extra: [] };

    for (const idx of table.indexes) {
      const existingIdx = existingIdxsMap.get(idx.key);
      if (!existingIdx) {
        idxResult.missing.push(idx.key);
        report.summary.missingIndexes++;
      } else {
        const iDiffs = compareIndexes(idx, existingIdx);
        if (iDiffs.length > 0) {
          idxResult.conflicts.push({ key: idx.key, diffs: iDiffs });
          report.summary.conflictItems += iDiffs.length;
        } else {
          idxResult.matched.push(idx.key);
        }
      }
    }
    for (const remoteIdxKey of existingIdxsMap.keys()) {
      if (!desiredIdxKeys.has(remoteIdxKey)) {
        idxResult.extra.push(remoteIdxKey);
        report.summary.extraIndexes++;
      }
    }

    report.tables.push({
      tableId: table.tableId,
      status: tableDiffs.length || colResult.conflicts.length || idxResult.conflicts.length ? 'conflict' : 'existing',
      tableDiffs,
      columns: colResult,
      indexes: idxResult
    });
  }

  return report;
}

// ==========================================
// 5. قراءة كاملة بصفحات متعددة من Appwrite (Pagination Safe)
// ==========================================
async function fetchAllTables(tablesDB, databaseId) {
  const map = new Map();
  let offset = 0;
  const limit = 100;
  while (true) {
    const res = await tablesDB.listTables({ databaseId, queries: [Query.limit(limit), Query.offset(offset)] });
    const batch = res.tables || [];
    for (const t of batch) map.set(t.$id, t);
    if (batch.length < limit) break;
    offset += limit;
  }
  return map;
}

async function fetchAllColumns(tablesDB, databaseId, tableId) {
  const map = new Map();
  let offset = 0;
  const limit = 100;
  while (true) {
    const res = await tablesDB.listColumns({ databaseId, tableId, queries: [Query.limit(limit), Query.offset(offset)] });
    const batch = res.columns || [];
    for (const c of batch) map.set(c.key, c);
    if (batch.length < limit) break;
    offset += limit;
  }
  return map;
}

async function fetchAllIndexes(tablesDB, databaseId, tableId) {
  const map = new Map();
  let offset = 0;
  const limit = 100;
  while (true) {
    const res = await tablesDB.listIndexes({ databaseId, tableId, queries: [Query.limit(limit), Query.offset(offset)] });
    const batch = res.indexes || [];
    for (const i of batch) map.set(i.key, i);
    if (batch.length < limit) break;
    offset += limit;
  }
  return map;
}

// ==========================================
// 6. سجل الحالة القابل للاستئناف (Resumable Fail-Fast State Ledger)
// ==========================================
export function createLedger(ledgerPath, metadata = {}) {
  const state = {
    startedAt: new Date().toISOString(),
    ...metadata,
    completedSteps: [],
    failedStep: null
  };

  function persist() {
    if (!ledgerPath) return;
    fs.writeFileSync(ledgerPath, JSON.stringify(state, null, 2), 'utf8');
  }

  return {
    recordSuccess(type, target) {
      state.completedSteps.push({ type, target, at: new Date().toISOString() });
      persist();
    },
    recordFailure(type, target, message) {
      state.failedStep = { type, target, error: message, at: new Date().toISOString() };
      persist();
    },
    getState: () => state
  };
}

// ==========================================
// 7. المحرك الرئيسي (Dry-Run & Strict Apply)
// ==========================================
export async function run(argv = process.argv.slice(2), env = process.env) {
  let cli;
  try {
    cli = parseCliFlags(argv, env);
  } catch (err) {
    console.error(`\n❌ ${err.message}\n`);
    process.exit(1);
  }

  console.log('='.repeat(84));
  console.log('  SocialX V5 - Appwrite TablesDB Schema Setup, Storage Auditor & Deep Verifier');
  console.log('='.repeat(84));
  console.log(`- Project ID:     ${cli.projectId}`);
  console.log(`- Database ID:    ${cli.databaseId}`);
  console.log(`- Database Name:  ${cli.databaseName}`);
  console.log(`- Storage Bucket: ${cli.storageBucketId}`);
  console.log(`- Execution Mode: ${cli.isApplyMode ? '🚀 APPLY (التطبيق الصارم)' : '🔍 DRY-RUN (فحص فقط - بدون أي تعديل نهائياً)'}`);
  console.log('='.repeat(84));

  const runtimeSchema = buildSchemaDefinitions(cli.decisionFlags);

  // أولاً: التحقق المحلي الصارم من المخطط والاتساق الأمني
  const selfCheck = validateSchemaDefinitions(runtimeSchema, cli.decisionFlags);
  if (!selfCheck.valid) {
    console.error('\n❌ فشل التحقق الذاتي من سلامة المخطط المحلي:');
    selfCheck.errors.forEach(e => console.error(`   - ${e}`));
    process.exit(1);
  }
  console.log('✅ التحقق الذاتي المحلي من المخطط والصلاحيات (16 جدولاً + سياسة Storage V5): سليم 100%.\n');

  if (!cli.apiKey) {
    console.log('ℹ️ حالة الفحص عن بُعد: [UNVERIFIED] لم يتم تمرير APPWRITE_API_KEY.');
    console.log('   وضع Dry-Run المحلي يعرض المواصفات المطلوبة فقط ولا يفترض مطابقة أي جدول أو باكت في السحابة.\n');
    for (const table of runtimeSchema) {
      console.log(`🔹 [${table.tableId}] (${table.name}) | rowSecurity=${table.rowSecurity}`);
      console.log(`   Table Permissions: ${table.permissions.length ? table.permissions.join(', ') : 'None (مغلق كلياً)'}`);
      console.log(`   Columns (${table.columns.length}): ${table.columns.map(c => `${c.key}:${c.type}${c.array ? '[]' : ''}`).join(', ')}`);
      console.log(`   Indexes (${table.indexes.length}): ${table.indexes.map(i => `${i.key}(${i.type})`).join(', ')}`);
    }
    const bucketSpec = getStorageBucketPermissions(cli.decisionFlags);
    console.log(`\n🪣 مواصفات باكت التخزين [${cli.storageBucketId}] (UNVERIFIED عن بُعد):`);
    console.log(`   fileSecurity=${bucketSpec.fileSecurity} | bucketPermissions=${bucketSpec.bucketPermissions.join(', ')}`);
    console.log(`   allowedExtensions=${STORAGE_SPEC.allowedFileExtensions.join(', ')} | maxBytes=${STORAGE_SPEC.maximumFileSize}`);
    console.log('\n🔒 اكتمل DRY-RUN المحلي بنجاح (Unverified remotely | 0 تغييرات منفذة).');
    return;
  }

  // الاتصال بالخادم وقراءة المخطط وباكت التخزين
  const client = new Client()
    .setEndpoint(cli.endpoint)
    .setProject(cli.projectId)
    .setKey(cli.apiKey);
  const tablesDB = new TablesDB(client);
  const storage = new Storage(client);

  let remoteTables;
  const remoteColumns = new Map();
  const remoteIndexes = new Map();
  let remoteBucket = null;

  console.log('⏳ جاري الاتصال بـ Appwrite لقراءة الجداول والأعمدة والفهارس وباكت التخزين...');
  try {
    await tablesDB.get({ databaseId: cli.databaseId });
    remoteTables = await fetchAllTables(tablesDB, cli.databaseId);
    for (const tableId of remoteTables.keys()) {
      remoteColumns.set(tableId, await fetchAllColumns(tablesDB, cli.databaseId, tableId));
      remoteIndexes.set(tableId, await fetchAllIndexes(tablesDB, cli.databaseId, tableId));
    }
    try {
      remoteBucket = await storage.getBucket({ bucketId: cli.storageBucketId });
    } catch (bucketErr) {
      if (bucketErr?.code === 404) {
        remoteBucket = null;
      } else {
        throw bucketErr;
      }
    }
  } catch (err) {
    console.error(`\n❌ فشل الاتصال أو تعذرت قراءة جزء من المخطط من Appwrite: ${err.message}`);
    console.error('تم إيقاف العملية بالكامل (Fail-Fast).');
    process.exit(1);
  }

  const diffReport = runDeepDiff({
    schema: runtimeSchema,
    remoteTables,
    remoteColumns,
    remoteIndexes,
    remoteBucket,
    flags: cli.decisionFlags
  });

  // طباعة التقرير التفصيلي المصنّف (Matched / Missing / Conflicts & Security / Extra)
  for (const t of diffReport.tables) {
    console.log(`\n🔹 الجدول: ${t.tableId} | التصنيف: ${t.status.toUpperCase()}`);
    if (t.columns.matched.length) console.log(`   ✅ أعمدة متطابقة (Verified Matched): ${t.columns.matched.join(', ')}`);
    if (t.columns.missing.length) console.log(`   ➕ أعمدة ناقصة (Missing): ${t.columns.missing.join(', ')}`);
    t.tableDiffs.forEach(d => console.log(`   ⚠️ تعارض جدول (Conflict): ${d}`));
    t.columns.conflicts.forEach(c => console.log(`   ⚠️ تعارض عمود [${c.key}]: ${c.diffs.join(' | ')}`));
    if (t.columns.extra.length) console.log(`   ℹ️ أعمدة إضافية (Extra غير محذوفة): ${t.columns.extra.join(', ')}`);
    if (t.indexes.matched.length) console.log(`   ✅ فهارس متطابقة (Verified Matched): ${t.indexes.matched.join(', ')}`);
    if (t.indexes.missing.length) console.log(`   ⚡ فهارس ناقصة (Missing): ${t.indexes.missing.join(', ')}`);
    t.indexes.conflicts.forEach(i => console.log(`   ⚠️ تعارض فهرس [${i.key}]: ${i.diffs.join(' | ')}`));
    if (t.indexes.extra.length) console.log(`   ℹ️ فهارس إضافية (Extra غير محذوفة): ${t.indexes.extra.join(', ')}`);
  }

  if (diffReport.extraTables.length > 0) {
    console.log(`\nℹ️ جداول إضافية موجودة في Appwrite وليست ضمن SocialX (لن يتم مساسها): ${diffReport.extraTables.map(e => e.tableId).join(', ')}`);
  }

  console.log(`\n🪣 باكت التخزين [${cli.storageBucketId}]: ${diffReport.storage.exists ? 'موجود' : 'مفقود (Missing)'}`);
  if (diffReport.storage.criticalSecurityFailures.length > 0) {
    diffReport.storage.criticalSecurityFailures.forEach(f => console.log(`   🚨 فشل أمني حرج: ${f}`));
  }
  diffReport.storage.diffs.forEach(d => console.log(`   ⚠️ تعارض باكت: ${d}`));

  console.log('\n📊 الملخص الرقمي الدقيق (Verified Remotely):');
  console.log(JSON.stringify(diffReport.summary, null, 2));

  if (cli.isDryRunMode) {
    console.log('\n🔒 انتهى الفحص في وضع DRY-RUN بنجاح دون أي تعديل على Appwrite أو Supabase.');
    return;
  }

  // ==========================================
  // وضع --apply الصارم (Fail-Fast + سجل الحالة)
  // ==========================================
  if (diffReport.summary.conflictItems > 0 || diffReport.summary.criticalSecurityFailures > 0 || (diffReport.storage.exists && diffReport.storage.diffs.length > 0)) {
    console.error(`\n❌ تم إيقاف التطبيق: يوجد ${diffReport.summary.conflictItems} تعارض مخطط و ${diffReport.summary.storageConflicts} تعارض تخزين (${diffReport.summary.criticalSecurityFailures} حرجة).`);
    console.error('يرجى حل التعارضات يدوياً قبل إعادة تشغيل --apply لضمان عدم تلف البيانات أو كشف الصلاحيات.');
    process.exit(1);
  }

  const ledger = createLedger(cli.ledgerPath, {
    projectId: cli.projectId,
    databaseId: cli.databaseId
  });

  console.log('\n🚀 بدء التطبيق الفعلي مع تدوين سجل الحالة القابل للاستئناف...');
  for (const table of runtimeSchema) {
    if (!remoteTables.has(table.tableId)) {
      try {
        await tablesDB.createTable({
          databaseId: cli.databaseId,
          tableId: table.tableId,
          name: table.name,
          permissions: table.permissions,
          rowSecurity: table.rowSecurity,
          enabled: true
        });
        ledger.recordSuccess('createTable', table.tableId);
      } catch (err) {
        ledger.recordFailure('createTable', table.tableId, err.message);
        console.error(`\n❌ فشل إنشاء الجدول [${table.tableId}]: ${err.message}`);
        console.error(`تم حفظ سجل التقدم في: ${cli.ledgerPath} (ملاحظة: Appwrite لا يدعم rollback تلقائي لعمليات DDL).`);
        process.exit(1);
      }
    }

    const existingCols = remoteColumns.get(table.tableId) || new Map();
    for (const col of table.columns) {
      if (existingCols.has(col.key)) continue;
      try {
        if (col.type === 'varchar') {
          await tablesDB.createVarcharColumn({
            databaseId: cli.databaseId,
            tableId: table.tableId,
            key: col.key,
            size: col.size,
            required: col.required,
            xdefault: col.xdefault,
            array: col.array,
            description: col.description
          });
        } else if (col.type === 'text') {
          await tablesDB.createTextColumn({
            databaseId: cli.databaseId,
            tableId: table.tableId,
            key: col.key,
            required: col.required,
            xdefault: col.xdefault,
            array: col.array,
            description: col.description
          });
        } else if (col.type === 'integer') {
          await tablesDB.createIntegerColumn({
            databaseId: cli.databaseId,
            tableId: table.tableId,
            key: col.key,
            required: col.required,
            min: col.min,
            max: col.max,
            xdefault: col.xdefault,
            description: col.description
          });
        } else if (col.type === 'boolean') {
          await tablesDB.createBooleanColumn({
            databaseId: cli.databaseId,
            tableId: table.tableId,
            key: col.key,
            required: col.required,
            xdefault: col.xdefault,
            description: col.description
          });
        } else if (col.type === 'datetime') {
          await tablesDB.createDatetimeColumn({
            databaseId: cli.databaseId,
            tableId: table.tableId,
            key: col.key,
            required: col.required,
            xdefault: col.xdefault,
            description: col.description
          });
        }
        ledger.recordSuccess('createColumn', `${table.tableId}.${col.key}`);
      } catch (err) {
        ledger.recordFailure('createColumn', `${table.tableId}.${col.key}`, err.message);
        console.error(`\n❌ فشل إنشاء العمود [${table.tableId}.${col.key}]: ${err.message}`);
        console.error(`تم حفظ سجل التقدم القابل للاستئناف في: ${cli.ledgerPath}`);
        process.exit(1);
      }
    }

    const existingIdxs = remoteIndexes.get(table.tableId) || new Map();
    for (const idx of table.indexes) {
      if (existingIdxs.has(idx.key)) continue;
      try {
        await tablesDB.createIndex({
          databaseId: cli.databaseId,
          tableId: table.tableId,
          key: idx.key,
          type: idx.type,
          columns: idx.columns,
          orders: idx.orders,
          description: idx.description
        });
        ledger.recordSuccess('createIndex', `${table.tableId}.${idx.key}`);
      } catch (err) {
        ledger.recordFailure('createIndex', `${table.tableId}.${idx.key}`, err.message);
        console.error(`\n❌ فشل إنشاء الفهرس [${table.tableId}.${idx.key}]: ${err.message}`);
        console.error(`تم حفظ سجل التقدم القابل للاستئناف في: ${cli.ledgerPath}`);
        process.exit(1);
      }
    }
  }

  // إنشاء باكت التخزين socialx_media إذا كان مفقوداً (بدون صلاحية قراءة عامة على مستوى الباكت)
  if (!remoteBucket) {
    try {
      const bucketSpecPerms = getStorageBucketPermissions(cli.decisionFlags);
      remoteBucket = await storage.createBucket({
        bucketId: cli.storageBucketId,
        name: STORAGE_SPEC.name,
        permissions: bucketSpecPerms.bucketPermissions,
        fileSecurity: STORAGE_SPEC.fileSecurity,
        enabled: STORAGE_SPEC.enabled,
        maximumFileSize: STORAGE_SPEC.maximumFileSize,
        allowedFileExtensions: [...STORAGE_SPEC.allowedFileExtensions],
        compression: STORAGE_SPEC.compression,
        encryption: STORAGE_SPEC.encryption,
        antivirus: STORAGE_SPEC.antivirus,
        transformations: STORAGE_SPEC.transformations
      });
      ledger.recordSuccess('createBucket', cli.storageBucketId);
    } catch (err) {
      ledger.recordFailure('createBucket', cli.storageBucketId, err.message);
      console.error(`\n❌ فشل إنشاء باكت التخزين [${cli.storageBucketId}]: ${err.message}`);
      console.error(`تم حفظ سجل التقدم القابل للاستئناف في: ${cli.ledgerPath}`);
      process.exit(1);
    }
  }

  // التحقق البعدي الكامل (Post-Creation Deep Verification)
  console.log('\n🔎 التحقق البعدي الكامل من المخطط في Appwrite...');
  const finalTables = await fetchAllTables(tablesDB, cli.databaseId);
  const finalCols = new Map();
  const finalIdxs = new Map();
  for (const tid of finalTables.keys()) {
    finalCols.set(tid, await fetchAllColumns(tablesDB, cli.databaseId, tid));
    finalIdxs.set(tid, await fetchAllIndexes(tablesDB, cli.databaseId, tid));
  }
  const finalBucket = await storage.getBucket({ bucketId: cli.storageBucketId });
  const postReport = runDeepDiff({
    schema: runtimeSchema,
    remoteTables: finalTables,
    remoteColumns: finalCols,
    remoteIndexes: finalIdxs,
    remoteBucket: finalBucket,
    flags: cli.decisionFlags
  });
  if (
    postReport.summary.missingTables > 0 ||
    postReport.summary.missingColumns > 0 ||
    postReport.summary.missingIndexes > 0 ||
    postReport.summary.conflictItems > 0 ||
    postReport.summary.storageConflicts > 0 ||
    postReport.summary.criticalSecurityFailures > 0
  ) {
    console.error('\n❌ فشل التحقق البعدي: توجد عناصر ناقصة أو متعارضة بعد التطبيق:');
    console.error(JSON.stringify(postReport.summary, null, 2));
    process.exit(1);
  }
  console.log('✅ اكتمل التطبيق والتحقق البعدي بنجاح 100% لجميع الجداول الـ 16 وباكت التخزين.');
}

const isExecutedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isExecutedDirectly) {
  run().catch(err => {
    console.error('\n❌ خطأ غير متوقع:', err);
    process.exit(1);
  });
}
