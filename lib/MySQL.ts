export type Query = string | number;
export type Parameters = Record<string, unknown> | unknown[];
export type Callback<T = unknown> = (result: T | null, error?: Error | null) => void;
export type TransactionStatement =
  | string
  | number
  | [Query, Parameters]
  | { query: Query; values?: Parameters; parameters?: Parameters };
export type Transaction = TransactionStatement[];

type ProviderMethod = (...args: unknown[]) => unknown;
type Provider = Record<string, ProviderMethod>;

interface RuntimeScope {
  exports?: Record<string, Provider>;
  mp?: { exports?: Record<string, Provider> };
}

function getProvider(): Provider {
  const runtime = globalThis as typeof globalThis & RuntimeScope;
  const provider = runtime.mp?.exports?.cybermysql ?? runtime.exports?.cybermysql;
  if (!provider) throw new Error('cybermysql is unavailable. Start it before this resource and check server.toml load order.');
  return provider;
}

function normalizeArgs<T>(
  query: Query | Transaction,
  parameters?: Parameters | Callback<T>,
  callback?: Callback<T>,
  isTransaction = false,
): [Query | Transaction, Parameters | undefined, Callback<T> | undefined] {
  if (isTransaction ? !Array.isArray(query) : (typeof query !== 'string' && typeof query !== 'number')) {
    throw new TypeError(isTransaction
      ? 'First argument expected a transaction array.'
      : `First argument expected a SQL string or stored query id, received ${typeof query}.`);
  }
  if (typeof parameters === 'function' && callback === undefined) {
    callback = parameters;
    parameters = undefined;
  }
  if (parameters !== undefined && (!parameters || typeof parameters !== 'object')) {
    throw new TypeError('Second argument expected an array or parameter object.');
  }
  if (callback !== undefined && typeof callback !== 'function') {
    throw new TypeError('Third argument expected a callback function.');
  }
  return [query, parameters as Parameters | undefined, callback];
}

function invoke<T = unknown>(
  method: string,
  query: Query | Transaction,
  parameters?: Parameters | Callback<T>,
  callback?: Callback<T>,
  isTransaction = false,
): Promise<T> {
  try {
    [query, parameters, callback] = normalizeArgs(query, parameters, callback, isTransaction);
  } catch (error) {
    return Promise.reject(error);
  }
  return new Promise<T>((resolve, reject) => {
    try {
      getProvider()[method](query, parameters, (result: unknown, error: unknown) => {
        if (error) {
          const failure = error instanceof Error ? error : new Error(String(error));
          try { callback?.(null, failure); } catch (callbackError) { reject(callbackError); return; }
          reject(failure);
          return;
        }
        try { callback?.(result as T, null); } catch (callbackError) { reject(callbackError); return; }
        resolve(result as T);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function createQueryMethod<T = unknown>(method: string) {
  return (query: Query, parameters?: Parameters | Callback<T>, callback?: Callback<T>) =>
    invoke<T>(method, query, parameters, callback);
}

function createTransactionMethod() {
  return (queries: Transaction, parameters?: Parameters | Callback<boolean>, callback?: Callback<boolean>) =>
    invoke<boolean>('transaction', queries, parameters, callback, true);
}

function store(query: string): number {
  if (typeof query !== 'string' || query.trim() === '') {
    throw new TypeError('store expects a non-empty SQL string.');
  }
  const result = getProvider().store(query);
  if (typeof result !== 'number') throw new Error('cybermysql did not return a query store id.');
  return result;
}

async function awaitConnection(): Promise<true> {
  return await getProvider().awaitConnection() as true;
}

function ready(callback?: () => void): Promise<true> {
  const promise = awaitConnection();
  if (callback) return promise.then((value) => { callback(); return value; });
  return promise;
}

const methods = {
  store,
  ready,
  isReady: () => getProvider().isReady() as boolean,
  awaitConnection,
  query: createQueryMethod('query'),
  single: createQueryMethod('single'),
  scalar: createQueryMethod('scalar'),
  insert: createQueryMethod<number | null>('insert'),
  update: createQueryMethod<number | null>('update'),
  prepare: createQueryMethod('prepare'),
  rawExecute: createQueryMethod('rawExecute'),
  transaction: createTransactionMethod(),
  startTransaction: (callback: (query: (statement: string, values?: Parameters) => Promise<unknown>) => Promise<boolean | void>) =>
    Promise.resolve(getProvider().startTransaction(callback) as Promise<boolean>),
};

export const MySQL = Object.assign(methods, {
  execute: methods.query,
  fetch: methods.query,
  fetchAll: methods.query,
  fetchSingle: methods.single,
  fetchScalar: methods.scalar,
});

export default MySQL;
