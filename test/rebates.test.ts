import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { environmentId, FakeApi, page } from './fake-api.ts';

const rebateAgreementId = '66666666-6666-4666-8666-666666666666';
const overviewPath = 'GET /api/v1/rebates/overview';
const agreementsPath = 'GET /api/v1/rebates/agreements';
const tier = { from: 50_000, value: 2 };
const nextTier = { from: 100_000, value: 3 };
const result = {
  turnover: 60_000,
  units: null,
  lineCount: 12,
  amount: 1200,
  reachedTier: tier,
  nextTier,
  missingToNextTier: 40_000,
  unclearSpecialPrices: 0,
  notCounted: [],
};
const shownResult = { countedTurnover: 60_000, rebate: 1200, invoiceLines: 12, reachedTier: tier, nextTier, missingToNextTier: 40_000 };
const period = { from: '2027-01-01', to: '2027-12-31', status: 'Running', result, settlement: null, resultNow: null };
const shownPeriod = { from: '2027-01-01', to: '2027-12-31', status: 'Running', result: shownResult };
const terms = {
  name: 'Annual rebate',
  customerName: 'ACME',
  customerNumbers: ['C1'],
  currencyThreeLetterCode: 'EUR',
  periodLength: 'Year',
  startDate: '2026-01-01',
  endDate: null,
  kind: 'Percentage',
  calculation: 'Whole',
  tiers: [tier, nextTier],
  conditions: [],
  leaveOutSpecialPrices: false,
  note: null,
};
const { currencyThreeLetterCode: _currency, endDate: _endDate, note: _note, ...otherTerms } = terms;
const shownTerms = { ...otherTerms, currency: 'EUR' };

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

test('lists Rebate Agreements with the overview', async () => {
  const summary = { id: rebateAgreementId, name: 'Annual rebate', customerName: 'ACME', customerNumbers: ['C1'], currencyThreeLetterCode: 'EUR', kind: 'Percentage', periodLength: 'Year', state: 'Running', periodsToSettle: 1 };
  const amounts = { runningAmount: 1200, readyAmount: 0, approvedAmount: 0 };
  api
    .on(overviewPath, { body: { agreementCount: 2, periodsToSettle: 1, totals: [{ currencyThreeLetterCode: 'EUR', ...amounts }] } })
    .on(agreementsPath, page([{ ...summary, period }, { ...summary, period: null }]));
  const listed = (await api.call('list_rebate_agreements', { search: 'ACME', state: 'Running', readyToSettle: false })).read<Record<string, unknown>>();

  const { currencyThreeLetterCode, ...shownSummary } = { ...summary, currency: 'EUR' };
  assert.deepEqual(listed.rebateAgreements, [{ ...shownSummary, period: shownPeriod }, shownSummary]);
  assert.deepEqual(listed.overview, { agreementCount: 2, periodsToSettle: 1, totals: [{ currency: currencyThreeLetterCode, ...amounts }] });
  assert.deepEqual([listed.page, listed.total, listed.hasMore], [1, 2, false]);
  const query = Object.fromEntries(api.sent(agreementsPath)[0]?.query ?? []);
  assert.deepEqual(query, { environmentId, search: 'ACME', state: 'Running', readyToSettle: 'false', pageIndex: '1', itemsPerPage: '50' });
});

test('shows a Rebate Agreement with its periods, and leaves the approval to a person', async () => {
  const unknown = { reason: 'UnknownDriverValue', driver: 'Brand', currencyThreeLetterCode: 'EUR', amount: 500, lineCount: 1 };
  const settlement = {
    id: 's1',
    periodFrom: '2026-01-01',
    periodTo: '2026-12-31',
    status: 'Approved',
    terms,
    result,
    amount: 1300,
    adjustmentReason: 'Rounded up',
    approvedBy: 'anna@example.com',
    approvedAt: '2027-01-15T08:00:00Z',
    isApprovedByAuthor: false,
    creditNote: null,
    creditedBy: null,
    creditedAt: null,
    withdrawnBy: null,
    withdrawnAt: null,
    withdrawalReason: null,
  };
  const settled = { from: '2026-01-01', to: '2026-12-31', status: 'Approved', result: null, settlement, resultNow: { ...result, notCounted: [unknown], unclearSpecialPrices: 3 } };
  const entry = { at: '2026-01-01T08:00:00Z', by: 'anna@example.com', kind: 'Created', periodFrom: null, terms, amount: null, note: null };
  const agreement = { id: rebateAgreementId, terms, state: 'Running', withdrawnSettlements: [], overlapping: [], firstInvoiceDate: null, entries: [entry], version: 'AAA=' };
  api.on(`${agreementsPath}/${rebateAgreementId}`, { body: { ...agreement, periods: [period, settled] } }, { body: { ...agreement, periods: [{ ...period, status: 'ReadyToSettle' }] } });

  const { environment, ...shown } = (await api.call('get_rebate_agreement', { rebateAgreementId })).read<Record<string, unknown>>();
  assert.deepEqual(shown, {
    id: rebateAgreementId,
    state: 'Running',
    terms: shownTerms,
    periods: [
      shownPeriod,
      {
        from: '2026-01-01',
        to: '2026-12-31',
        status: 'Approved',
        settlement: {
          id: 's1',
          periodFrom: '2026-01-01',
          periodTo: '2026-12-31',
          status: 'Approved',
          adjustmentReason: 'Rounded up',
          approvedBy: 'anna@example.com',
          approvedAt: '2027-01-15T08:00:00Z',
          isApprovedByAuthor: false,
          approvedAmount: 1300,
          terms: shownTerms,
          result: shownResult,
        },
        resultFromInvoicesNow: {
          ...shownResult,
          linesWithUnclearSpecialPrice: 3,
          notCounted: [{ reason: 'UnknownDriverValue', driver: 'Brand', amount: 500, lineCount: 1, currency: 'EUR' }],
        },
      },
    ],
    withdrawnSettlements: [],
    overlappingAgreements: [],
    history: [{ at: '2026-01-01T08:00:00Z', by: 'anna@example.com', kind: 'Created', terms: shownTerms }],
  });

  const ready = (await api.call('get_rebate_agreement', { rebateAgreementId })).read<Record<string, unknown>>();
  assert.match(String(ready.nextStep), /approves a period in Grula/);
});

test('says when Rebates are switched off', async () => {
  api.on('GET /api/v1/rebates/availability', { body: { enabled: false } });
  const { error } = await api.call('get_rebate_agreement', { rebateAgreementId });
  assert.equal(error.code, 'feature_off');
  assert.match(error.message, /^Rebates are switched off/);
});
