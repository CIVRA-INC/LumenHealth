export type LogFields = Record<string, unknown>;

export type Logger = {
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
};

/** Error class, message and HTTP status only: never the request or entries. */
export function errorFields(error: unknown): LogFields {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  return {
    errorName: error instanceof Error ? error.name : typeof error,
    errorMessage: error instanceof Error ? error.message : String(error),
    ...(status === undefined ? {} : { status }),
  };
}

const write = (level: "info" | "warn" | "error") => (event: string, fields: LogFields = {}) => {
  console[level](JSON.stringify({ level, time: new Date().toISOString(), event, ...fields }));
};

export const consoleLogger: Logger = { info: write("info"), warn: write("warn"), error: write("error") };
