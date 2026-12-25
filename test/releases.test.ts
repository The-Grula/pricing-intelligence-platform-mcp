import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { callTool, environmentId, FakeApi, page, priceListId, releaseId } from './fake-api.ts';

const adjustmentId = '77777777-7777-4777-8777-777777777777';
const categoryId = '66666666-6666-4666-8666-666666666666';
const release = `/api/v1/price-releases/${releaseId}`;
const eur = { currencyThreeLetterCode: 'EUR', amount: 100, validTo: null, minPriceAmount: 80, maxPriceAmount: null, minPercentOfBase: null, maxPercentOfBase: null, unitCost: null };
const pln = { ...eur, currencyThreeLetterCode: 'PLN', amount: 430, minPriceAmount: null };
const decrease = { actionId: '4ca1cd99-1115-47c7-9d20-019581b87ceb', amount: 5, minAmount: null, maxAmount: null, validTo: null };
const rounding = { actionId: '2e4c73ad-d7b3-48a5-93e1-019581b87ceb', amount: null, minAmount: null, maxAmount: null, validTo: null };

const body = {
  id: releaseId,
  name: 'January prices',
  effectiveDate: '2027-01-01',
  status: 'Draft',
  isApprovedByAuthor: false,
  version: 'v7',
  problems: [],
  activities: [],
  items: [
    {
      id: 'c1',
      kind: 'PriceList',
      action: 'Change',
      targetId: priceListId,
      drivers: [{ name: 'Product', values: ['ABC'] }],
      prices: [{ currencyThreeLetterCode: 'EUR', currentAmount: 100, newAmount: 105, changePercent: 5, limitsChanged: false }],
      currentActions: [],
      newActions: [],
      problems: [{ kind: 'OutOfDate', isBlocking: true, detail: null }],
      wasLeftOnUndo: false,
    },
  ],
};

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
  api
    .on(`GET ${release}`, { body })
    .on(`GET ${release}/price-lists/${priceListId}`, {
      body: { priceListId, isNew: false, driverItems: [{ driverId: 'p1', driverItemId: 'i1', name: 'ABC' }], prices: [eur, pln] },
    })
    .on(`PUT ${release}/price-lists`, { body: priceListId })
    .on(`GET ${release}/discounts/${adjustmentId}`, {
      body: {
        discountId: adjustmentId,
        categoryId,
        isNew: false,
        driverItems: [{ driverId: 'c1', driverItemId: 'i2', name: 'ACME' }],
        actions: [{ ...decrease, name: 'Decrease' }, { ...rounding, name: 'Round' }],
      },
    })
    .on(`PUT ${release}/discounts`, { body: adjustmentId });
});

afterEach(() => api.stop());

test('changing one price keeps the other currencies and the other fields', async () => {
  const result = await api.call('save_price_list_in_release', { releaseId, priceListId, prices: [{ currency: 'EUR', amount: 105, lastDay: '2027-06-30' }] });
  assert.equal(result.isError, false, result.text);
  const [request] = api.sent(`PUT ${release}/price-lists`);
  assert.deepEqual(request?.body, {
    environmentId,
    priceListId,
    driverItems: [{ pricingPolicyDriverId: 'p1', driverItemId: 'i1' }],
    prices: [pln, { ...eur, amount: 105, validTo: '2027-06-30T23:59:59.999Z' }],
  });
  assert.match(String(request?.headers['x-idempotency-key']), /^[0-9a-f-]{36}$/);
  assert.ok(!result.text.includes('v7'));
});

test('null clears a field, and a price ends only when its currency is named', async () => {
  await api.call('save_price_list_in_release', { releaseId, priceListId, prices: [{ currency: 'EUR', minPriceAmount: null }], endCurrencies: ['PLN'] });
  assert.deepEqual((api.sent(`PUT ${release}/price-lists`)[0]?.body as { prices: unknown }).prices, [{ ...eur, minPriceAmount: null }]);
});

test('unclear or harmful Price List changes are refused, and nothing is sent', async () => {
  const client = await api.connect();
  const refused = [
    { priceListId, endCurrencies: ['EUR', 'PLN'] },
    { priceListId, endCurrencies: ['USD'] },
    { priceListId, prices: [{ currency: 'USD' }] },
    { priceListId, prices: [{ currency: 'EUR', amount: 1 }, { currency: 'eur', amount: 2 }] },
    { priceListId, prices: [{ currency: 'EUR', amount: 1 }], endCurrencies: ['EUR'] },
    { priceListId },
    { prices: [{ currency: 'EUR', amount: 1 }] },
    { priceListId, drivers: { Product: ['ABC'] }, prices: [{ currency: 'EUR', amount: 1 }] },
  ];

  for (const input of refused) {
    const result = await callTool(client, 'save_price_list_in_release', { releaseId, ...input });
    assert.equal(result.error.code, 'invalid_input', JSON.stringify(input));
  }

  assert.ok(api.requests.every(({ method }) => method === 'GET'));
});

