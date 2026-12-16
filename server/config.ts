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

function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

const apiUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const isDotCom = /^https:\/\/api\.github\.com$/i.test(apiUrl);
// GitHub Enterprise Server: https://HOST/api/v3 (REST) and https://HOST/api/graphql.
const graphqlUrl = process.env.GITHUB_GRAPHQL_URL || (isDotCom ? 'https://api.github.com/graphql' : apiUrl.replace(/\/v3$/, '') + '/graphql');
const webHost = isDotCom ? 'github.com' : new URL(apiUrl).host;

export const config = {
  port: envInt('PORT', 3800),
  host: process.env.HOST || '127.0.0.1',
  dataDir: process.env.DATA_DIR || path.join(os.homedir(), '.pulley'),
  apiUrl,
  graphqlUrl,
  webHost,
  webUrl: `https://${webHost}`,
  forceDemo: /^(1|true|yes)$/i.test(process.env.PULLEY_DEMO || ''),
  maxNodes: envInt('PULLEY_MAX_NODES', 3000),
  maxFileBytes: envInt('PULLEY_MAX_FILE_BYTES', 512 * 1024),
};
