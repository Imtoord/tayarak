import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { committedMigrations, compareMigrations } from '../apps/api/scripts/check-migrations.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const files = [{ name: '1_a', bytes: Buffer.from('CREATE TABLE a();\n') }, { name: '2_b', bytes: Buffer.from('CREATE TABLE b();\n') }];
const row = (migration_name, body, extra = {}) => ({ migration_name, checksum: sha(body), finished_at: new Date(), rolled_back_at: null, ...extra });

describe('Migration checker', () => {
  it('accepts matching and pending migrations', () => {
    const result = compareMigrations(files, [row('1_a', 'CREATE TABLE a();\n')]);
    assert.deepEqual([result.matched, result.pending, result.safe], [['1_a'], ['2_b'], true]);
  });
  it('stops on changed line endings, changed SQL, unknown and unfinished migrations', () => {
    assert.deepEqual(compareMigrations(files, [row('1_a', 'CREATE TABLE a();\r\n')]).lineEndings, ['1_a']);
    assert.deepEqual(compareMigrations(files, [row('1_a', 'CREATE TABLE other();\n')]).changed, ['1_a']);
    assert.deepEqual(compareMigrations(files, [row('0_gone', 'x')]).missingFile, ['0_gone']);
    assert.deepEqual(compareMigrations(files, [row('1_a', 'CREATE TABLE a();\n', { finished_at: null })]).unfinished, ['1_a']);
    for (const rows of [[row('1_a', 'CREATE TABLE a();\r\n')], [row('1_a', 'x')], [row('0_gone', 'x')], [row('1_a', 'x', { finished_at: null })]]) assert.equal(compareMigrations(files, rows).safe, false);
  });
  it('ignores a rolled back attempt that was applied again', () => {
    assert.equal(compareMigrations(files, [row('1_a', 'x', { finished_at: null, rolled_back_at: new Date() }), row('1_a', 'CREATE TABLE a();\n')]).safe, true);
  });
  it('reads every committed migration', () => { const names = committedMigrations().map(file => file.name); assert.ok(names.length >= 41); assert.deepEqual(names, [...names].sort()); });
});
