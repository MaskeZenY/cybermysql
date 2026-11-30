import { beforeEach, describe, expect, test } from 'bun:test';

let lastCall: { name: string; query: unknown; params: unknown } | null = null;
let nextResult: unknown = 'RESULT';
let nextError: string | undefined;
const provider: Record<string, (...args: unknown[]) => unknown> = {};

function makeMethod(name: string) {
  return (query: unknown, params: unknown, callback: unknown) => {
    lastCall = { name, query, params };
    if (typeof callback === 'function') {
      (callback as (result: unknown, error: string | undefined) => void)(nextError ? null : nextResult, nextError);
    }
  };
}

for (const method of [
  'query', 'single', 'scalar', 'update', 'insert', 'prepare', 'rawExecute', 'transaction',
]) provider[method] = makeMethod(method);
provider.store = (query: unknown) => {
  lastCall = { name: 'store', query, params: undefined };
  return 0;
};
provider.isReady = () => true;
provider.awaitConnection = async () => true;
provider.startTransaction = (callback: unknown) => {
  lastCall = { name: 'startTransaction', query: callback, params: undefined };
  return Promise.resolve(true);
};

(globalThis as unknown as { exports: Record<string, unknown> }).exports = { cybermysql: provider };
const { MySQL } = await import('../../lib/MySQL');

beforeEach(() => {
  lastCall = null;
  nextResult = 'RESULT';
  nextError = undefined;
});

describe('CyberMP MySQL consumer wrapper', () => {
  test('exports the documented names and aliases', () => {
    expect(MySQL.fetch).toBe(MySQL.query);
    expect(MySQL.execute).toBe(MySQL.query);
  });

  test('stores query strings and forwards numeric references', async () => {
    expect(MySQL.store('SELECT 1')).toBe(0);
    expect(lastCall?.name).toBe('store');
    await MySQL.query(0);
    expect(lastCall?.query).toBe(0);
  });

  test('rejects invalid arguments as a Promise rejection', async () => {
    await expect(MySQL.query({} as never)).rejects.toThrow('expected a SQL string');
    await expect(MySQL.query('SELECT 1', 'bad' as never)).rejects.toThrow('expected an array or parameter object');
    await expect(MySQL.transaction('bad' as never)).rejects.toThrow('transaction array');
  });

  test('supports callbacks and Promise results together', async () => {
    let received: unknown;
    const result = await MySQL.query('SELECT 1', (value) => { received = value; });
    expect(lastCall?.name).toBe('query');
    expect(received).toBe('RESULT');
    expect(result).toBe('RESULT');
  });

  test('rejects a failed export and passes its error to the callback', async () => {
    nextError = 'database offline';
    let callbackError: Error | null | undefined;
    await expect(MySQL.update('UPDATE users', (value, error) => { callbackError = error; }))
      .rejects.toThrow('database offline');
    expect(callbackError?.message).toBe('database offline');
  });

  test('dispatches transaction, rawExecute, prepare and startTransaction', async () => {
    await MySQL.transaction([['UPDATE users SET score = ?', [5]]]);
    expect(lastCall?.name).toBe('transaction');
    await MySQL.prepare('UPDATE users SET score = ?', [5]);
    expect(lastCall?.name).toBe('prepare');
    await MySQL.rawExecute('UPDATE users SET score = ?', [5]);
    expect(lastCall?.name).toBe('rawExecute');
    await MySQL.startTransaction(async () => true);
    expect(lastCall?.name).toBe('startTransaction');
  });

  test('exposes readiness methods', async () => {
    expect(MySQL.isReady()).toBe(true);
    await expect(MySQL.awaitConnection()).resolves.toBe(true);
    await expect(MySQL.ready()).resolves.toBe(true);
  });
});
