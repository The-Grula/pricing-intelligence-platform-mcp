import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { GrulaError, invalidInput } from './errors.ts';
import type { Runtime } from './runtime.ts';

type Env = Runtime['env'];

export const productionApiUrl = 'https://api.grula.net';
const localHosts = ['localhost', '127.0.0.1', '[::1]'];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CliConfig {
  environment?: string;
  login?: { apiUrl: string; token: string };
}

export function readSetting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value && !value.startsWith('${') ? value : undefined;
}

function getCliConfigFile(env: Env): string {
  const folder = readSetting(env, 'GRULA_CONFIG_DIR');
  if (folder) return join(folder, 'config.json');
  if (process.platform === 'win32' && env.APPDATA) return join(env.APPDATA, 'grula', 'config.json');
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'grula', 'config.json');
}

function readCliConfig(env: Env): CliConfig {
  const file = getCliConfigFile(env);

  try {
    return JSON.parse(readFileSync(file, 'utf8')) as CliConfig;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw invalidInput(`The config file ${file} can't be read, or is not valid JSON.`, { hint: 'Ask the person to fix or delete it.' });
  }
}

export function getApiUrl(env: Env): string {
  const value = readSetting(env, 'GRULA_API_URL') ?? productionApiUrl;

  if (!URL.canParse(value)) {
    throw invalidInput('GRULA_API_URL is not a valid address.');
  }

  const url = new URL(value);

  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHosts.includes(url.hostname))) {
    throw invalidInput('GRULA_API_URL must use https. Plain http is allowed only for localhost.');
  }

  return url.origin;
}

export function getToken(env: Env): string {
  const token = readSetting(env, 'GRULA_TOKEN');
  if (token) return token;

  const apiUrl = getApiUrl(env);
  const { login } = readCliConfig(env);
  if (login?.apiUrl === apiUrl) return login.token;

  throw new GrulaError('token_missing', `There is no Personal Access Token for ${apiUrl}.`, {
    hint: 'Ask the person to create one in Grula under Settings, and to set GRULA_TOKEN or run "grula auth login". Never ask them to paste it into the chat. search_api, describe_api_operation and read_guide work without a token.',
  });
}

export function getDefaultEnvironmentId(env: Env): string | undefined {
  const fromEnv = readSetting(env, 'GRULA_ENVIRONMENT_ID');

  if (fromEnv && !uuidPattern.test(fromEnv)) {
    throw invalidInput('GRULA_ENVIRONMENT_ID must be a UUID.');
  }

  return (fromEnv ?? readCliConfig(env).environment)?.toLowerCase();
}

export function isReadOnly(env: Env): boolean {
  return !['', '0', 'false'].includes((readSetting(env, 'GRULA_READ_ONLY') ?? '').toLowerCase());
}
