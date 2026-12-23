import { parentPort, workerData } from 'node:worker_threads';
import { simulate, type TwinInput } from './simulate';

/** Runs beside the API so that a long simulation never slows a customer down. */
try { parentPort!.postMessage({ ok: true, result: simulate(workerData as TwinInput) }); } catch (e) { parentPort!.postMessage({ ok: false, error: (e as Error).message }); }
