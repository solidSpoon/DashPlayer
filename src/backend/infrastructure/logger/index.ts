export { getMainLogger, pruneOldLogs, setLogLevel, startUncaughtErrorLogging, writeEvent } from './simple-logger';
export type { MainLogger } from './simple-logger';
export { createTraceId, getCurrentTraceId, isTraceId, resolveTraceId, runWithTrace, runWithoutTrace } from './trace-context';
