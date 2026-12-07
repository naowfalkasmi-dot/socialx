/**
 * SocialX - Server-only Appwrite configuration adapter.
 * Never import this module from browser code.
 */
import {
  APPWRITE_PUBLIC_CONFIG,
  DECISION_FLAGS,
  TABLES,
  FUNCTIONS,
  STORAGE_SPEC
} from './config.js';

export {
  APPWRITE_PUBLIC_CONFIG,
  TABLES,
  FUNCTIONS,
  STORAGE_SPEC
};

// Compatibility name used by setup-appwrite-schema.js.
export const DEFAULT_DECISION_FLAGS = DECISION_FLAGS;

export function getServerDecisionFlags(env = process.env) {
  return Object.freeze({
    MATCH_REPORTS_ACCESS: env?.SX_MATCH_REPORTS_ACCESS || DECISION_FLAGS.MATCH_REPORTS_ACCESS,
    ADMINS_TEAM_ID: env?.SX_ADMINS_TEAM_ID || DECISION_FLAGS.ADMINS_TEAM_ID,
    PREFS_SYNC_MODE: env?.SX_PREFS_SYNC_MODE || DECISION_FLAGS.PREFS_SYNC_MODE,
    VIDEO_UPLOAD_MODE: env?.SX_VIDEO_UPLOAD_MODE || DECISION_FLAGS.VIDEO_UPLOAD_MODE,
    SOCIAL_READ_VISIBILITY: env?.SX_SOCIAL_READ_VISIBILITY || DECISION_FLAGS.SOCIAL_READ_VISIBILITY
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
