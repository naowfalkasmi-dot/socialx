/**
 * Read-only validator for a Supabase export against the current Appwrite schema.
 * Never connects to either service and never prints row values.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCHEMA_DEFINITIONS } from '../setup-appwrite-schema.js';
import { TABLES } from '../appwrite/config.js';

const EXPECTED_TABLES = Object.values(TABLES);
const APPWRITE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

// Cross-table references represented by source IDs (Appwrite rowId) or stable user_id values.
// Auth identity itself is external and is deliberately not treated as verified by this export.
export const APPWRITE_RELATIONSHIPS = Object.freeze([
  { sourceTable: 'posts', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'post_likes', sourceColumn: 'post_id', targetTable: 'posts', targetKey: '$id' },
  { sourceTable: 'post_likes', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'post_comments', sourceColumn: 'post_id', targetTable: 'posts', targetKey: '$id' },
  { sourceTable: 'post_comments', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'post_comments', sourceColumn: 'parent_comment_id', targetTable: 'post_comments', targetKey: '$id', nullable: true },
  { sourceTable: 'follows', sourceColumn: 'follower_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'follows', sourceColumn: 'following_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'match_profiles', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'match_likes', sourceColumn: 'from_user', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_likes', sourceColumn: 'to_user', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_passes', sourceColumn: 'from_user', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_passes', sourceColumn: 'to_user', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_blocks', sourceColumn: 'blocker', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_blocks', sourceColumn: 'blocked', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_reports', sourceColumn: 'reporter', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'match_reports', sourceColumn: 'reported', targetTable: 'match_profiles', targetKey: 'user_id' },
  { sourceTable: 'messages', sourceColumn: 'sender_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'messages', sourceColumn: 'receiver_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'stories', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'user_settings', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'notifications', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'notifications', sourceColumn: 'actor_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'saved_posts', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'saved_posts', sourceColumn: 'post_id', targetTable: 'posts', targetKey: '$id' },
  { sourceTable: 'hidden_items', sourceColumn: 'user_id', targetTable: 'profiles', targetKey: 'user_id' },
  { sourceTable: 'hidden_items', sourceColumn: 'target_id', targetTable: 'posts', targetKey: '$id', when: { column: 'target_type', equals: 'post' } },
  { sourceTable: 'hidden_items', sourceColumn: 'target_id', targetTable: 'post_comments', targetKey: '$id', when: { column: 'target_type', equals: 'comment' } }
]);

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function addIssue(issues, table, line, column, code) {
  issues.push({ table, ...(line ? { line } : {}), ...(column ? { column } : {}), code });
}

function validateValue(value, column) {
  if (value === null || value === undefined) {
    return column.required ? 'required_value_missing' : null;
  }

  if (column.array) {
    if (!Array.isArray(value)) return 'expected_array';
    if (column.type === 'varchar') {
      for (const item of value) {
        if (typeof item !== 'string') return 'array_item_not_string';
        if (item.length > column.size) return 'array_item_too_long';
      }
      return null;
    }
    return 'unsupported_array_type';
  }

  if (column.type === 'varchar' || column.type === 'text') {
    if (typeof value !== 'string') return 'expected_string';
    if (column.type === 'varchar' && value.length > column.size) return 'string_too_long';
    return null;
  }
  if (column.type === 'integer') {
    if (!Number.isInteger(value)) return 'expected_integer';
    if (Number.isFinite(column.min) && value < column.min) return 'integer_below_minimum';
    if (Number.isFinite(column.max) && value > column.max) return 'integer_above_maximum';
    return null;
  }
  if (column.type === 'boolean') return typeof value === 'boolean' ? null : 'expected_boolean';
  if (column.type === 'datetime') {
    return typeof value === 'string' && Number.isFinite(Date.parse(value))
      ? null
      : 'expected_datetime_string';
  }
  return 'unsupported_target_type';
}

export async function validateExportAgainstAppwrite({
  exportDir,
  schema = SCHEMA_DEFINITIONS,
  expectedTables = EXPECTED_TABLES,
  relationships = APPWRITE_RELATIONSHIPS
} = {}) {
  if (!exportDir) throw new Error('An export directory is required.');
  const root = path.resolve(exportDir);
  const manifestPath = path.join(root, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));

  if (manifest.mode !== 'read-only-table-export' || manifest.writesPerformed !== 0) {
    throw new Error('Manifest mode or write-safety marker is invalid.');
  }
  if (!Array.isArray(manifest.tables)) throw new Error('Manifest table list is invalid.');

  const schemaById = new Map(schema.map((table) => [table.tableId, table]));
  const manifestById = new Map(manifest.tables.map((entry) => [entry.table, entry]));
  const issues = [];
  const results = [];
  const targetKeys = new Map();
  const pendingReferences = [];

  for (const tableId of expectedTables) {
    const target = schemaById.get(tableId);
    const entry = manifestById.get(tableId);
    if (!target) {
      addIssue(issues, tableId, null, null, 'target_schema_missing');
      continue;
    }
    if (!entry || entry.status !== 'complete') {
      addIssue(issues, tableId, null, null, 'completed_export_missing');
      continue;
    }
    if (!Array.isArray(entry.sourceColumns)) {
      addIssue(issues, tableId, null, null, 'source_column_manifest_missing');
      continue;
    }

    const sourceColumns = new Set(entry.sourceColumns);
    const targetColumns = new Map(target.columns.map((column) => [column.key, column]));
    // The export's source id is mapped to Appwrite's system rowId, not a data column.
    if (!sourceColumns.has('id')) addIssue(issues, tableId, null, 'id', 'stable_source_id_missing');
    for (const column of target.columns) {
      if (!sourceColumns.has(column.key)) {
        if (column.required) addIssue(issues, tableId, null, column.key, 'required_source_column_missing');
      }
    }
    for (const sourceColumn of sourceColumns) {
      if (sourceColumn !== 'id' && !targetColumns.has(sourceColumn)) {
        addIssue(issues, tableId, null, sourceColumn, 'unmapped_source_column');
      }
    }

    const filePath = path.join(root, `${tableId}.ndjson`);
    const actualHash = await sha256File(filePath);
    if (actualHash !== entry.sha256) {
      addIssue(issues, tableId, null, null, 'sha256_mismatch');
      continue;
    }

    const rowIds = new Set();
    const targetKeyNames = new Set(relationships
      .filter((relation) => relation.targetTable === tableId)
      .map((relation) => relation.targetKey));
    targetKeyNames.add('$id');
    const tableKeys = new Map([['$id', rowIds]]);
    for (const key of targetKeyNames) {
      if (key !== '$id' && target.columns.some((column) => column.key === key)) tableKeys.set(key, new Set());
    }
    const uniqueValues = new Map();
    for (const index of target.indexes || []) {
      if (String(index.type).toLowerCase().includes('unique')) {
        uniqueValues.set(index.key, new Set());
      }
    }

    let rowCount = 0;
    const input = createReadStream(filePath, { encoding: 'utf8' });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line) continue;
      rowCount += 1;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        addIssue(issues, tableId, rowCount, null, 'invalid_json_line');
        continue;
      }
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        addIssue(issues, tableId, rowCount, null, 'row_not_object');
        continue;
      }

      if (typeof row.id !== 'string' || !APPWRITE_ID_PATTERN.test(row.id)) {
        addIssue(issues, tableId, rowCount, 'id', 'invalid_appwrite_row_id');
      } else if (rowIds.has(row.id)) {
        addIssue(issues, tableId, rowCount, 'id', 'duplicate_row_id');
      } else {
        rowIds.add(row.id);
      }

      for (const [key, values] of tableKeys) {
        if (key === '$id') continue;
        const value = row[key];
        if (value !== null && value !== undefined) values.add(value);
      }
      if (tableId === 'hidden_items' && !['post', 'comment'].includes(row.target_type)) {
        addIssue(issues, tableId, rowCount, 'target_type', 'unsupported_reference_target_type');
      }
      for (const relation of relationships) {
        if (relation.sourceTable !== tableId) continue;
        if (relation.when && row[relation.when.column] !== relation.when.equals) continue;
        const value = row[relation.sourceColumn];
        if ((value === null || value === undefined || value === '') && relation.nullable) continue;
        pendingReferences.push({
          table: tableId, line: rowCount, column: relation.sourceColumn,
          value, targetTable: relation.targetTable, targetKey: relation.targetKey
        });
      }

      for (const key of Object.keys(row)) {
        if (key !== 'id' && !targetColumns.has(key)) {
          addIssue(issues, tableId, rowCount, key, 'unmapped_row_property');
        }
      }
      for (const column of target.columns) {
        const errorCode = validateValue(row[column.key], column);
        if (errorCode) addIssue(issues, tableId, rowCount, column.key, errorCode);
      }

      for (const index of target.indexes || []) {
        const seen = uniqueValues.get(index.key);
        if (!seen) continue;
        const values = index.columns.map((key) => row[key]);
        // SQL/Appwrite unique indexes permit multiple nulls; skip incomplete optional keys.
        if (values.some((value) => value === null || value === undefined)) continue;
        const tuple = JSON.stringify(values);
        if (seen.has(tuple)) addIssue(issues, tableId, rowCount, index.key, 'duplicate_unique_index_value');
        else seen.add(tuple);
      }
    }

    if (rowCount !== entry.exportedRows || rowCount !== entry.expectedRows) {
      addIssue(issues, tableId, null, null, 'export_row_count_mismatch');
    }
    targetKeys.set(tableId, tableKeys);
    results.push({
      table: tableId,
      rows: rowCount,
      sourceColumns: sourceColumns.size,
      targetColumns: target.columns.length,
      rowIdsChecked: rowIds.size,
      status: issues.some((issue) => issue.table === tableId) ? 'blocked' : 'compatible'
    });
  }

  for (const reference of pendingReferences) {
    const keys = targetKeys.get(reference.targetTable)?.get(reference.targetKey);
    if (!keys) {
      addIssue(issues, reference.table, reference.line, reference.column, 'relationship_target_unavailable');
    } else if (reference.value === null || reference.value === undefined || reference.value === '' || !keys.has(reference.value)) {
      addIssue(issues, reference.table, reference.line, reference.column, 'orphan_reference');
    }
  }

  for (const result of results) {
    if (issues.some((issue) => issue.table === result.table)) result.status = 'blocked';
  }
  const blockedTables = results.filter((result) => result.status !== 'compatible').length;
  return {
    status: issues.length ? 'blocked' : 'compatible',
    mode: 'local-read-only-schema-validation',
    writesPerformed: 0,
    tablesChecked: results.length,
    blockedTables,
    issuesCount: issues.length,
    tables: results,
    issues
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/validate-supabase-appwrite-mapping.js <export-directory>');
    process.exitCode = 2;
  } else {
    validateExportAgainstAppwrite({ exportDir: target })
      .then((report) => {
        console.log(JSON.stringify(report, null, 2));
        if (report.status !== 'compatible') process.exitCode = 1;
      })
      .catch((error) => {
        console.error(`Mapping validation failed: ${error.message}`);
        process.exitCode = 1;
      });
  }
}
