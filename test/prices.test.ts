import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { callTool, environmentId, FakeApi, organizationId, page, priceListId } from './fake-api.ts';

const otherEnvironmentId = '55555555-5555-4555-8555-555555555555';
const categoryId = '66666666-6666-4666-8666-666666666666';
const lookup = { drivers: { Product: 'ABC' }, currency: 'eur' };

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

test('a price lookup sends what an integration would, and names the Environment', async () => {
  api.on('POST /api/v1/prices', {
    body: [
      { amount: { amount: 95, currencyThreeLetterCode: 'EUR' }, priceComponents: [], pricingVersion: 42 },
      { amount: null, priceComponents: [], pricingVersion: 42 },
      null,
    ],
  });
  const result = await api.call('look_up_prices', { lookups: [{ ...lookup, date: '2027-01-15', quantity: 100 }, lookup, lookup] });
  assert.deepEqual(api.sent('POST /api/v1/prices')[0]?.body, {
    environmentId,
    priceRequests: [
      { priceDrivers: [{ name: 'Product', value: 'ABC' }], currencyThreeLetterCode: 'EUR', pricingDate: '2027-01-15T00:00:00Z', quantity: 100 },
      { priceDrivers: [{ name: 'Product', value: 'ABC' }], currencyThreeLetterCode: 'EUR', pricingDate: null },
      { priceDrivers: [{ name: 'Product', value: 'ABC' }], currencyThreeLetterCode: 'EUR', pricingDate: null },
    ],
  });
  assert.equal(api.sent('POST /api/v1/prices')[0]?.headers['x-organization-id'], organizationId);
  const { environment, prices } = result.read<{ environment: { name: string }; prices: { amount: number | null; pricingVersion: number | null }[] }>();
  assert.equal(environment.name, 'Production');
  assert.deepEqual(prices.map(({ amount }) => amount), [95, null, null]);
});

test('explaining a price shows its steps in the words of Grula', async () => {
  api.on('POST /api/v1/prices', {
    body: [
      {
        amount: { amount: 95, currencyThreeLetterCode: 'EUR' },
        pricingVersion: 42,
        priceComponents: [
          { pricingPolicyId: priceListId, amount: { amount: 100, currencyThreeLetterCode: 'EUR' } },
          {
            priceAdjustmentPolicyId: categoryId,
            priceAdjustmentPolicyActionId: '4CA1CD99-1115-47C7-9D20-019581B87CEB',
            priceAdjustmentPolicyActionName: 'Decrease',
            priceAdjustmentPolicyValue: 5,
            appliedAmount: -5,
            subtotalAmount: 95,
          },
        ],
      },
    ],
  });
  const result = await api.call('look_up_prices', { lookups: [lookup], explain: true });
  assert.deepEqual(result.read<{ prices: { steps: unknown }[] }>().prices[0]?.steps, [
    { priceListId, price: 100 },
    { priceAdjustmentId: categoryId, action: 'DecreaseByPercent', value: 5, changedPriceBy: -5, priceAfter: 95 },
  ]);
});

test('invalid lookups are refused before anything is sent', async () => {
  const client = await api.connect();
  const invalid = [
    [],
    [{ drivers: {}, currency: 'EUR' }],
    [{ drivers: { Product: ' ' }, currency: 'EUR' }],
    [{ drivers: { Product: 'ABC' }, currency: 'EURO' }],
    [{ drivers: { Product: 'ABC' }, currency: 'EUR', date: '2027-02-30' }],
    [{ drivers: { Product: 'ABC' }, currency: 'EUR', quantity: 0 }],
    [{ drivers: { Product: 'ABC' }, currency: 'EUR', pricingDate: '2027-01-01' }],
    Array.from({ length: 101 }, () => lookup),
  ];

  for (const lookups of invalid) {
    const outcome = await callTool(client, 'look_up_prices', { lookups }).catch((error: Error) => error);
    assert.ok(outcome instanceof Error || outcome.isError, JSON.stringify(lookups).slice(0, 100));
  }

  assert.equal(api.requests.length, 0);
});

test('with several Environments, a read asks which one, and an unknown one is refused', async () => {
  api.withEnvironments({ id: environmentId, name: 'Production' }, { id: otherEnvironmentId, name: 'Staging' }).on('GET /api/v1/pricing-policies', page([]));
  const env = { GRULA_ENVIRONMENT_ID: '' };
  const unclear = await api.call('find_price_lists', {}, env);
  assert.equal(unclear.error.code, 'environment_required');
  assert.equal((unclear.error.choices as unknown[]).length, 2);
  const chosen = await api.call('find_price_lists', { environmentId: otherEnvironmentId.toUpperCase() }, env);
  assert.equal(chosen.read<{ environment: { name: string } }>().environment.name, 'Staging');
  const unknown = await api.call('find_price_lists', { environmentId: priceListId }, env);
  assert.equal(unknown.error.code, 'environment_not_found');
});

