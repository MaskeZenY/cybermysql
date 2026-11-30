export type ExportHandler = (...args: any[]) => unknown;
export type ExportCallback = (value: unknown, error: string | null) => void;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function withOptionalCallback(handler: ExportHandler): ExportHandler {
  return (...args) => {
    const callback = typeof args[args.length - 1] === 'function'
      ? args.pop() as ExportCallback
      : undefined;

    let result: unknown;
    try {
      result = handler(...args);
    } catch (error) {
      if (!callback) throw error;
      callback(null, errorMessage(error));
      return undefined;
    }

    if (!callback) return result;

    void Promise.resolve(result)
      .then((value) => callback(value, null), (error) => callback(null, errorMessage(error)))
      .catch((error) => console.error(`[cybermysql] Export callback failed: ${errorMessage(error)}`));

    return undefined;
  };
}
