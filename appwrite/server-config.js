/**
 * SocialX V5 - Server-Only Configuration & Environment Loader
 *
 * ملاحظة أمان:
 * - يعمل على الخادم فقط (Node.js / Appwrite Functions / setup-appwrite-schema.js).
 * - ممنوع استيراده أو تقديمه للمتصفح (محجوب في server.js وغير مضمّن في GitHub Pages).
 */

import {
  APPWRITE_PUBLIC_CONFIG,
  DEFAULT_DECISION_FLAGS,
  TABLES,
  FUNCTIONS,
  STORAGE_SPEC,
  MATCH_RULES
} from './config.js';

export { APPWRITE_PUBLIC_CONFIG, DEFAULT_DECISION_FLAGS, TABLES, FUNCTIONS, STORAGE_SPEC, MATCH_RULES };

export function getServerDecisionFlags(env = process.env) {
  return Object.freeze({
    MATCH_REPORTS_ACCESS: env?.SX_MATCH_REPORTS_ACCESS || DEFAULT_DECISION_FLAGS.MATCH_REPORTS_ACCESS,
    ADMINS_TEAM_ID: env?.SX_ADMINS_TEAM_ID || DEFAULT_DECISION_FLAGS.ADMINS_TEAM_ID,
    PREFS_SYNC_MODE: env?.SX_PREFS_SYNC_MODE || DEFAULT_DECISION_FLAGS.PREFS_SYNC_MODE,
    VIDEO_UPLOAD_MODE: env?.SX_VIDEO_UPLOAD_MODE || DEFAULT_DECISION_FLAGS.VIDEO_UPLOAD_MODE,
    SOCIAL_READ_VISIBILITY: env?.SX_SOCIAL_READ_VISIBILITY || DEFAULT_DECISION_FLAGS.SOCIAL_READ_VISIBILITY
  });
}

export function getServerAppwriteConfig(env = process.env) {
  return {
    endpoint: env?.APPWRITE_FUNCTION_API_ENDPOINT || env?.APPWRITE_ENDPOINT || APPWRITE_PUBLIC_CONFIG.endpoint,
    projectId: env?.APPWRITE_FUNCTION_PROJECT_ID || env?.APPWRITE_PROJECT_ID || APPWRITE_PUBLIC_CONFIG.projectId,
    databaseId: env?.APPWRITE_DATABASE_ID || APPWRITE_PUBLIC_CONFIG.databaseId,
    databaseName: APPWRITE_PUBLIC_CONFIG.databaseName,
    storageBucketId: env?.APPWRITE_BUCKET_ID || APPWRITE_PUBLIC_CONFIG.storageBucketId,
    apiKey: env?.APPWRITE_API_KEY || '',
    cronSecret: env?.APPWRITE_CRON_SECRET || ''
  };
}
