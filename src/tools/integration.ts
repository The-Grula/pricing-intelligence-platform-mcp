import { readFileSync } from 'node:fs';
import * as z from 'zod';
import { invalidInput } from '../errors.ts';
import { type Operation, operations } from '../spec.ts';
import { defineTool } from '../tool.ts';

const maxResults = 20;

const guides = {
  'first-price-lookup': 'token, IDs, request, response, and why a lookup finds no price or an unexpected one',
  caching: 'how long a price holds, Pricing Version, and webhooks with their signature check',
  'price-releases': 'preparing, testing, reviewing, publishing and undoing price changes through the API',
  'sales-checks': 'sending order and invoice lines, credit notes and cancellations, and reading Discrepancy Cases',
  rebates: 'what invoice lines need for Rebates, reading Rebate Agreements, and recording credit notes',
  'errors-and-retries': 'status codes, problem details, idempotency keys, rate limits and paging',
  'dotnet-sdk': 'setting up the NuGet package, and what it does not cover',
} as const;

const guideNames = Object.keys(guides) as (keyof typeof guides)[];

const apiWords: [RegExp, string][] = [
  [/price[ -]?lists?/i, 'pricing-policies'],
  [/price[ -]?adjustments?|discounts?|fees?|surcharges?/i, 'price-adjustment-policies discounts'],
  [/look(ing)?[ -]?ups?/i, 'by price drivers'],
  [/driver values?/i, 'driver-items'],
  [/margin[ -]?floors?/i, 'margin-floors'],
  [/discrepanc(y|ies)|wrong prices?|charged/i, 'discrepancy-cases sales-checks'],
  [/rebates?|bonus(es)?|kickbacks?/i, 'rebate-agreements rebates'],
  [/order lines?|invoices?|sales[ -]?lines?/i, 'sales-lines'],
  [/tokens?/i, 'personal-access-tokens'],
];

const signedInOnlyTags = ['PersonalAccessTokens', 'PriceCache'];
const signedInOnlyOperations = ['GetMemberships', 'ChangeMembershipRole', 'RemoveMembership', 'ProvisionUser'];

function needsSignedInPerson({ tag, id }: Operation): boolean {
  return signedInOnlyTags.includes(tag) || signedInOnlyOperations.includes(id);
}

function toWords(text: string): string[] {
  return text
    .replace(/(?<=[a-z])(?=[A-Z])/g, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1)
    .map((word) => word.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, ''));
}

const searchIndex = operations.map((operation) => ({
  operation,
  nameWords: new Set(toWords(`${operation.id} ${operation.path} ${operation.tag}`)),
  otherWords: new Set(toWords(`${operation.summary} ${operation.description ?? ''}`)),
}));

function getWeight(word: string): number {
  const uses = searchIndex.filter(({ nameWords, otherWords }) => nameWords.has(word) || otherWords.has(word)).length;
  return uses === 0 ? 0 : Math.log(1 + searchIndex.length / uses);
}

function search(query: string): Operation[] {
  const translated = apiWords.reduce((text, [pattern, words]) => (pattern.test(query) ? `${text} ${words}` : text), query);
  const weights = [...new Set(toWords(translated))].map((word) => ({ word, weight: getWeight(word) }));

  return searchIndex
    .map(({ operation, nameWords, otherWords }) => ({
      operation,
      length: nameWords.size,
      score: weights.reduce((sum, { word, weight }) => sum + (nameWords.has(word) ? 2 * weight : 0) + (otherWords.has(word) ? weight : 0), 0),
    }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score || a.length - b.length)
    .map(({ operation }) => operation);
}

function summarize({ id, method, path, summary }: Operation): object {
  return { operationId: id, request: `${method} ${path}`, summary };
}

export const integrationTools = [
  defineTool({
    name: 'search_api',
    title: 'Search the API',
    description:
      'Find operations of the Grula HTTP API by what they do, to write code that calls it. Works without a token. The API uses other words than Grula itself: a Price List is a pricing policy, and a Price Adjustment is a price adjustment policy, or a discount in Price Releases.',
    effect: 'read',
    isLocal: true,
    input: z.strictObject({
      query: z.string().trim().min(1).describe('For example "look up a price", "webhook" or "create price list".'),
    }),
    run: ({ query }) => {
      const found = search(query);
      return {
        operations: found.slice(0, maxResults).map(summarize),
        ...(found.length > maxResults && { notShown: found.length - maxResults }),
        ...(found.length === 0 && { areas: [...new Set(operations.map(({ tag }) => tag))] }),
      };
    },
  }),
  defineTool({
    name: 'describe_api_operation',
    title: 'Describe an API operation',
    description:
      'Get the exact contract of one operation of the Grula HTTP API: address, headers, parameters, and the JSON Schemas of its request and response. Works without a token. Use it before you write code that calls the operation.',
    effect: 'read',
    isLocal: true,
    input: z.strictObject({ operationId: z.string().trim().min(1).describe('From search_api, for example GetPriceByPriceDrivers.') }),
    run: ({ operationId }) => {
      const operation = operations.find(({ id }) => id.toLowerCase() === operationId.toLowerCase());

      if (!operation) {
        throw invalidInput(`The API has no operation ${operationId}.`, {
          similar: search(operationId).slice(0, 5).map(({ id }) => id),
        });
      }

      const isPublic = operation.id === 'GetSignInOptions';

      return {
        ...summarize(operation),
        ...(operation.description && { description: operation.description }),
        server: 'https://api.grula.net',
        headers: {
          ...(!isPublic && { Authorization: 'Bearer <Personal Access Token>' }),
          ...(operation.acceptsIdempotencyKey && { 'X-Idempotency-Key': '<a new UUID for each change, repeated when you retry it>' }),
          'X-Organization-Id': '<optional; needed if the User belongs to several Organizations and the request has no environmentId>',
        },
        ...(needsSignedInPerson(operation) && { note: "This needs a signed-in person. A Personal Access Token can't call it." }),
        parameters: operation.parameters,
        requestBody: operation.body ?? null,
        response: operation.response ?? "The API document doesn't describe it.",
        documentedStatuses: operation.statuses,
      };
    },
  }),
  defineTool({
    name: 'read_guide',
    title: 'Read an integration guide',
    description: `Read a short guide on integrating with Grula, with rules that the API document leaves out. Works without a token. Topics: ${guideNames
      .map((name) => `${name} (${guides[name]})`)
      .join('; ')}.`,
    effect: 'read',
    isLocal: true,
    input: z.strictObject({ topic: z.enum(guideNames) }),
    run: ({ topic }) => readFileSync(new URL(`../../guides/${topic}.md`, import.meta.url), 'utf8'),
  }),
];
