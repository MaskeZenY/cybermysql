import { describe, expect, test } from 'bun:test';
import {
  normalizeBatch,
  normalizeParameters,
  normalizeStatement,
  normalizeTransaction,
  resolveQuery,
} from '../../src/cybermysql/query';

describe('cybermysql SQL argument normalization', () => {
  test('pads missing positional placeholders with null and rejects extra values', () => {
    expect(normalizeParameters('SELECT ?, ?', ['night city'])).toEqual(['night city', null]);
    expect(() => normalizeParameters('SELECT ?', [1, 2])).toThrow('Expected 1 parameters, but received 2.');
  });

  test('copies parameters and converts undefined bind values to SQL NULL', () => {
    const values = [undefined, 2];
    expect(normalizeParameters('SELECT ?, ?', values)).toEqual([null, 2]);
    expect(values[0]).toBeUndefined();
  });

  test('maps numeric keyed legacy parameter tables to positional bindings', () => {
    expect(normalizeParameters('SELECT ?, ?', { 1: 'a', 2: 'b' })).toEqual(['a', 'b']);
    expect(normalizeParameters('SELECT ?, ?', { 1: 'a' })).toEqual(['a', null]);
  });

  test('keeps named parameter records and fills missing named values with null', () => {
    expect(normalizeParameters('SELECT :name', { name: undefined })).toEqual({ name: null });
  });

  test('resolves stored query handles and rejects invalid references', () => {
    const store = new Map([[0, 'SELECT 1']]);
    expect(resolveQuery(0, store)).toBe('SELECT 1');
    expect(() => resolveQuery(1, store)).toThrow('invalid query store reference');
    expect(() => resolveQuery('', store)).toThrow('non-empty SQL string');
  });

  test('recognizes a batch only when the first member is a parameter set', () => {
    expect(normalizeBatch('UPDATE users SET name = ? WHERE id = ?', [['V', 1], ['X', 2]]))
      .toEqual([['V', 1], ['X', 2]]);
    expect(normalizeBatch('SELECT ?, ?', [1, 2])).toEqual([[1, 2]]);
  });

  test('normalizes transaction strings, tuples, and descriptor objects', () => {
    const store = new Map<number, string>();
    const statements = normalizeTransaction([
      'UPDATE wallet SET amount = amount - ? WHERE id = ?',
      ['UPDATE wallet SET amount = amount + ? WHERE id = ?', [50, 2]],
      { query: 'DELETE FROM sessions WHERE player_id = ?', parameters: [2] },
    ], [50, 1], store);
    expect(statements).toEqual([
      { query: 'UPDATE wallet SET amount = amount - ? WHERE id = ?', values: [50, 1] },
      { query: 'UPDATE wallet SET amount = amount + ? WHERE id = ?', values: [50, 2] },
      { query: 'DELETE FROM sessions WHERE player_id = ?', values: [2] },
    ]);
  });
});
