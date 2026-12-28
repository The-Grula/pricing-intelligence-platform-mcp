import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { environmentId, FakeApi, releaseId } from './fake-api.ts';

const live = 'GET /api/v1/price-tests';
const released = `GET /api/v1/price-releases/${releaseId}/price-tests`;
const lookup = { priceDrivers: [{ name: 'Product', value: 'ABC' }], currencyThreeLetterCode: 'EUR', quantity: 1, reason: 'Contract' };
const shownLookup = { drivers: { Product: ['ABC'] }, currency: 'EUR', quantity: 1 };

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

test('without a release, failed Price Tests come first', async () => {
  const expectedPrices = [{ validFrom: '2026-01-01', netPrice: 95, priceReleaseId: null, comment: null }];
  const item = { ...lookup, expectedPrices, expectedNetPrice: 95, version: 'v1' };
  api.on(live, {
    body: {
      pricingDate: '2026-12-28',
      passedCount: 1,
      failedCount: 1,
      notStartedCount: 0,
      items: [{ ...item, id: 't1', status: 'Passed', currentNetPrice: 95 }, { ...item, id: 't2', status: 'Failed', currentNetPrice: null }],
    },
  });
  const result = (await api.call('run_price_tests')).read<{ failedCount: number; priceTests: { id: string }[] }>();
  assert.equal(result.failedCount, 1);
  assert.deepEqual(result.priceTests.map(({ id }) => id), ['t2', 't1']);
  assert.deepEqual(result.priceTests[0], {
    id: 't2',
    ...shownLookup,
    status: 'Failed',
    reason: 'Contract',
    expectedNetPrice: 95,
    currentNetPrice: null,
    expectedPrices: [{ validFrom: '2026-01-01', netPrice: 95 }],
  });
  assert.equal(api.sent(live)[0]?.query.get('environmentId'), environmentId);
});

test('with a release, open differences are shown and left to a person', async () => {
  const counts = { wasTested: true, testCount: 1, passedCount: 0, openCount: 1, acceptedCount: 0, alreadyFailingCount: 0 };
  const prices = { expectedNetPrice: 95, currentNetPrice: 95, proposedNetPrice: 99 };
  const difference = { ...lookup, priceTestId: 't1', from: '2027-01-01', to: null, ...prices, status: 'Open', acceptedReason: null, acceptedBy: null };
  api.on(released, { body: { ...counts, differences: [difference] } }, { body: { ...counts, openCount: 0, differences: [] } });

  const { nextStep, differences } = (await api.call('run_price_tests', { releaseId })).read<{ nextStep: string; differences: unknown }>();
  assert.deepEqual(differences, [{ priceTestId: 't1', ...shownLookup, firstDay: '2027-01-01', lastDay: null, status: 'Open', reason: 'Contract', ...prices }]);
  assert.match(nextStep, /Manager or Administrator accepts them in Grula/);
  assert.ok(!('nextStep' in (await api.call('run_price_tests', { releaseId })).read<object>()));
});

test('switched-off Price Tests are told apart from a missing Price Release', async () => {
  api.on('GET /api/v1/price-tests/availability', { body: { enabled: true } }, { body: { enabled: false } });
  assert.equal((await api.call('run_price_tests', { releaseId })).error.code, 'not_found');
  const { error } = await api.call('run_price_tests', { releaseId });
  assert.equal(error.code, 'feature_off');
  assert.match(error.message, /^Price Tests are switched off/);
});
