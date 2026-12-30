import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { environmentId, FakeApi, page } from './fake-api.ts';

const caseId = '55555555-5555-4555-8555-555555555555';
const overviewPath = 'GET /api/v1/sales-checks/overview';
const casesPath = 'GET /api/v1/sales-checks/cases';
const summary = {
  id: caseId,
  customer: 'C1',
  product: 'P1',
  currencyThreeLetterCode: 'EUR',
  step: 'ErpOrder',
  status: 'Undecided',
  cause: 'OutdatedPrice',
  ownerEmail: null,
  lineCount: 1,
  belowAmount: 200,
  aboveAmount: 0,
  correctedAmount: 0,
  openedAt: '2027-01-15T08:00:00Z',
  lastChangedAt: '2027-01-15T08:00:00Z',
};
const shownSummary = {
  id: caseId,
  customer: 'C1',
  product: 'P1',
  status: 'Undecided',
  cause: 'OutdatedPrice',
  lineCount: 1,
  correctedAmount: 0,
  openedAt: '2027-01-15T08:00:00Z',
  lastChangedAt: '2027-01-15T08:00:00Z',
  currency: 'EUR',
  firstWrongStep: 'ErpOrder',
  chargedTooLittle: 200,
  chargedTooMuch: 0,
};

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

test('lists cases with the overview', async () => {
  const steps = [{ step: 'Invoice', lastContactAt: null, isSilent: false, lineCount: 2, pendingCount: 0, coverage: [{ currencyThreeLetterCode: 'EUR', salesValue: 100, checkedSalesValue: 90, checkedSharePercent: 90 }] }];
  const unchecked = [{ reason: 'UnknownDriverValue', missingDriver: 'Region', lineCount: 1 }, { reason: 'NoPrice', missingDriver: null, lineCount: 1 }];
  api
    .on(overviewPath, { body: { totals: [{ currencyThreeLetterCode: 'EUR', undecidedCount: 1 }], coverageFrom: '2026-12-16', steps, unchecked } })
    .on(casesPath, page([summary], true));
  const result = (await api.call('list_discrepancy_cases', { status: 'Undecided', firstWrongStep: 'ErpOrder', search: 'C1', page: 2 })).read<Record<string, unknown>>();

  assert.deepEqual(result.cases, [shownSummary]);
  assert.deepEqual([result.page, result.total, result.hasMore], [2, 1, true]);
  assert.deepEqual(result.overview, {
    totals: [{ currency: 'EUR', undecidedCount: 1 }],
    checkedSince: '2026-12-16',
    steps: [{ step: 'Invoice', lastContactAt: null, isSilent: false, lineCount: 2, pendingCount: 0, coverage: [{ currency: 'EUR', salesValue: 100, checkedSalesValue: 90, checkedSharePercent: 90 }] }],
    unchecked: [{ reason: 'UnknownDriverValue', missingDriver: 'Region', lineCount: 1 }, { reason: 'NoPrice', lineCount: 1 }],
  });
  const query = Object.fromEntries(api.sent(casesPath)[0]?.query ?? []);
  assert.deepEqual(query, { environmentId, status: 'Undecided', step: 'ErpOrder', search: 'C1', pageIndex: '2', itemsPerPage: '50' });
});

test('shows a case with its calculation, and leaves the decision to a person', async () => {
  const stepPrice = { step: 'ErpOrder', document: 'O1', line: '1', netPrice: 90, isAsAgreed: false };
  const line = {
    salesLineId: 'l1',
    step: 'ErpOrder',
    document: 'O1',
    chargedPrice: 90,
    approvedPrice: 95,
    drivers: [{ name: 'Product', value: 'P1' }],
    calculation: { listPrice: 100, customerDealId: null, steps: [{ priceAdjustmentId: 'a1', action: 'Decrease by Percent', value: 5, change: -5, subtotal: 95 }] },
    stepPrices: [{ ...stepPrice, earlierPrices: [] }],
  };
  const body = { case: summary, approvalReference: null, note: null, decidedAt: null, decidedBy: null, isCheckRequested: false, earlierDecisions: [], version: 'AAA=' };
  const entries = [{ at: '2027-01-15T08:00:00Z', by: null, kind: 'Opened', subject: null, note: null }];
  api.on(`${casesPath}/${caseId}`, { body: { ...body, lines: [line], entries } }, { body: { ...body, case: { ...summary, status: 'WrongPrice' }, lines: Array(101).fill(line), entries } });

  const { nextStep, lines, history, ...rest } = (await api.call('get_discrepancy_case', { caseId })).read<Record<string, unknown>>();
  assert.match(String(nextStep), /decides the case in Grula/);
  assert.deepEqual(lines, [
    {
      step: 'ErpOrder',
      document: 'O1',
      chargedPrice: 90,
      approvedPrice: 95,
      drivers: { Product: ['P1'] },
      calculation: { listPrice: 100, steps: line.calculation.steps },
      stepPrices: [stepPrice],
    },
  ]);
  assert.deepEqual(history, [{ at: '2027-01-15T08:00:00Z', kind: 'Opened' }]);
  const { environment, ...shown } = rest;
  assert.deepEqual(shown, { ...shownSummary, isCheckRequested: false, earlierDecisions: [] });

  const decided = (await api.call('get_discrepancy_case', { caseId })).read<{ lines: unknown[]; linesNotShown: number }>();
  assert.deepEqual([decided.lines.length, decided.linesNotShown, 'nextStep' in decided], [100, 1, false]);
});

test('says when sales checks are switched off', async () => {
  api.on('GET /api/v1/sales-checks/availability', { body: { enabled: false } });
  const { error } = await api.call('get_discrepancy_case', { caseId });
  assert.equal(error.code, 'feature_off');
  assert.match(error.message, /^Sales checks are switched off/);
});
