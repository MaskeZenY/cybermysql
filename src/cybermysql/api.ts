import { performance } from 'node:perf_hooks';
import type { Pool, PoolConnection, QueryResult } from 'mysql2/promise';
import { isPoolReady, markPoolReady, markPoolUnavailable, waitUntilReady } from './pool';
import {
  normalizeBatch,
  normalizeStatement,
  normalizeTransaction,
  resolveQuery,
  type QueryInput,
  type SqlParameters,
  type TransactionInput,
} from './query';

type ResultHeader = { affectedRows?: number; insertId?: number };
type TransactionQuery = (query: string, values?: SqlParameters) => Promise<unknown>;
type TransactionCallback = (query: TransactionQuery) => Promise<boolean | void>;
const TRANSACTION_TIMEOUT_MS = 30_000;
const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND', 'EPIPE',
  'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
]);

function firstRow(result: QueryResult): unknown {
  return Array.isArray(result) ? (result as unknown[])[0] ?? null : null;
}

function scalar(result: QueryResult): unknown {
  const row = firstRow(result);
  return row && typeof row === 'object' ? Object.values(row)[0] ?? null : null;
}

function asError(value: unknown): Error & { code?: string } {
  return value instanceof Error ? value as Error & { code?: string } : new Error(String(value));
}

async function rollbackAfterFailure(connection: PoolConnection, cause: unknown): Promise<never> {
  try {
    await connection.rollback();
  } catch (rollbackCause) {
    throw new AggregateError(
      [asError(cause), asError(rollbackCause)],
      'The SQL operation failed and its transaction could not be rolled back.',
    );
  }
  throw cause;
}

function isConnectionError(error: Error & { code?: string }): boolean {
  return CONNECTION_ERROR_CODES.has(error.code ?? '');
}

function logQueryTime(method: string, startedAt: number, warningThresholdMs: number): void {
  const elapsed = performance.now() - startedAt;
  if (warningThresholdMs > 0 && elapsed >= warningThresholdMs) {
    console.warn(`[cybermysql] Slow ${method} operation (${elapsed.toFixed(1)} ms).`);
  }
}

async function run<T>(
  pool: Pool,
  method: string,
  operation: () => Promise<T>,
  warningThresholdMs: number,
): Promise<T> {
  const startedAt = performance.now();
  try {
    const value = await operation();
    markPoolReady(pool);
    logQueryTime(method, startedAt, warningThresholdMs);
    return value;
  } catch (cause) {
    const error = asError(cause);
    if (isConnectionError(error)) markPoolUnavailable(pool);
    throw error;
  }
}

function responseForPrepared(query: string, result: QueryResult): unknown {
  const header = result as ResultHeader;
  if (/^\s*INSERT(?:\s|$)/i.test(query)) return header.insertId ?? null;
  if (/^\s*(?:UPDATE|DELETE)(?:\s|$)/i.test(query)) return header.affectedRows ?? null;
  return result;
}

