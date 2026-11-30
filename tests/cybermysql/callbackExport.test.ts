import { describe, expect, test } from 'bun:test';
import { withOptionalCallback } from '../../src/cybermysql/callbackExport';

describe('cybermysql callback exports', () => {
  test('preserves Promise returns when no callback is supplied', async () => {
    const exported = withOptionalCallback(async (value: number) => value + 1);
    expect(await exported(4)).toBe(5);
  });

  test('returns through a callback and reports no error on success', async () => {
    const exported = withOptionalCallback(async (value: string) => value.toUpperCase());
    const received = new Promise((resolve) => exported('night city', (value: unknown, error: string | null) => resolve([value, error])));
    expect(await received).toEqual(['NIGHT CITY', null]);
  });

  test('passes rejected Promise errors to the callback', async () => {
    const exported = withOptionalCallback(async () => { throw new Error('query failed'); });
    const received = new Promise((resolve) => exported((value: unknown, error: string | null) => resolve([value, error])));
    expect(await received).toEqual([null, 'query failed']);
  });

  test('passes synchronous errors to the callback', () => {
    const exported = withOptionalCallback(() => { throw new Error('invalid query'); });
    let received: unknown[] = [];
    exported((value: unknown, error: string | null) => { received = [value, error]; });
    expect(received).toEqual([null, 'invalid query']);
  });
});
