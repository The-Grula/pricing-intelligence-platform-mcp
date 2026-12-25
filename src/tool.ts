import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { GrulaError } from './errors.ts';
import type { Session } from './session.ts';

export interface Tool {
  name: string;
  effect: 'read' | 'change';
  register: (server: McpServer, session: Session) => void;
}

interface ToolDefinition<Input extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  effect: Tool['effect'];
  isDestructive?: true;
  isLocal?: true;
  input: Input;
  run: (input: z.output<Input>, session: Session) => unknown;
}

function describeError(error: unknown): string {
  return error instanceof GrulaError
    ? error.toJson()
    : new GrulaError('unexpected', error instanceof Error ? error.message : 'Something went wrong.').toJson();
}

export function defineTool<Input extends z.ZodObject>(definition: ToolDefinition<Input>): Tool {
  const { name, title, description, effect, isDestructive = false, isLocal = false, input, run } = definition;

  return {
    name,
    effect,
    register: (server, session) => {
      const callback = async (args: unknown) => {
        try {
          const text = await run(args as z.output<Input>, session);
          return { content: [{ type: 'text' as const, text: typeof text === 'string' ? text : JSON.stringify(text) }] };
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: describeError(error) }] };
        }
      };

      server.registerTool(
        name,
        {
          title,
          description,
          inputSchema: input as z.ZodObject,
          annotations: { readOnlyHint: effect === 'read', destructiveHint: isDestructive, openWorldHint: !isLocal },
        },
        callback,
      );
    },
  };
}

export const uuid = z.guid('must be a UUID');

export const day = z.iso.date('must be a day like 2026-12-31');

export const environmentId = uuid
  .optional()
  .describe('The Environment. Leave it out to use the configured one, or the only one there is.');

export const page = z.int().min(1).default(1).describe('Starts at 1.');

export const notBlank = z.string().refine((value) => value.trim() !== '', 'must not be blank');

export const driverValues = z.record(notBlank, z.array(notBlank).min(1));

export function startOfDay(date: string): string {
  return `${date}T00:00:00Z`;
}

export function endOfDay(date: string): string {
  return `${date}T23:59:59.999Z`;
}

export function withoutEmpty<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null && field !== undefined)) as Partial<T>;
}

export function groupDrivers(drivers: { name: string; value: string }[]): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};

  for (const { name, value } of drivers) {
    (grouped[name] ??= []).push(value);
  }

  return grouped;
}
