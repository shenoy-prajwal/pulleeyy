import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A .env file in the working directory, for running without Docker. Real environment wins.
try {
  for (const line of fs.readFileSync(path.resolve(process.cwd(), '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {
  /* no .env */
}

/** PULLEEYY_* settings; the PULLEY_* names from before the rename still work. */
export function env(name: string): string | undefined {
  return process.env[`PULLEEYY_${name}`] ?? process.env[`PULLEY_${name}`];
}

function envInt(value: string | undefined, fallback: number): number {
  const v = Number(value);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

const apiUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const isDotCom = /^https:\/\/api\.github\.com$/i.test(apiUrl);
// GitHub Enterprise Server: https://HOST/api/v3 (REST) and https://HOST/api/graphql.
const graphqlUrl = process.env.GITHUB_GRAPHQL_URL || (isDotCom ? 'https://api.github.com/graphql' : apiUrl.replace(/\/v3$/, '') + '/graphql');
const webHost = isDotCom ? 'github.com' : new URL(apiUrl).host;

export const config = {
  port: envInt(process.env.PORT, 3800),
  host: process.env.HOST || '127.0.0.1',
  dataDir: process.env.DATA_DIR || path.join(os.homedir(), '.pulleeyy'),
  apiUrl,
  graphqlUrl,
  webHost,
  webUrl: `https://${webHost}`,
  forceDemo: /^(1|true|yes)$/i.test(env('DEMO') || ''),
  maxNodes: envInt(env('MAX_NODES'), 3000),
  maxFileBytes: envInt(env('MAX_FILE_BYTES'), 512 * 1024),
};

/**
 * Settings from before the rename lived in ~/.pulley: move them to ~/.pulleeyy once. Called by the
 * server at start-up only, so importing this module (tests, scripts) never touches user data.
 */
export function migrateDataDir(): string | null {
  if (process.env.DATA_DIR) return null;
  const old = path.join(os.homedir(), '.pulley');
  try {
    if (!fs.existsSync(config.dataDir) && fs.existsSync(old)) {
      fs.renameSync(old, config.dataDir);
      return old;
    }
  } catch {
    /* keep going with the new folder */
  }
  return null;
}
