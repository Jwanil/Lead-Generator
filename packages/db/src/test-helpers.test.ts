import { describe, expect, it } from 'vitest';
import { assertTestDatabase, testDatabaseUrlFor, testDbName, testDbSuffix } from './test-helpers';

describe('test database names', () => {
  it('appends TEST_DB_SUFFIX', () => {
    expect(testDbName('leadgen_test', {})).toBe('leadgen_test');
    expect(testDbName('leadgen_test', { TEST_DB_SUFFIX: '_w3' })).toBe('leadgen_test_w3');
    expect(testDbName('leadgen_worker_test', { TEST_DB_SUFFIX: '_w3' })).toBe(
      'leadgen_worker_test_w3',
    );
  });

  it('rejects a suffix that is not _ plus lower-case letters and digits', () => {
    for (const bad of ['w3', '_W3', '_w-3', '_', '_w3;drop']) {
      expect(() => testDbSuffix({ TEST_DB_SUFFIX: bad })).toThrow(/TEST_DB_SUFFIX/);
    }
  });

  it('accepts only *_test databases, with or without a suffix', () => {
    const url = (db: string) => `postgres://u:p@127.0.0.1:5432/${db}`;
    expect(() => assertTestDatabase(url('leadgen_test'))).not.toThrow();
    expect(() => assertTestDatabase(url('leadgen_test_w3'))).not.toThrow();
    expect(() => assertTestDatabase(url('leadgen_worker_test_w12'))).not.toThrow();
    for (const db of ['leadgen', 'leadgen_e2e', 'leadgen_test_', 'leadgen_testing', 'test']) {
      expect(() => assertTestDatabase(url(db))).toThrow(/Refusing/);
    }
  });
});

describe('testDatabaseUrlFor', () => {
  it('keeps the DATABASE_URL_TEST server and replaces the database name', () => {
    const env = {
      DATABASE_URL_TEST: 'postgres://u:p@db.local:6543/custom_test',
      TEST_DB_SUFFIX: '_w2',
    };
    expect(testDatabaseUrlFor('leadgen_worker_test', env)).toBe(
      'postgres://u:p@db.local:6543/leadgen_worker_test_w2',
    );
    expect(() => testDatabaseUrlFor('leadgen_worker', env)).toThrow(/_test/);
  });
});
