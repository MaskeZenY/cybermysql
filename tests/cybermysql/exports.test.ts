import { describe, expect, test } from 'bun:test';
import { registerExports } from '../../src/cybermysql/exports';

describe('CyberMP export adapter', () => {
  test('prefers the documented mp.exports registrar and preserves async results', async () => {
    const registered = new Map<string, (...args: unknown[]) => unknown>();
    const api = { query: async (sql: string) => `result:${sql}` };
    const runtime = registerExports({ exports: (name, handler) => { registered.set(name, handler); } }, api);
    expect(runtime).toBe('mp.exports');
    await expect(registered.get('query')?.('SELECT 1')).resolves.toBe('result:SELECT 1');
  });

  test('provides result and error callbacks for Lua-compatible methods', async () => {
    const registered = new Map<string, (...args: unknown[]) => unknown>();
    const api = { query: async (sql: string) => sql };
    registerExports({ exports: (name, handler) => { registered.set(name, handler); } }, api);
    const result = await new Promise((resolve) => {
      registered.get('query')?.('SELECT 1', (value: unknown, error: unknown) => resolve([value, error]));
    });
    expect(result).toEqual(['SELECT 1', null]);
  });

  test('does not consume the startTransaction callback as an export result callback', async () => {
    const registered = new Map<string, (...args: unknown[]) => unknown>();
    let received: unknown;
    const api = { startTransaction: (callback: unknown) => { received = callback; return Promise.resolve(true); } };
    registerExports({ exports: (name, handler) => { registered.set(name, handler); } }, api);
    const callback = async () => true;
    await expect(registered.get('startTransaction')?.(callback)).resolves.toBe(true);
    expect(received).toBe(callback);
  });
});
