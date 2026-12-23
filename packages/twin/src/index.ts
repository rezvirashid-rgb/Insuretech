import { join } from 'node:path';

export * from './random';
export * from './world';
export * from './simulate';
/** The compiled file a worker thread starts from. */
export const WORKER_FILE = join(__dirname, 'worker.js');
