/**
 * SocialX - Appwrite Shared Public Configuration & Open Decision Flags
 *
 * ملاحظة أمان: هذا الملف يحتوي على المعرفات العامة للمشروع وخيارات التهيئة فقط.
 * لا يحتوي على أي API Key أو سر خاص بالخادم.
 */

export const APPWRITE_PUBLIC_CONFIG = Object.freeze({
  endpoint: 'https://fra.cloud.appwrite.io/v1',
  projectId: '6b12205b003a632dc9f6',
  databaseId: '6b1223940018bf1d501d',
  databaseName: 'Production TablesDB',
  storageBucketId: 'socialx_media',
  allowedOrigins: ['https://naowfalkasmi-dot.github.io']
});

/**
 * خيارات القرارات المفتوحة (القسم الثالث عشر) - تبقى قابلة للتهيئة حتى موافقة المالك الصريحة:
 * 1. MATCH_REPORTS_ACCESS:
 *    - 'function_only' (افتراضي آمن: القراءة والمراجعة عبر Server Function فقط)
 *    - 'admins_team'   (منح صلاحية القراءة والتعديل لفريق المشرفين adminsTeamId)
 * 2. PREFS_SYNC_MODE:
 *    - 'hybrid'        (مزامنة بين localStorage و user_settings/saved_posts/hidden_items)
 *    - 'cloud_only'    (قراءة وكتابة سحابية مباشرة عبر TablesDB/Functions)
 * 3. VIDEO_UPLOAD_MODE:
 *    - 'direct_storage'    (رفع مباشر إلى socialx_media بعد التحقق في الواجهة وتعيين صلاحيات الملف)
 *    - 'function_mediated' (توليد تذكرة/معالجة عبر Function قبل أو بعد الرفع)
 * 4. SOCIAL_READ_VISIBILITY:
 *    - 'users_only'    (يتطلب جلسة مسجلة Role.users() كما في سلوك التطبيق الحالي)
 *    - 'public_any'    (قراءة مفتوحة للزوار Role.any())
 */
export const DECISION_FLAGS = Object.freeze({
  // Browser-safe defaults. Server deployments may override these in server-config.js.
  MATCH_REPORTS_ACCESS: 'function_only',
  ADMINS_TEAM_ID: '',
  PREFS_SYNC_MODE: 'hybrid',
  VIDEO_UPLOAD_MODE: 'direct_storage',
  SOCIAL_READ_VISIBILITY: 'users_only'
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
 */
export const STORAGE_SPEC = Object.freeze({
  bucketId: 'socialx_media',
  name: 'SocialX Media',
  enabled: true,
  fileSecurity: true,
  maximumFileSize: 30 * 1024 * 1024, // 30 MiB (يطابق حد الفيديوهات 30MB في posts.js و composer.js)
  allowedFileExtensions: ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'mov'],
  antivirus: true,
  encryption: true,
  transformations: true,
  stripMetadata: true,
  maxImageSizeBytes: 15 * 1024 * 1024,
  maxAvatarSizeBytes: 20 * 1024 * 1024,
  maxVideoSizeBytes: 30 * 1024 * 1024
});
