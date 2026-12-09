/**
 * SocialX V5 - Browser-Safe Public Appwrite Configuration
 *
 * ملاحظة أمان حرجة:
 * - هذا الملف مخصص للمتصفح (بما في ذلك GitHub Pages) ولا يستخدم أي متغيرات أو وحدات خاصة بالخادم.
 * - لا يحتوي على أي سر أو مفتاح إداري.
 */

export const APPWRITE_PUBLIC_CONFIG = Object.freeze({
  endpoint: 'https://fra.cloud.appwrite.io/v1',
  projectId: '6b12205b003a632dc9f6',
  databaseId: '6b1223940018bf1d501d',
  databaseName: 'Production TablesDB',
  storageBucketId: 'socialx_media',
  browserApp: 'SocialX',
  allowedOrigins: ['https://naowfalkasmi-dot.github.io']
});

export const SHADOW_INTEGRATION_CONFIG = Object.freeze({
  version: 'SocialX Shadow V1',
  appwriteMode: 'shadow_sdk',
  authProvider: 'supabase',
  dataProvider: 'supabase',
  sdkVersion: '29.5.0',
  dataMigrationEnabled: false
});

export const AUTH_V1_CONFIG = Object.freeze({
  version: 'SocialX Auth V1',
  provider: 'supabase',
  mode: 'shadow_sdk',
  sdkVersion: '29.5.0',
  emailPasswordEnabled: true,
  dataMigrationEnabled: false
});

/**
 * القيم الافتراضية للقرارات المفتوحة في المتصفح (قابلة للتهيئة اختيارياً عبر globalThis.__SX_DECISION_FLAGS__ بدون أي أسرار)
 */
export const DEFAULT_DECISION_FLAGS = Object.freeze({
  MATCH_REPORTS_ACCESS: 'function_only',
  ADMINS_TEAM_ID: '',
  PREFS_SYNC_MODE: 'hybrid',
  VIDEO_UPLOAD_MODE: 'direct_storage',
  SOCIAL_READ_VISIBILITY: 'users_only'
});

function readBrowserFlagsOverride() {
  try {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const raw = g && g.__SX_DECISION_FLAGS__;
    if (!raw || typeof raw !== 'object') return {};
    return {
      ...(raw.MATCH_REPORTS_ACCESS ? { MATCH_REPORTS_ACCESS: String(raw.MATCH_REPORTS_ACCESS) } : {}),
      ...(raw.ADMINS_TEAM_ID ? { ADMINS_TEAM_ID: String(raw.ADMINS_TEAM_ID) } : {}),
      ...(raw.PREFS_SYNC_MODE ? { PREFS_SYNC_MODE: String(raw.PREFS_SYNC_MODE) } : {}),
      ...(raw.VIDEO_UPLOAD_MODE ? { VIDEO_UPLOAD_MODE: String(raw.VIDEO_UPLOAD_MODE) } : {}),
      ...(raw.SOCIAL_READ_VISIBILITY ? { SOCIAL_READ_VISIBILITY: String(raw.SOCIAL_READ_VISIBILITY) } : {})
    };
  } catch {
    return {};
  }
}

export const DECISION_FLAGS = Object.freeze({
  ...DEFAULT_DECISION_FLAGS,
  ...readBrowserFlagsOverride()
});

export const TABLES = Object.freeze({
  PROFILES: 'profiles',
  POSTS: 'posts',
  POST_LIKES: 'post_likes',
  POST_COMMENTS: 'post_comments',
  FOLLOWS: 'follows',
  MATCH_PROFILES: 'match_profiles',
  MATCH_LIKES: 'match_likes',
  MATCH_PASSES: 'match_passes',
  MATCH_BLOCKS: 'match_blocks',
  MATCH_REPORTS: 'match_reports',
  MESSAGES: 'messages',
  STORIES: 'stories',
  USER_SETTINGS: 'user_settings',
  NOTIFICATIONS: 'notifications',
  SAVED_POSTS: 'saved_posts',
  HIDDEN_ITEMS: 'hidden_items'
});

export const FUNCTIONS = Object.freeze({
  MANAGE_PROFILE: 'sx_manage_profile',
  MANAGE_POST: 'sx_manage_post',
  MANAGE_INTERACTION: 'sx_manage_interaction',
  CREATE_NOTIFICATION: 'sx_create_notification',
  MANAGE_STORY: 'sx_manage_story',
  CLEAN_EXPIRED_STORIES: 'sx_clean_expired_stories',
  MANAGE_MATCH_PROFILE: 'sx_manage_match_profile',
  HANDLE_MATCH_SWIPE: 'sx_handle_match_swipe',
  MANAGE_MATCH_SAFETY: 'sx_manage_match_safety',
  SUBMIT_REPORT: 'sx_submit_report',
  SEND_MESSAGE_SECURE: 'sx_send_message_secure',
  MANAGE_USER_DATA: 'sx_manage_user_data'
});

/**
 * مواصفات الأمان المعتمدة لباكت التخزين socialx_media
 * هام: القراءة على مستوى الباكت فارغة تماماً وتُفرض صلاحيات كل ملف بشكل مستقل (fileSecurity: true)
 */
export const STORAGE_SPEC = Object.freeze({
  bucketId: 'socialx_media',
  name: 'SocialX Media',
  enabled: true,
  fileSecurity: true,
  maximumFileSize: 30 * 1024 * 1024, // 30 MiB
  allowedFileExtensions: ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'mov'],
  compression: 'none',
  antivirus: true,
  encryption: true,
  transformations: true,
  stripMetadata: true,
  maxImageSizeBytes: 15 * 1024 * 1024,
  maxAvatarSizeBytes: 20 * 1024 * 1024,
  maxVideoSizeBytes: 30 * 1024 * 1024
});

export const MATCH_RULES = Object.freeze({
  minAge: 18,
  maxAge: 100
});
