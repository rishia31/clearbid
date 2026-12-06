import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  simSpeed: number;
  simSeed: number;
  seedDemo: boolean;
  bridgeToken: string;
  serveWeb: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = resolve(env.CLEARBID_DATA_DIR ?? 'data');
  return {
    port: Number(env.CLEARBID_PORT ?? 8790),
    // Localhost only by default: there are no accounts, so anyone who can reach the API controls it.
    host: env.CLEARBID_HOST ?? '127.0.0.1',
    dataDir,
    dbPath: env.CLEARBID_DB ?? resolve(dataDir, 'clearbid.db'),
    // 60 = one real second is one simulated minute, so a 6 h window takes 6 real minutes.
    simSpeed: Number(env.SIM_SPEED ?? 60),
    simSeed: Number(env.SIM_SEED ?? 42),
    seedDemo: env.SEED_DEMO !== '0',
    bridgeToken: env.BRIDGE_TOKEN ?? randomBytes(12).toString('hex'),
    serveWeb: env.SERVE_WEB !== '0',
  };
}