test('a new Price List finds the IDs of its driver values', async () => {
  api
    .on('GET /api/v1/pricing-policy-drivers', page([{ id: 'p1', driverId: 'd1', name: 'Product' }]))
    .on('GET /api/v1/drivers/d1/driver-items', page([{ id: 'i1', name: 'ABC', value: 'ABC ' }, { id: 'i9', name: 'ABCD', value: 'ABCD' }]));
  const input = { releaseId, prices: [{ currency: 'EUR', amount: 12.5 }] };
  const result = await api.call('save_price_list_in_release', { ...input, drivers: { product: ['ABC'] } });
  assert.equal(result.isError, false, result.text);
  assert.deepEqual(api.sent(`PUT ${release}/price-lists`)[0]?.body, {
    environmentId,
    priceListId: null,
    driverItems: [{ pricingPolicyDriverId: 'p1', driverItemId: 'i1' }],
    prices: [{ currencyThreeLetterCode: 'EUR', amount: 12.5 }],
  });
  const misspelt = await api.call('save_price_list_in_release', { ...input, drivers: { Product: ['AB'] } });
  assert.deepEqual(misspelt.error.similar, ['ABC ', 'ABCD']);
  const unknown = await api.call('save_price_list_in_release', { ...input, drivers: { Region: ['EU'] } });
  assert.deepEqual(unknown.error.drivers, ['Product']);
  assert.equal(api.sent(`PUT ${release}/price-lists`).length, 1);
});

test('changing one action of a Price Adjustment keeps the others', async () => {
  const result = await api.call('save_price_adjustment_in_release', { releaseId, priceAdjustmentId: adjustmentId, actions: [{ action: 'DecreaseByPercent', amount: 7 }] });
  assert.equal(result.isError, false, result.text);
  assert.deepEqual(api.sent(`PUT ${release}/discounts`)[0]?.body, {
    environmentId,
    discountId: adjustmentId,
    categoryId,
    driverItems: [{ categoryDriverId: 'c1', driverItemId: 'i2' }],
    actions: [rounding, { ...decrease, amount: 7 }],
  });
});

test('a new Price Adjustment needs a category, and can apply to everything', async () => {
  api
    .on('GET /api/v1/price-adjustment-policy-categories', page([{ id: categoryId, name: 'Discounts', order: 1 }]))
    .on(`GET /api/v1/price-adjustment-policy-categories/${categoryId}/drivers`, page([]));
  const input = { releaseId, drivers: {}, actions: [{ action: 'RoundToWholeNumber' }] };
  assert.equal((await api.call('save_price_adjustment_in_release', input)).error.code, 'invalid_input');
  assert.equal((await api.call('save_price_adjustment_in_release', { ...input, categoryId })).isError, false);
  assert.deepEqual(api.sent(`PUT ${release}/discounts`)[0]?.body, { environmentId, discountId: null, categoryId, driverItems: [], actions: [rounding] });
});

test('get_price_release shows changes, problems and the version', async () => {
  const { release: shown } = (await api.call('get_price_release', { releaseId })).read<{ release: Record<string, unknown> }>();
  assert.equal(shown.version, 'v7');
  assert.equal(shown.changeCount, 1);
  assert.deepEqual(shown.problems, [{ changeId: 'c1', kind: 'OutOfDate', isBlocking: true }]);
  assert.deepEqual(shown.changes, [
    {
      changeId: 'c1',
      change: 'Change',
      kind: 'PriceList',
      id: priceListId,
      drivers: { Product: ['ABC'] },
      prices: [{ currency: 'EUR', currentAmount: 100, newAmount: 105, changePercent: 5, limitsChanged: false }],
    },
  ]);
});

test('submitting sends the version that was read, and a changed release is refused', async () => {
  api.on(`POST ${release}/submit`, { status: 409, body: { title: 'Concurrency Conflict', detail: 'Someone changed it.' } }, { body: releaseId });
  const client = await api.connect();
  const stale = await callTool(client, 'submit_price_release', { releaseId, version: 'v6' });
  assert.equal(stale.error.code, 'conflict');
  const result = await callTool(client, 'submit_price_release', { releaseId, version: 'v7' });
  assert.equal(result.isError, false);
  assert.deepEqual(api.sent(`POST ${release}/submit`).map(({ body: sent }) => sent), [{ version: 'v6', environmentId }, { version: 'v7', environmentId }]);
  assert.match(result.text, /Production of ACME/);
  assert.ok(!result.text.includes('portal.grula.net'));
});

