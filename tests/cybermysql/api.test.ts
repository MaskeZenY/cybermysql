import { describe, expect, test } from 'bun:test';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { createApi } from '../../src/cybermysql/api';

function createPoolMock(results: unknown[] = [], failQuery = false) {
  const calls: unknown[][] = [];
  const connection = {
    beginTransaction: async () => { calls.push(['begin']); },
    commit: async () => { calls.push(['commit']); },
    rollback: async () => { calls.push(['rollback']); },
    release: () => { calls.push(['release']); },
    query: async (sql: string, values: unknown) => {
      calls.push(['connection.query', sql, values]);
      if (failQuery) throw new Error('SQL syntax error');
      return [results.shift() ?? [], []];
    },
  } as unknown as PoolConnection;
  const pool = {
    query: async (sql: string, values: unknown) => {
      calls.push(['query', sql, values]);
      if (failQuery) throw new Error('SQL syntax error');
      return [results.shift() ?? [], []];
    },
    execute: async (sql: string, values: unknown) => {
      calls.push(['execute', sql, values]);
      return [results.shift() ?? [], []];
    },
    getConnection: async () => connection,
  } as unknown as Pool;
  return { api: createApi(pool), calls };
}

describe('cybermysql API', () => {
  test('query returns rows and forwards bound parameters', async () => {
    const { api, calls } = createPoolMock([[{ id: 7 }]]);
    expect(await api.query('SELECT * FROM users WHERE id = ?', [7]) as unknown).toEqual([{ id: 7 }]);
    expect(calls[0]).toEqual(['query', 'SELECT * FROM users WHERE id = ?', [7]]);
  });

  test('query aliases share the same result contract and stored queries accept numeric handles', async () => {
    const { api, calls } = createPoolMock([[{ id: 9 }], [{ id: 10 }]]);
    const stored = api.store('SELECT * FROM users WHERE id = ?');
    expect(stored).toBe(0);
    expect(await api.fetchAll(stored, [9]) as unknown).toEqual([{ id: 9 }]);
    expect(await api.execute('SELECT * FROM users WHERE id = ?', [10]) as unknown).toEqual([{ id: 10 }]);
    expect(calls.map((call) => call[1])).toEqual([
      'SELECT * FROM users WHERE id = ?',
      'SELECT * FROM users WHERE id = ?',
    ]);
  });

  test('undefined bind values become SQL NULL without mutating the parameters', async () => {
    const { api, calls } = createPoolMock([[]]);
    const parameters = [undefined, 'safe'] as unknown[];
    await api.query('INSERT INTO users (missing, name) VALUES (?, ?)', parameters);
    expect(calls[0]?.[2]).toEqual([null, 'safe']);
    expect(parameters[0]).toBeUndefined();
  });

  test('single and scalar unwrap rows', async () => {
    const { api } = createPoolMock([[{ id: 7, name: 'V' }], [{ count: 3 }]]);
    expect(await api.single('SELECT * FROM users')).toEqual({ id: 7, name: 'V' });
    expect(await api.scalar('SELECT COUNT(*) AS count FROM users')).toBe(3);
  });

  test('insert returns insertId and update returns affectedRows', async () => {
    const { api } = createPoolMock([{ insertId: 12 }, { affectedRows: 2 }]);
    expect(await api.insert('INSERT INTO users(name) VALUES (?)', ['V'])).toBe(12);
    expect(await api.update('UPDATE users SET name = ?', ['X'])).toBe(2);
  });

  test('SQL errors reject the calling Promise', async () => {
    const { api } = createPoolMock([], true);
    await expect(api.query('BAD SQL')).rejects.toThrow('SQL syntax error');
  });

  test('prepare uses execute and supports sequential parameter batches', async () => {
    const { api, calls } = createPoolMock([{ affectedRows: 1 }, { affectedRows: 1 }]);
    expect(await api.prepare('UPDATE users SET name = ? WHERE id = ?', [['V', 1], ['X', 2]])).toEqual([1, 1]);
    expect(calls.map((call) => call[0])).toEqual(['execute', 'execute']);
  });

  test('prepare returns rows for selects and adapted values for DML batches', async () => {
    const { api } = createPoolMock([[{ id: 1 }], { affectedRows: 1 }, { affectedRows: 2 }]);
    expect(await api.prepare('SELECT id FROM users WHERE id = ?', [1])).toEqual([{ id: 1 }]);
    expect(await api.prepare('DELETE FROM users WHERE id = ?', [[1], [2]])).toEqual([1, 2]);
  });

  test('rawExecute uses the prepared execution path and returns the raw driver result', async () => {
    const { api, calls } = createPoolMock([{ affectedRows: 2 }]);
    expect(await api.rawExecute('DELETE FROM users WHERE id = ?', [7])).toEqual({ affectedRows: 2 });
    expect(calls[0]?.[0]).toBe('execute');
  });

  test('transaction commits and releases its connection', async () => {
    const { api, calls } = createPoolMock();
    expect(await api.transaction([{ query: 'DELETE FROM users WHERE id = ?', values: [7] }])).toBe(true);
    expect(calls.map((call) => call[0])).toEqual(['begin', 'connection.query', 'commit', 'release']);
  });

  test('transaction rolls back and releases after a query failure', async () => {
    const { api, calls } = createPoolMock([], true);
    await expect(api.transaction([{ query: 'BAD SQL' }])).rejects.toThrow('SQL syntax error');
    expect(calls.map((call) => call[0])).toEqual(['begin', 'connection.query', 'rollback', 'release']);
  });

  test('transaction accepts tuple statements and returns false after an explicit rollback decision', async () => {
    const { api, calls } = createPoolMock();
    expect(await api.transaction([
      ['UPDATE users SET money = money - ? WHERE id = ?', [10, 1]],
      { query: 'UPDATE users SET money = money + ? WHERE id = ?', parameters: [10, 2] },
    ])).toBe(true);
    expect(calls.map((call) => call[0])).toEqual([
      'begin', 'connection.query', 'connection.query', 'commit', 'release',
    ]);

    const rollback = createPoolMock();
    await expect(rollback.api.startTransaction(async () => false)).resolves.toBe(false);
    expect(rollback.calls.map((call) => call[0])).toEqual(['begin', 'rollback', 'release']);
  });

  test('startTransaction commits after callback', async () => {
    const { api, calls } = createPoolMock();
    const result = await api.startTransaction(async (query) => {
      await query('UPDATE users SET money = money + ?', [5]);
      return true;
    });
    expect(result).toBe(true);
    expect(calls.map((call) => call[0])).toEqual(['begin', 'connection.query', 'commit', 'release']);
  });
});
