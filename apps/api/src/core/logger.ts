type LogFields = Record<string, unknown>;

const SENSITIVE = /password|token|secret|authorization|cookie|card/i;

function clean(fields: LogFields = {}): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SENSITIVE.test(key)) continue;
    out[key] = value;
  }
  return out;
}

function write(level: string, message: string, fields?: LogFields) {
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    service: "enterprisex-api",
    message,
    ...clean(fields),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (message: string, fields?: LogFields) => write("info", message, fields),
  warn: (message: string, fields?: LogFields) => write("warn", message, fields),
  error: (message: string, fields?: LogFields) => write("error", message, fields),
};
