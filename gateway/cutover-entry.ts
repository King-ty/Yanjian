import { DurableObject } from 'cloudflare:workers';
import worker from './worker.ts';

export type { GatewayEnv } from './types.ts';

// Cutover-only entrypoint for deploying slim routes onto a Worker slot that previously hosted
// legacy `DeskVault` Durable Objects. Cloudflare rejects dropping an exported DO class (code 10064),
// and `deleted_classes` would wipe DO SQLite data. Slim routes never touch VAULT; keeping this inert
// class export (with the VAULT binding only in cutover local deploy configs) preserves existing DO
// data and lets `wrangler rollback` restore the original legacy DeskVault implementation cleanly.
export class DeskVault extends DurableObject {}

export default worker;
