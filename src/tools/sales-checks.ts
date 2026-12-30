import * as z from 'zod';
import { explainNotFound } from '../features.ts';
import { type Environment, pageSize, type PageOf, type Schemas, type Session } from '../session.ts';
import { defineTool, environmentId, groupDrivers, notBlank, page, uuid, withoutEmpty } from '../tool.ts';

type Overview = Schemas['SalesCheckOverviewReadModel'];
type Summary = Schemas['DiscrepancyCaseSummaryReadModel'];
type Case = Schemas['DiscrepancyCaseReadModel'];
type Line = Case['lines'][number];

const statuses = ['Undecided', 'WrongPrice', 'Corrected', 'NotPursued', 'AgreedPrice', 'WrongRule'] as const satisfies Schemas['CaseStatus'][];
const steps = ['ShopOrder', 'ErpOrder', 'Invoice'] as const satisfies Schemas['SalesStep'][];
const maxLines = 100;

function read<T>(session: Session, environment: Environment, path: string, query: [string, string][] = []): Promise<T> {
  const url = `/api/v1/sales-checks/${path}`;
  return explainNotFound(session, environment, 'salesChecks', session.client.getJson<T>(url, [['environmentId', environment.id], ...query], environment.organization.id));
}

function describeOverview({ totals, coverageFrom, steps: overview, unchecked }: Overview): object {
  return {
    totals: totals.map(({ currencyThreeLetterCode, ...total }) => ({ currency: currencyThreeLetterCode, ...total })),
    checkedSince: coverageFrom,
    steps: overview.map(({ coverage, ...step }) => ({
      ...step,
      coverage: coverage.map(({ currencyThreeLetterCode, ...share }) => ({ currency: currencyThreeLetterCode, ...share })),
    })),
    unchecked: unchecked.map((group) => withoutEmpty(group)),
  };
}

function describeSummary({ currencyThreeLetterCode, step, belowAmount, aboveAmount, ...summary }: Summary): object {
  return withoutEmpty({ ...summary, currency: currencyThreeLetterCode, firstWrongStep: step, chargedTooLittle: belowAmount, chargedTooMuch: aboveAmount });
}

function describeLine({ salesLineId: _id, drivers, calculation, stepPrices, ...line }: Line): object {
  return {
    ...line,
    drivers: groupDrivers(drivers),
    ...(calculation && { calculation: { ...withoutEmpty(calculation), steps: calculation.steps.map((step) => withoutEmpty(step)) } }),
    stepPrices: stepPrices.map(({ earlierPrices, ...price }) => ({ ...price, ...(earlierPrices.length > 0 && { earlierPrices }) })),
  };
}

export const salesCheckTools = [
  defineTool({
    name: 'list_discrepancy_cases',
    title: 'List Discrepancy Cases',
    description:
      'See where customers were charged another price than agreed, in shop orders, ERP orders and invoices. Returns totals per currency, how much of the sales of the last 30 days was checked, why Sales Lines could not be checked, and the Discrepancy Cases with the largest open amount first. A Discrepancy Case is a question to investigate: until a person decides it, nobody knows which price is right.',
    effect: 'read',
    input: z.strictObject({
      environmentId,
      status: z.enum(statuses).optional(),
      firstWrongStep: z.enum(steps).optional().describe('Where the price first went wrong.'),
      search: notBlank.optional().describe('Part of a customer or product number.'),
      page,
    }),
    run: async ({ environmentId: chosenId, status, firstWrongStep, search, page: current }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const filters = Object.entries(withoutEmpty({ status, step: firstWrongStep, search })) as [string, string][];
      const [overview, cases] = await Promise.all([
        read<Overview>(session, environment, 'overview'),
        read<PageOf<Summary>>(session, environment, 'cases', [...filters, ['pageIndex', String(current)], ['itemsPerPage', String(pageSize)]]),
      ]);

      return {
        environment,
        overview: describeOverview(overview),
        cases: (cases.items ?? []).map(describeSummary),
        page: current,
        total: Number(cases.total),
        hasMore: cases.hasNextPage ?? false,
      };
    },
  }),
  defineTool({
    name: 'get_discrepancy_case',
    title: 'Get a Discrepancy Case',
    description:
      'Get one Discrepancy Case: its Sales Lines with charged and Approved Price, how the Approved Price was worked out, the price at each Sales Step, earlier decisions about the same difference, and what was done. Use it to explain where a price went wrong. Only a person can decide a case, in Grula.',
    effect: 'read',
    input: z.strictObject({ environmentId, caseId: uuid }),
    run: async ({ environmentId: chosenId, caseId }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const { case: summary, lines, entries, earlierDecisions, version: _version, ...decision } = await read<Case>(session, environment, `cases/${caseId}`);

      return {
        environment,
        ...describeSummary(summary),
        ...withoutEmpty(decision),
        lines: lines.slice(0, maxLines).map(describeLine),
        ...(lines.length > maxLines && { linesNotShown: lines.length - maxLines }),
        history: entries.map((entry) => withoutEmpty(entry)),
        earlierDecisions: earlierDecisions.map((earlier) => withoutEmpty(earlier)),
        ...(summary.status === 'Undecided' && {
          nextStep: 'Show the person what you found. An Editor, Manager or Administrator decides the case in Grula, under Sales checks.',
        }),
      };
    },
  }),
];
