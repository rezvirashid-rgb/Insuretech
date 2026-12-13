import { env } from './platform/env';
import { createApp } from './bootstrap';

async function main() {
  const cfg = env();
  const app = await createApp();
  await app.listen(cfg.API_PORT);
  console.log(`Rokkhok API listening on :${cfg.API_PORT}${cfg.DEMO_MODE ? ' [DEMO MODE]' : ''}`);
}
void main();
