/** Runs the face engine on its own thread, so the site stays responsive while photos are scanned. */
import { parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import { FaceEngine } from './engine.js';

const { modelsDir, threads } = workerData as { modelsDir: string; threads: number };
sharp.cache(false);
sharp.concurrency(threads);

const engine = FaceEngine.load(modelsDir, threads);
engine.catch(() => {}); // reported with the first request

parentPort!.on('message', async ({ id, file }: { id: number; file: string }) => {
  let loaded: FaceEngine;
  try {
    loaded = await engine;
  } catch (e) {
    parentPort!.postMessage({ id, fatal: `The face models could not be loaded: ${(e as Error).message}` });
    return;
  }
  try {
    parentPort!.postMessage({ id, result: await loaded.analyze(file) });
  } catch (e) {
    parentPort!.postMessage({ id, error: (e as Error).message });
  }
});
