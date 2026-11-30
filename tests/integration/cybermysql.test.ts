import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApi } from '../../src/cybermysql/api';
import { readConfig } from '../../src/cybermysql/config';
import { closePool, createConnectionPool } from '../../src/cybermysql/pool';

const enabled = Boolean(process.env.CYBERMYSQL_TEST_HOST && process.env.CYBERMYSQL_TEST_USER && process.env.CYBERMYSQL_TEST_DATABASE);
const table = `cybermysql_integration_${process.pid}`;
let api: ReturnType<typeof createApi>;

describe.skipIf(!enabled)('cybermysql MySQL/MariaDB integration', () => {
  beforeAll(async () => {
    const config = readConfig(JSON.stringify({
      host: process.env.CYBERMYSQL_TEST_HOST,
      port: Number(process.env.CYBERMYSQL_TEST_PORT || 3306),
      user: process.env.CYBERMYSQL_TEST_USER,
      password: process.env.CYBERMYSQL_TEST_PASSWORD || '',
      database: process.env.CYBERMYSQL_TEST_DATABASE,
      connectionLimit: 2,
    }));
    api = createApi(createConnectionPool(config));
    await api.rawExecute(`CREATE TABLE \`${table}\` (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(80) NOT NULL, amount INT NOT NULL)`);
  });

  afterAll(async () => {
    if (!api) return;
    await api.rawExecute(`DROP TABLE IF EXISTS \`${table}\``).catch(() => {});
    await closePool();
  });

  test('connects, executes SELECT, and binds SQL parameters', async () => {
    expect(await api.scalar('SELECT VERSION()')).toBeString();
    const value = "x' OR 1=1 --";
    await api.insert(`INSERT INTO \`${table}\` (name, amount) VALUES (?, ?)`, [value, 5]);
    expect(await api.single(`SELECT name FROM \`${table}\` WHERE name = ?`, [value])).toEqual({ name: value });
    expect(await api.scalar(`SELECT COUNT(*) AS total FROM \`${table}\``)).toBe(1);
    expect(await api.scalar('SELECT :value AS value', { value: 'named parameter' })).toBe('named parameter');
    const stored = api.store('SELECT ? AS value');
    expect(await api.scalar(stored, [stored])).toBe(stored);
  });

  test('INSERT, UPDATE, DELETE and prepared statements return oxmysql-style values', async () => {
    const id = await api.insert(`INSERT INTO \`${table}\` (name, amount) VALUES (?, ?)`, ['prepared', 1]);
    expect(id).toBeNumber();
    expect(await api.update(`UPDATE \`${table}\` SET amount = ? WHERE id = ?`, [2, id])).toBe(1);
    expect(await api.prepare(`UPDATE \`${table}\` SET amount = ? WHERE id = ?`, [3, id])).toBe(1);
    expect(await api.update(`DELETE FROM \`${table}\` WHERE id = ?`, [id])).toBe(1);
  });

  test('transaction commits and rolls back; SQL errors reject', async () => {
    const id = await api.insert(`INSERT INTO \`${table}\` (name, amount) VALUES (?, ?)`, ['transaction', 4]);
    expect(await api.transaction([{ query: `UPDATE \`${table}\` SET amount = ? WHERE id = ?`, values: [8, id] }])).toBe(true);
    expect(await api.scalar(`SELECT amount FROM \`${table}\` WHERE id = ?`, [id])).toBe(8);
    expect(await api.startTransaction(async (query) => {
      await query(`UPDATE \`${table}\` SET amount = ? WHERE id = ?`, [10, id]);
      return false;
    })).toBe(false);
    expect(await api.scalar(`SELECT amount FROM \`${table}\` WHERE id = ?`, [id])).toBe(8);
    await expect(api.query('SELECT * FROM cybermysql_missing_table')).rejects.toThrow();
    await api.update(`DELETE FROM \`${table}\` WHERE id = ?`, [id]);
  });

  test('pool can close and reconnect after restart', async () => {
    await closePool();
    const config = readConfig(JSON.stringify({
      host: process.env.CYBERMYSQL_TEST_HOST,
      port: Number(process.env.CYBERMYSQL_TEST_PORT || 3306),
      user: process.env.CYBERMYSQL_TEST_USER,
      password: process.env.CYBERMYSQL_TEST_PASSWORD || '',
      database: process.env.CYBERMYSQL_TEST_DATABASE,
    }));
    api = createApi(createConnectionPool(config));
    expect(await api.scalar('SELECT 1')).toBe(1);
  });
});