test('with only one Environment, a read uses it and a change still asks', async () => {
  api.on('GET /api/v1/pricing-policies', page([]));
  const env = { GRULA_ENVIRONMENT_ID: '' };
  assert.equal((await api.call('find_price_lists', {}, env)).isError, false);
  const change = await api.call('create_price_release', { name: 'January prices', effectiveDate: '2027-01-01' }, env);
  assert.equal(change.error.code, 'environment_required');
  assert.ok(api.requests.every(({ method }) => method === 'GET'));
});

test('a Price List of another Environment is not shown', async () => {
  api.on(`GET /api/v1/pricing-policies/${priceListId}`, { body: { id: priceListId, environmentId: otherEnvironmentId } });
  assert.equal((await api.call('find_price_lists', { priceListId })).error.code, 'not_found');
});

test('drivers are listed with what uses them, and values can be searched', async () => {
  api
    .on('GET /api/v1/pricing-policy-drivers', page([{ id: 'p1', driverId: 'd1', name: 'Product' }]))
    .on('GET /api/v1/price-adjustment-policy-categories', page([{ id: categoryId, name: 'Discounts', order: 1 }]))
    .on(`GET /api/v1/price-adjustment-policy-categories/${categoryId}/drivers`, page([{ id: 'c1', driverId: 'd1', name: 'Product' }, { id: 'c2', driverId: 'd2', name: 'Client' }]))
    .on('GET /api/v1/drivers/d2/driver-items', page([{ id: 'i1', name: 'ACME', value: 'ACME GmbH', description: '' }]));
  assert.deepEqual((await api.call('find_driver_values')).read<{ drivers: unknown }>().drivers, [
    { name: 'Product', usedBy: ['Price Lists', 'Price Adjustments: Discounts'] },
    { name: 'Client', usedBy: ['Price Adjustments: Discounts'] },
  ]);
  const values = await api.call('find_driver_values', { driver: 'client', search: 'acme' });
  assert.deepEqual(values.read<{ values: unknown }>().values, [{ value: 'ACME GmbH', name: 'ACME' }]);
  assert.equal(api.sent('GET /api/v1/drivers/d2/driver-items')[0]?.query.get('searchTerm'), 'acme');
  assert.deepEqual((await api.call('find_driver_values', { driver: 'Region' })).error.drivers, ['Product', 'Client']);
});

test('the first page of lookups without a price is page 0 for the API', async () => {
  api.on('GET /api/v1/analytics/price-lookups/null-price-drivers', {
    body: { items: [{ priceDriversJson: '[{"Name":"Product","Value":"XYZ"}]', nullPriceCount: 3, lastSeen: '2026-12-24T10:00:00Z' }], total: 51 },
  });
  const result = await api.call('list_lookups_without_price', { from: '2026-12-01', to: '2026-12-24' });
  const query = api.sent('GET /api/v1/analytics/price-lookups/null-price-drivers')[0]?.query;
  assert.equal(query?.get('pageIndex'), '0');
  assert.equal(query?.get('toDate'), '2026-12-24T23:59:59.999Z');
  const { lookups, hasMore } = result.read<{ lookups: unknown; hasMore: boolean }>();
  assert.deepEqual(lookups, [{ drivers: { Product: 'XYZ' }, count: 3, lastSeen: '2026-12-24T10:00:00Z' }]);
  assert.equal(hasMore, true);
});

test('API failures become clear errors, and only temporary ones are repeated', async () => {
  const cases = [
    { response: { status: 401 }, code: 'token_rejected', requests: 1 },
    { response: { status: 403, body: { detail: 'Not a member' } }, code: 'not_permitted', requests: 1 },
    { response: { status: 500, body: { title: 'Internal Server Error' } }, code: 'api_error', requests: 1 },
    { response: { status: 429, headers: { 'Retry-After': '0' } }, code: 'rate_limited', requests: 4 },
    { response: { status: 503, headers: { 'Retry-After': '0' } }, code: 'unavailable', requests: 4 },
  ];

  for (const { response, code, requests } of cases) {
    api.requests.length = 0;
    api.on('GET /api/v1/pricing-policies', response);
    assert.equal((await api.call('find_price_lists')).error.code, code);
    assert.equal(api.sent('GET /api/v1/pricing-policies').length, requests);
  }
});
