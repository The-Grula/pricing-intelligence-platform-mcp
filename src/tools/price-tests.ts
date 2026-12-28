import * as z from 'zod';
import { explainNotFound } from '../features.ts';
import { pageSize, type Schemas } from '../session.ts';
import { defineTool, environmentId, groupDrivers, page, uuid, withoutEmpty } from '../tool.ts';

type LiveResult = Schemas['PriceTestsReadModel'];
type ReleaseResult = Schemas['PriceReleaseTestsReadModel'];
type Lookup = Pick<LiveResult['items'][number], 'priceDrivers' | 'currencyThreeLetterCode' | 'quantity'>;

const statusOrder = ['Failed', 'NotStarted', 'Passed'];

function describeLookup({ priceDrivers, currencyThreeLetterCode, quantity }: Lookup): object {
  return { drivers: groupDrivers(priceDrivers), currency: currencyThreeLetterCode, quantity };
}

function getPage<T>(items: T[], current: number): { shown: T[]; page: number; hasMore: boolean } {
  const start = (current - 1) * pageSize;
  return { shown: items.slice(start, start + pageSize), page: current, hasMore: start + pageSize < items.length };
}

function describeLiveResult({ items, ...counts }: LiveResult, current: number): object {
  const failedFirst = items.toSorted((a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status));
  const { shown, ...position } = getPage(failedFirst, current);

  return {
    ...counts,
    priceTests: shown.map(({ id, status, reason, expectedNetPrice, currentNetPrice, expectedPrices, ...lookup }) => ({
      id,
      ...describeLookup(lookup),
      status,
      reason,
      expectedNetPrice,
      currentNetPrice,
      expectedPrices: expectedPrices.map((price) => withoutEmpty(price)),
    })),
    ...position,
  };
}

function describeReleaseResult({ differences, ...counts }: ReleaseResult, current: number): object {
  const { shown, ...position } = getPage(differences, current);

  return {
    ...counts,
    differences: shown.map(({ priceTestId, from, to, status, reason, expectedNetPrice, currentNetPrice, proposedNetPrice, acceptedReason, acceptedBy, ...lookup }) => ({
      priceTestId,
      ...describeLookup(lookup),
      firstDay: from,
      lastDay: to,
      status,
      ...(reason && { reason }),
      expectedNetPrice,
      currentNetPrice,
      proposedNetPrice,
      ...withoutEmpty({ acceptedReason, acceptedBy }),
    })),
    ...position,
    ...(Number(counts.openCount) > 0 && {
      nextStep:
        'Show the person the differences with the status Open. Either correct the Price Release, or a Manager or Administrator accepts them in Grula. Until then it can be submitted, but not approved or published.',
    }),
  };
}

export const priceTestTools = [
  defineTool({
    name: 'run_price_tests',
    title: 'Run the Price Tests',
    description:
      'Compare the prices that the Organization has agreed on with what lookups return. Without a releaseId, it runs all Price Tests against the live prices of this moment and lists the failed ones first. With one, it runs them against the prices that the Price Release would bring, and lists every price that differs; for a published one, it shows the result at publishing. Use it before you submit a Price Release. A price of null means that the lookup finds no price. Nothing is stored.',
    effect: 'read',
    input: z.strictObject({ environmentId, releaseId: uuid.optional().describe('The ID of a Price Release.'), page }),
    run: async ({ environmentId: chosenId, releaseId, page: current }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const read = <T>(path: string): Promise<T> =>
        explainNotFound(session, environment, 'priceTests', session.client.getJson<T>(path, [['environmentId', environment.id]], environment.organization.id));

      return {
        environment,
        ...(releaseId
          ? describeReleaseResult(await read<ReleaseResult>(`/api/v1/price-releases/${releaseId}/price-tests`), current)
          : describeLiveResult(await read<LiveResult>('/api/v1/price-tests'), current)),
      };
    },
  }),
];
