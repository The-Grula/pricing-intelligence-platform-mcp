import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { environmentId, FakeApi, organizationId, page, token } from './fake-api.ts';

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

const readTools = [
  'describe_api_operation',
  'find_driver_values',
  'find_price_adjustments',
  'find_price_lists',
  'get_access',
  'get_discrepancy_case',
  'get_price_release',
  'get_rebate_agreement',
  'list_discrepancy_cases',
  'list_lookups_without_price',
  'list_price_releases',
  'list_rebate_agreements',
  'look_up_prices',
  'preview_price_file_in_release',
  'read_guide',
  'run_price_tests',
  'search_api',
];

const changeTools = [
  'change_many_prices_in_release',
  'create_price_release',
  'edit_price_release',
  'end_in_release',
  'import_price_file_into_release',
  'refresh_price_release',
  'remove_change_from_release',
  'save_price_adjustment_in_release',
  'save_price_list_in_release',
  'submit_price_release',
  'withdraw_price_release',
];

test('the tools are these, and none of them can approve, publish, undo, accept a difference, decide a Discrepancy Case or change a Rebate', async () => {
  const { tools } = await (await api.connect()).listTools();
  assert.deepEqual(tools.map(({ name }) => name).toSorted(), [...readTools, ...changeTools].toSorted());
  assert.deepEqual(tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name).toSorted(), readTools);
});

test('GRULA_READ_ONLY hides every tool that changes something', async () => {
  const client = await api.connect({ GRULA_READ_ONLY: '1' });
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).toSorted(), readTools);
  await assert.rejects(client.callTool({ name: 'create_price_release', arguments: { name: 'A', effectiveDate: '2027-01-01' } }));
  assert.equal(api.requests.length, 0);
});

test('starting the server and listing its tools needs no token and sends nothing', async () => {
  const client = await api.connect({ GRULA_TOKEN: '' });
  assert.equal((await client.listTools()).tools.length, 28);
  assert.match(client.getInstructions() ?? '', /A person approves and publishes it/);
  assert.equal(api.requests.length, 0);
});

test('without a token, or with a variable the client did not fill in, a tool says what to do', async () => {
  for (const value of ['', '${GRULA_TOKEN}', '${env:GRULA_TOKEN}']) {
    const result = await api.call('get_access', {}, { GRULA_TOKEN: value });
    assert.equal(result.isError, true);
    assert.equal(result.error.code, 'token_missing');
  }

  assert.equal(api.requests.length, 0);
});

test('the login that the command line saved is used, but only for its own API', async () => {
  api.on('GET /api/v1/identity/me', { body: { name: 'Anna', email: 'anna@example.com' } }).on('GET /api/v1/organizations', page([]));
  const save = (apiUrl: string) => writeFileSync(join(api.folder, 'config.json'), JSON.stringify({ login: { apiUrl, token: 'pip_saved' } }));

  save(api.url);
  assert.equal((await api.call('get_access', {}, { GRULA_TOKEN: '' })).isError, false);
  assert.equal(api.requests[0]?.headers.authorization, 'Bearer pip_saved');

  save('https://api.grula.net');
  assert.equal((await api.call('get_access', {}, { GRULA_TOKEN: '' })).error.code, 'token_missing');
});

test('a token is never sent over plain http to another machine', async () => {
  const result = await api.call('get_access', {}, { GRULA_API_URL: 'http://api.grula.net' });
  assert.match(result.error.message, /must use https/);
});

test('get_access shows the Role and features, and not the token', async () => {
  api
    .on('GET /api/v1/identity/me', { body: { name: 'Anna', email: 'anna@example.com' } })
    .on(`GET /api/v1/organizations/${organizationId}/memberships/mine`, { body: { role: 'Editor', permissions: ['EditPriceReleases'] } })
    .on('GET /api/v1/price-releases/availability', { body: { enabled: true } })
    .on('GET /api/v1/price-tests/availability', { body: { enabled: true } })
    .on('GET /api/v1/sales-checks/availability', { body: { enabled: true } })
    .on('GET /api/v1/rebates/availability', { body: { enabled: true } })
    .on('GET /api/v1/price-files/availability', { body: { enabled: false } })
    .on('GET /api/v1/customer-deals/availability', { body: { enabled: false } });
  const result = await api.call('get_access');
  assert.deepEqual(result.read(), {
    user: 'Anna',
    apiUrl: api.url,
    readOnly: false,
    configuredEnvironmentId: environmentId,
    organizations: [
      {
        id: organizationId,
        name: 'ACME',
        role: 'Editor',
        permissions: ['EditPriceReleases'],
        environments: [{ id: environmentId, name: 'Production', features: { priceReleases: true, priceTests: true, priceFiles: false, salesChecks: true, rebates: true, customerDeals: false } }],
      },
    ],
  });
  assert.ok(!result.text.includes(token));
  assert.match(String(api.requests[0]?.headers['user-agent']), /^grula-mcp\//);
});
