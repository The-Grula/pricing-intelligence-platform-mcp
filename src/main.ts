#!/usr/bin/env node
import { setTimeout as sleep } from 'node:timers/promises';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readSetting } from './config.ts';
import { createServer } from './server.ts';

const runtime = {
  env: process.env,
  workingFolder: readSetting(process.env, 'CLAUDE_PROJECT_DIR') ?? process.cwd(),
  sleep: async (milliseconds: number) => {
    await sleep(milliseconds);
  },
};

serveStdio(() => createServer(runtime), {
  onerror: (error) => {
    console.error(error.message);
  },
});
