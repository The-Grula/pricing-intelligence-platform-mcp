import * as z from 'zod';
import { explainNotFound } from '../features.ts';
import { type Environment, pageSize, type PageOf, type Schemas, type Session } from '../session.ts';
import { defineTool, environmentId, notBlank, page, uuid, withoutEmpty } from '../tool.ts';

type Overview = Schemas['RebateOverviewReadModel'];
type Summary = Schemas['RebateAgreementSummaryReadModel'];
type Agreement = Schemas['RebateAgreementReadModel'];
type Terms = Schemas['RebateTerms'];
type Period = Schemas['RebatePeriodReadModel'];
type Result = Schemas['RebateResult'];
type Settlement = Schemas['RebateSettlementReadModel'];

const states = ['Upcoming', 'Running', 'Ended'] as const satisfies Schemas['RebateAgreementState'][];

function read<T>(session: Session, environment: Environment, path: string, query: [string, string][] = []): Promise<T> {
  const url = `/api/v1/rebates/${path}`;
  return explainNotFound(session, environment, 'rebates', session.client.getJson<T>(url, [['environmentId', environment.id], ...query], environment.organization.id));
}

function describeTerms({ currencyThreeLetterCode, ...terms }: Terms): object {
  return withoutEmpty({ ...terms, currency: currencyThreeLetterCode });
}

function describeResult({ turnover, amount, lineCount, unclearSpecialPrices, notCounted, ...result }: Result): object {
  return {
    countedTurnover: turnover,
    rebate: amount,
    invoiceLines: lineCount,
    ...withoutEmpty(result),
    ...(Number(unclearSpecialPrices) > 0 && { linesWithUnclearSpecialPrice: unclearSpecialPrices }),
    ...(notCounted.length > 0 && {
      notCounted: notCounted.map(({ currencyThreeLetterCode, ...purchases }) => withoutEmpty({ ...purchases, currency: currencyThreeLetterCode })),
    }),
  };
}

function describeSettlement({ terms, result, amount, ...settlement }: Settlement): object {
  return { ...withoutEmpty(settlement), approvedAmount: amount, terms: describeTerms(terms), result: describeResult(result) };
}

function describePeriod({ from, to, status, result, settlement, resultNow }: Period): object {
  return {
    from,
    to,
    status,
    ...(result && { result: describeResult(result) }),
    ...(settlement && { settlement: describeSettlement(settlement) }),
    ...(resultNow && { resultFromInvoicesNow: describeResult(resultNow) }),
  };
}

function describeSummary({ currencyThreeLetterCode, period, ...summary }: Summary): object {
  return { ...summary, currency: currencyThreeLetterCode, ...(period && { period: describePeriod(period) }) };
}

export const rebateTools = [
  defineTool({
    name: 'list_rebate_agreements',
    title: 'List Rebate Agreements',
    description:
      'See what customers get back after a period for what they bought, such as an annual rebate. Returns totals per currency, and the Rebate Agreements, each with one Rebate Period: Counted Turnover, the Rebate earned so far, and what is missing to the next Rebate Tier. The Rebate of a running period is what the invoices so far have earned, not a forecast.',
    effect: 'read',
    input: z.strictObject({
      environmentId,
      search: notBlank.optional().describe('Part of the name, the customer or a customer number.'),
      state: z.enum(states).optional(),
      readyToSettle: z.boolean().optional().describe('true for only those with a period that is over and not approved yet.'),
      page,
    }),
    run: async ({ environmentId: chosenId, search, state, readyToSettle, page: current }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const filters = Object.entries(withoutEmpty({ search, state, readyToSettle })).map(([name, value]): [string, string] => [name, String(value)]);
      const [overview, agreements] = await Promise.all([
        read<Overview>(session, environment, 'overview'),
        read<PageOf<Summary>>(session, environment, 'agreements', [...filters, ['pageIndex', String(current)], ['itemsPerPage', String(pageSize)]]),
      ]);

      return {
        environment,
        overview: {
          ...overview,
          totals: overview.totals.map(({ currencyThreeLetterCode, ...total }) => ({ currency: currencyThreeLetterCode, ...total })),
        },
        rebateAgreements: (agreements.items ?? []).map(describeSummary),
        page: current,
        total: Number(agreements.total),
        hasMore: agreements.hasNextPage ?? false,
      };
    },
  }),
  defineTool({
    name: 'get_rebate_agreement',
    title: 'Get a Rebate Agreement',
    description:
      'Get one Rebate Agreement: its terms, every Rebate Period with its result and Rebate Settlement, purchases that were not counted and why, other agreements that count the same purchases, and what was done. Use it to explain how a Rebate came about. Only a person can change an agreement, or approve or withdraw a settlement, in Grula.',
    effect: 'read',
    input: z.strictObject({ environmentId, rebateAgreementId: uuid }),
    run: async ({ environmentId: chosenId, rebateAgreementId }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const agreement = await read<Agreement>(session, environment, `agreements/${rebateAgreementId}`);
      const { id, terms, state, periods, withdrawnSettlements, overlapping, firstInvoiceDate, entries } = agreement;

      return {
        environment,
        id,
        state,
        terms: describeTerms(terms),
        ...withoutEmpty({ firstInvoiceDate }),
        periods: periods.map(describePeriod),
        withdrawnSettlements: withdrawnSettlements.map(describeSettlement),
        overlappingAgreements: overlapping,
        history: entries.map(({ terms: changedTerms, ...entry }) => ({ ...withoutEmpty(entry), ...(changedTerms && { terms: describeTerms(changedTerms) }) })),
        ...(periods.some(({ status, result }) => status === 'ReadyToSettle' && result) && {
          nextStep: 'Show the person what you found. A Manager or Administrator approves a period in Grula, under Rebates.',
        }),
      };
    },
  }),
];
