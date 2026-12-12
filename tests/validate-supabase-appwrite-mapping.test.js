import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateExportAgainstAppwrite } from '../scripts/validate-supabase-appwrite-mapping.js';

const schema = [{
  tableId: 'profiles',
  columns: [
    { key: 'username', type: 'varchar', size: 12, required: true },
    { key: 'age', type: 'integer', min: 18, max: 100, required: true },
    { key: 'active', type: 'boolean', required: false }
  ],
  indexes: [{ key: 'unique_username', type: 'unique', columns: ['username'] }]
}];

async function fixture(rows, sourceColumns = ['id', 'username', 'age', 'active']) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialx-map-check-'));
  const data = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : '');
  await fs.writeFile(path.join(root, 'profiles.ndjson'), data);
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  await fs.writeFile(path.join(root, 'manifest.json'), JSON.stringify({
    mode: 'read-only-table-export',
    writesPerformed: 0,
    tables: [{
      table: 'profiles', status: 'complete', sourceColumns,
      exportedRows: rows.length, expectedRows: rows.length, sha256: hash
    }]
  }));
  return root;
}

test('mapping validator accepts valid data and performs no writes', async () => {
  const root = await fixture([
    { id: 'profile_1', username: 'alice', age: 25, active: true },
    { id: 'profile_2', username: 'bob', age: 31, active: false }
  ]);
  try {
    const report = await validateExportAgainstAppwrite({
      exportDir: root, schema, expectedTables: ['profiles']
    });
    assert.equal(report.status, 'compatible');
    assert.equal(report.writesPerformed, 0);
    assert.equal(report.tablesChecked, 1);
    assert.equal(report.tables[0].rows, 2);
    assert.deepEqual(report.issues, []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('mapping validator blocks invalid row ids, type/range/length errors and unique collisions', async () => {
  const root = await fixture([
    { id: 'bad id', username: 'this_username_is_too_long', age: 17, active: 'yes' },
    { id: 'profile_2', username: 'this_username_is_too_long', age: 101, active: true },
    { id: 'profile_2', username: 'this_username_is_too_long', age: 25, active: true }
  ]);
  try {
    const report = await validateExportAgainstAppwrite({
      exportDir: root, schema, expectedTables: ['profiles']
    });
    assert.equal(report.status, 'blocked');
    const codes = report.issues.map((issue) => issue.code);
    assert.ok(codes.includes('invalid_appwrite_row_id'));
    assert.ok(codes.includes('duplicate_row_id'));
    assert.ok(codes.includes('string_too_long'));
    assert.ok(codes.includes('integer_below_minimum'));
    assert.ok(codes.includes('integer_above_maximum'));
    assert.ok(codes.includes('expected_boolean'));
    assert.ok(codes.includes('duplicate_unique_index_value'));
    assert.equal(JSON.stringify(report).includes('this_username_is_too_long'), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('mapping validator blocks unmapped source columns and missing required target columns', async () => {
  const root = await fixture([{ id: 'profile_1', username: 'alice', active: true }], [
    'id', 'username', 'active', 'legacy_secret_field'
  ]);
  try {
    const report = await validateExportAgainstAppwrite({
      exportDir: root, schema, expectedTables: ['profiles']
    });
    const codes = report.issues.map((issue) => issue.code);
    assert.ok(codes.includes('required_source_column_missing'));
    assert.ok(codes.includes('unmapped_source_column'));
    assert.ok(codes.includes('required_value_missing'));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('mapping validator rejects modified export bytes by SHA-256', async () => {
  const root = await fixture([{ id: 'profile_1', username: 'alice', age: 25 }]);
  try {
    await fs.appendFile(path.join(root, 'profiles.ndjson'), ' ');
    const report = await validateExportAgainstAppwrite({
      exportDir: root, schema, expectedTables: ['profiles']
    });
    assert.equal(report.status, 'blocked');
    assert.ok(report.issues.some((issue) => issue.code === 'sha256_mismatch'));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
