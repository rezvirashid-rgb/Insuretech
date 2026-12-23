import { resetWorld } from '../src/seed/reset';

/** Resets everything except the append-only audit log, then seeds the synthetic demo world. */
export default async function setup() {
  await resetWorld(`postgresql://rokkhok:rokkhok@localhost:5432/${process.env.TEST_DB ?? 'rokkhok_test'}`);
}