test('the other changes send the right requests', async () => {
  api
    .on('POST /api/v1/price-releases', { body: releaseId })
    .on(`PUT ${release}`, { body: releaseId })
    .on(`POST ${release}/end`, { body: adjustmentId })
    .on(`POST ${release}/mass-update`, { body: { changedCount: 1, skippedCount: 0 } })
    .on(`DELETE ${release}/items/${priceListId}`, { body: releaseId })
    .on(`POST ${release}/refresh`, { body: releaseId })
    .on(`POST ${release}/withdraw`, { body: releaseId });
  const client = await api.connect();
  const calls: [string, Record<string, unknown>, string, unknown][] = [
    ['create_price_release', { name: 'January prices', effectiveDate: '2027-01-01' }, 'POST /api/v1/price-releases', { environmentId, name: 'January prices', effectiveDate: '2027-01-01' }],
    ['edit_price_release', { releaseId, effectiveDate: '2027-02-01' }, `PUT ${release}`, { environmentId, name: 'January prices', effectiveDate: '2027-02-01', version: 'v7' }],
    ['end_in_release', { releaseId, kind: 'PriceAdjustment', id: adjustmentId }, `POST ${release}/end`, { environmentId, kind: 'Discount', targetId: adjustmentId }],
    [
      'change_many_prices_in_release',
      { releaseId, priceListIds: [priceListId, priceListId], changeBy: 'Percentage', value: 3.5 },
      `POST ${release}/mass-update`,
      { environmentId, priceListIds: [priceListId], adjustmentType: 'Percentage', adjustmentValue: 3.5, currencyCode: null, validTo: null },
    ],
    ['remove_change_from_release', { releaseId, changeId: priceListId }, `DELETE ${release}/items/${priceListId}`, undefined],
    ['refresh_price_release', { releaseId }, `POST ${release}/refresh`, { environmentId }],
    ['withdraw_price_release', { releaseId }, `POST ${release}/withdraw`, { environmentId, version: 'v7' }],
  ];

  for (const [name, input, request, expected] of calls) {
    const result = await callTool(client, name, input);
    assert.equal(result.isError, false, `${name}: ${result.text}`);
    assert.deepEqual(api.sent(request)[0]?.body, expected, name);
    assert.ok(api.sent(request)[0]?.headers['x-idempotency-key'], name);
  }

  assert.equal(api.sent(`DELETE ${release}/items/${priceListId}`)[0]?.query.get('environmentId'), environmentId);
});

test('a Price File is read only from the project folder, and only as UTF-8 CSV', async () => {
  const project = join(api.folder, 'project');
  mkdirSync(join(project, 'prices'), { recursive: true });
  writeFileSync(join(api.folder, 'outside.csv'), 'secret');
  writeFileSync(join(project, 'notes.txt'), 'secret');
  writeFileSync(join(project, 'latin1.csv'), Buffer.from([0x4d, 0xfc, 0x6c]));
  writeFileSync(join(project, 'prices', 'january.csv'), '\uFEFFProduct,currency,amount\r\nABC,EUR,105\r\n');
  api
    .on(`POST ${release}/import/preview`, { body: { newCount: 0, changedCount: 1, rows: [{ rowNumber: 2 }], newDriverValues: [], problems: [], problemCount: 0, pricingVersion: 1 } })
    .on(`POST ${release}/import`, { body: { newCount: 0, changedCount: 1, createdDriverItemCount: 0 } });
  const client = await api.connect({ CLAUDE_PROJECT_DIR: project });

  for (const path of ['../outside.csv', join(api.folder, 'outside.csv'), 'notes.txt', 'latin1.csv', 'missing.csv', '.']) {
    for (const tool of ['preview_price_file_in_release', 'import_price_file_into_release']) {
      const result = await callTool(client, tool, { releaseId, path });
      assert.equal(result.error.code, 'invalid_input', path);
      assert.ok(!result.text.includes('secret'));
    }
  }

  assert.equal(api.requests.length, 0);
  assert.equal((await callTool(client, 'preview_price_file_in_release', { releaseId, path: 'prices/january.csv' })).isError, false);
  assert.equal((await callTool(client, 'import_price_file_into_release', { releaseId, path: 'prices/january.csv' })).isError, false);
  assert.deepEqual(api.sent(`POST ${release}/import`)[0]?.body, { environmentId, csv: 'Product,currency,amount\r\nABC,EUR,105\r\n', createDriverItems: false });
});

test('a switched-off feature is told apart from a missing Price Release', async () => {
  const missing = `GET /api/v1/price-releases/${priceListId}`;
  api.on(missing, { status: 404 }).on('GET /api/v1/price-releases/availability', { body: { enabled: true } }, { body: { enabled: false } });
  assert.equal((await api.call('get_price_release', { releaseId: priceListId })).error.code, 'not_found');
  assert.equal((await api.call('get_price_release', { releaseId: priceListId })).error.code, 'feature_off');
});

test('a change that may have gone through says so, and is repeated with the same key', async () => {
  api.on('POST /api/v1/price-releases', { status: 503, headers: { 'Retry-After': '0' } });
  const { error } = await api.call('create_price_release', { name: 'January prices', effectiveDate: '2027-01-01' });
  assert.equal(error.outcomeUnknown, true);
  assert.equal(error.retryable, false);
  const keys = api.sent('POST /api/v1/price-releases').map(({ headers }) => headers['x-idempotency-key']);
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys).size, 1);
});