export function createApi(pool: Pool, slowQueryWarningMs = 200) {
  const queryStore = new Map<number, string>();

  function normalize(query: QueryInput, values?: unknown) {
    return normalizeStatement(query, values, queryStore);
  }

  async function query(query: QueryInput, values?: SqlParameters) {
    return queryWith(query, values);
  }

  async function single(query: QueryInput, values?: SqlParameters) {
    const result = await queryWith(query, values);
    return firstRow(result);
  }

  async function scalarQuery(query: QueryInput, values?: SqlParameters) {
    const result = await queryWith(query, values);
    return scalar(result);
  }

  async function queryWith(query: QueryInput, values?: SqlParameters) {
    const statement = normalize(query, values);
    const [result] = await run(pool, 'query', () => pool.query(statement.query, statement.values as never), slowQueryWarningMs);
    return result;
  }

  async function insert(query: QueryInput, values?: SqlParameters) {
    const statement = normalize(query, values);
    const [result] = await run(pool, 'insert', () => pool.query(statement.query, statement.values as never), slowQueryWarningMs);
    return (result as ResultHeader).insertId ?? null;
  }

  async function update(query: QueryInput, values?: SqlParameters) {
    const statement = normalize(query, values);
    const [result] = await run(pool, 'update', () => pool.query(statement.query, statement.values as never), slowQueryWarningMs);
    return (result as ResultHeader).affectedRows ?? null;
  }

  async function executeBatch(method: 'prepare' | 'rawExecute', query: QueryInput, parameters?: unknown) {
    const sql = resolveQuery(query, queryStore);
    const batch = normalizeBatch(sql, parameters);
    const results: unknown[] = [];
    for (const values of batch) {
      const [result] = await run(pool, method, () => pool.execute(sql, values as never), slowQueryWarningMs);
      results.push(method === 'prepare' ? responseForPrepared(sql, result) : result);
    }
    return results.length === 1 ? results[0] : results;
  }

  async function transaction(input: TransactionInput, parameters?: SqlParameters): Promise<boolean> {
    const statements = normalizeTransaction(input, parameters, queryStore);
    const connection = await run(pool, 'transaction checkout', () => pool.getConnection(), slowQueryWarningMs);
    try {
      await run(pool, 'transaction begin', () => connection.beginTransaction(), slowQueryWarningMs);
      for (const statement of statements) {
        await run(pool, 'transaction query', () => connection.query(statement.query, statement.values as never), slowQueryWarningMs);
      }
      await run(pool, 'transaction commit', () => connection.commit(), slowQueryWarningMs);
      return true;
    } catch (error) {
      return await rollbackAfterFailure(connection, error);
    } finally {
      connection.release();
    }
  }

  async function startTransaction(callback: TransactionCallback): Promise<boolean> {
    if (typeof callback !== 'function') throw new TypeError('startTransaction expects an async callback.');
    const connection = await run(pool, 'transaction checkout', () => pool.getConnection(), slowQueryWarningMs);
    let state: 'active' | 'committed' | 'rolled-back' = 'active';
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const queryInTransaction: TransactionQuery = async (query, values = []) => {
      if (state !== 'active' || timedOut) throw new Error('The transaction is no longer active.');
      const statement = normalizeStatement(query, values, queryStore);
      return run(pool, 'transaction query', async () => {
        const [result] = await connection.query(statement.query, statement.values as never);
        return result;
      }, slowQueryWarningMs);
    };

    try {
      await run(pool, 'transaction begin', () => connection.beginTransaction(), slowQueryWarningMs);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error(`Transaction has timed out after ${TRANSACTION_TIMEOUT_MS / 1000} seconds.`));
        }, TRANSACTION_TIMEOUT_MS);
      });
      const result = await Promise.race([callback(queryInTransaction), timeout]);
      if (timedOut) throw new Error('The transaction is no longer active.');
      if (result === false) {
        state = 'rolled-back';
        await connection.rollback();
        return false;
      }
      await run(pool, 'transaction commit', () => connection.commit(), slowQueryWarningMs);
      state = 'committed';
      return true;
    } catch (error) {
      if (state === 'active') {
        state = 'rolled-back';
        await rollbackAfterFailure(connection, error);
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      timedOut = true;
      connection.release();
    }
  }

  function store(query: string): number {
    if (typeof query !== 'string' || query.trim() === '') {
      throw new TypeError('store expects a non-empty SQL string.');
    }
    const id = queryStore.size;
    queryStore.set(id, query);
    return id;
  }

  return {
    query,
    execute: query,
    fetch: query,
    fetchAll: query,
    single,
    fetchSingle: single,
    scalar: scalarQuery,
    fetchScalar: scalarQuery,
    insert,
    update,
    prepare: (query: QueryInput, parameters?: unknown) => executeBatch('prepare', query, parameters),
    rawExecute: (query: QueryInput, parameters?: unknown) => executeBatch('rawExecute', query, parameters),
    transaction,
    startTransaction,
    store,
    isReady: isPoolReady,
    awaitConnection: async (): Promise<true> => {
      await waitUntilReady();
      return true;
    },
    ready: async (): Promise<true> => {
      await waitUntilReady();
      return true;
    },
  };
}
