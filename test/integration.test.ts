import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import type { Client } from '@modelcontextprotocol/client';
import { operations } from '../src/spec.ts';
import { callTool, FakeApi } from './fake-api.ts';

let api: FakeApi;
let client: Client;

before(async () => {
  api = await new FakeApi().start();
  client = await api.connect({ GRULA_TOKEN: '' });
});

after(async () => {
  assert.equal(api.requests.length, 0);
  await api.stop();
});

async function search(query: string): Promise<string[]> {
  return (await callTool(client, 'search_api', { query })).read<{ operations: { operationId: string }[] }>().operations.map(({ operationId }) => operationId);
}

test('searching finds operations by the words of Grula, not only by those of the API', async () => {
  const expected: Record<string, string> = {
    'look up a price': 'GetPriceByPriceDrivers',
    'look up many prices': 'GetPricesByPriceDrivers',
    'price lookup': 'GetPriceByPriceDrivers',
    'create price list': 'CreatePricingPolicy',
    'update a Price List': 'UpdatePricingPolicy',
    'list price adjustments': 'GetPriceAdjustmentPolicies',
    'delete a discount': 'SoftDeletePriceAdjustmentPolicy',
    webhook: 'CreateWebhookEndpoint',
    'register webhook': 'CreateWebhookEndpoint',
    'pricing version': 'GetPricingVersion',
    'customer deals': 'GetCustomerDeals',
    'publish price release': 'PublishPriceRelease',
    'run price tests': 'GetPriceTests',
    'accept a price difference': 'AcceptPriceDifferences',
    'import price file': 'ImportPriceFile',
    'driver values': 'GetDriverItems',
  };

  for (const [query, operationId] of Object.entries(expected)) {
    const found = await search(query);
    assert.ok(found.slice(0, 6).includes(operationId), `"${query}" found ${found.slice(0, 6).join(', ')}`);
  }
});

test('a search that finds nothing names the areas of the API', async () => {
  const result = await callTool(client, 'search_api', { query: 'zebra' });
  assert.ok(result.read<{ areas: string[] }>().areas.includes('Prices'));
});

test('every operation can be described', async () => {
  for (const { id, method, path } of operations) {
    const result = await callTool(client, 'describe_api_operation', { operationId: id });
    assert.equal(result.isError, false, id);
    assert.equal(result.read<{ request: string }>().request, `${method} ${path}`);
  }
});

test('a description says which headers a change needs and what a token cannot do', async () => {
  const change = await callTool(client, 'describe_api_operation', { operationId: 'SubmitPriceRelease' });
  assert.ok(change.read<{ headers: Record<string, string> }>().headers['X-Idempotency-Key']);
  const memberships = await callTool(client, 'describe_api_operation', { operationId: 'removemembership' });
  assert.match(memberships.text, /signed-in person/);
  const unknown = await callTool(client, 'describe_api_operation', { operationId: 'GetPrice' });
  assert.equal(unknown.error.code, 'invalid_input');
  assert.ok(Array.isArray(unknown.error.similar));
});

test('there is a guide for every topic, and every operation a guide names exists', async () => {
  const { tools } = await client.listTools();
  const schema = tools.find(({ name }) => name === 'read_guide')?.inputSchema;
  const topics = (schema?.properties?.topic as { enum: string[] }).enum;
  assert.deepEqual(topics.map((topic) => `${topic}.md`).toSorted(), readdirSync(new URL('../guides', import.meta.url)).toSorted());

  for (const topic of topics) {
    const { text } = await callTool(client, 'read_guide', { topic });
    assert.match(text, /^# /);

    for (const [, method, path] of text.matchAll(/\b(GET|POST|PUT|DELETE) (\/api\/v1\/[^\s`?|,.]*)/g)) {
      assert.ok(operations.some((operation) => operation.method === method && operation.path === path), `${topic}: ${method} ${path}`);
    }
  }
});
