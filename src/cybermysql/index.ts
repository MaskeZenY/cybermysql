import type { MpServer } from '@cybermp/server-types';
import { createApi } from './api';
import { readConfig } from './config';
import { registerExports, type CyberMpExportsHost } from './exports';
import { closePool, createConnectionPool, isPoolReady, monitorConnection } from './pool';

declare const mp: MpServer & CyberMpExportsHost;

const resourceName = mp.resources.getCurrentName();
const configText = mp.resources.loadFile(resourceName, 'config.json');
if (!configText) {
  throw new Error(`[cybermysql] Missing ${resourceName}/config.json. Copy config.example.json and set database credentials.`);
}

const config = readConfig(configText);
const pool = createConnectionPool(config);
const api = createApi(pool, config.slowQueryWarningMs);
const exportRuntime = registerExports(mp, api);

console.log(`[cybermysql] SQL exports registered through ${exportRuntime}.`);
void monitorConnection(pool).then(() => {
  if (isPoolReady()) console.log(`[cybermysql] Connected to ${config.host}:${config.port}/${config.database}.`);
});

mp.events.on('resourceStop', () => {
  void closePool()
    .then(() => console.log('[cybermysql] Connection pool closed.'))
    .catch((error: Error) => console.error(`[cybermysql] Failed to close pool: ${error.message}`));
});
