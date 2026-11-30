import { createPool, type Pool } from 'mysql2/promise';
import type { DatabaseConfig } from './config';

type PoolState = 'stopped' | 'connecting' | 'ready' | 'stopping';

let pool: Pool | undefined;
let state: PoolState = 'stopped';
let connectionMonitor: { pool: Pool; promise: Promise<void> } | undefined;
let closingPool: Promise<void> | undefined;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createConnectionPool(config: DatabaseConfig): Pool {
  if (pool || state === 'stopping') throw new Error('The cybermysql connection pool is already initialized or stopping.');
  pool = createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: config.connectionLimit,
    queueLimit: config.queueLimit,
    charset: config.charset,
    connectTimeout: config.connectTimeout,
    enableKeepAlive: config.enableKeepAlive,
    multipleStatements: config.multipleStatements,
    timezone: config.timezone as 'local' | 'Z' | string,
    dateStrings: config.dateStrings,
    supportBigNumbers: config.supportBigNumbers,
    bigNumberStrings: config.bigNumberStrings,
    decimalNumbers: config.decimalNumbers,
    ssl: config.ssl === true ? {} : config.ssl || undefined,
    waitForConnections: true,
    jsonStrings: true,
    namedPlaceholders: true,
    disableEval: true,
  });
  state = 'connecting';
  if (config.multipleStatements) {
    console.warn('[cybermysql] multipleStatements is enabled. Use bound parameters; avoid concatenating untrusted SQL.');
  }
  return pool;
}

export function getPool(): Pool {
  if (!pool) throw new Error('cybermysql is stopped; start the resource before using its SQL exports.');
  return pool;
}

export function markPoolReady(owner: Pool | undefined = pool): void {
  if (!owner || pool !== owner) return;
  state = 'ready';
}

export function isPoolReady(): boolean {
  return state === 'ready';
}

export function markPoolUnavailable(owner: Pool | undefined = pool): void {
  if (!owner || pool !== owner || state === 'stopping' || state === 'stopped') return;
  state = 'connecting';
  void monitorConnection(owner);
}

export async function waitUntilReady(): Promise<void> {
  const current = getPool();
  while (pool === current && state !== 'ready') await delay(50);
  if (pool !== current) throw new Error('cybermysql stopped before the database connection became ready.');
}

export async function monitorConnection(current: Pool = getPool()): Promise<void> {
  if (connectionMonitor?.pool === current) return connectionMonitor.promise;
  const monitor: { pool: Pool; promise: Promise<void> } = { pool: current, promise: Promise.resolve() };
  monitor.promise = (async () => {
    let backoffMs = 500;
    while (pool === current) {
      try {
        await current.query('SELECT 1');
        markPoolReady(current);
        return;
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error(String(cause));
        console.error(`[cybermysql] Database connection check failed: ${error.message}`);
        if (pool !== current) return;
        await delay(backoffMs);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
  })().finally(() => {
    if (connectionMonitor === monitor) connectionMonitor = undefined;
  });
  connectionMonitor = monitor;
  return monitor.promise;
}

export async function closePool(): Promise<void> {
  if (closingPool) return closingPool;
  const current = pool;
  if (!current) {
    if (state !== 'stopping') state = 'stopped';
    return;
  }
  state = 'stopping';
  pool = undefined;
  closingPool = current.end().finally(() => {
    if (!pool) state = 'stopped';
    closingPool = undefined;
  });
  return closingPool;
}
