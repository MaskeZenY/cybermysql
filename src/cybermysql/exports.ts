import { withOptionalCallback } from './callbackExport';

type ExportHandler = (...args: unknown[]) => unknown;
type ExportRegistrar = (name: string, callback: ExportHandler) => void;

export interface CyberMpExportsHost {
  exports?: ExportRegistrar;
}

interface RuntimeWithExports {
  exports?: ExportRegistrar;
}

export function registerExports(mp: CyberMpExportsHost, api: object): string {
  const documentedRegistrar = mp.exports;
  const runtimeRegistrar = (globalThis as typeof globalThis & RuntimeWithExports).exports;
  const register = typeof documentedRegistrar === 'function' ? documentedRegistrar.bind(mp) : runtimeRegistrar;
  if (typeof register !== 'function') {
    throw new Error('CyberMP export registration is unavailable in this server runtime.');
  }

  for (const [name, value] of Object.entries(api)) {
    if (typeof value !== 'function') throw new TypeError(`CyberMP export '${name}' must be a function.`);
    const handler = value as ExportHandler;
    const exportedHandler = name === 'startTransaction' ? handler : withOptionalCallback(handler);
    register(name, exportedHandler);
  }
  return typeof documentedRegistrar === 'function' ? 'mp.exports' : 'globalThis.exports';
}
