import * as z from 'zod';
import { getActionName } from '../actions.ts';
import { getCategory, listCategories, listPriceListDrivers } from '../drivers.ts';
import { GrulaError, invalidInput } from '../errors.ts';
import { type Environment, pageSize, type PageOf, type Schemas, type Session } from '../session.ts';
import { day, defineTool, endOfDay, environmentId, groupDrivers, notBlank, page, startOfDay, uuid, withoutEmpty } from '../tool.ts';

const defaultDays = 7;

type Price = Schemas['PriceReadModel'];
type PriceList = Schemas['PricingPolicyReadModel'];

interface NoPriceCombination {
  priceDriversJson: string;
  nullPriceCount: number;
  lastSeen: string;
}

function describePage({ hasNextPage = false, total = 0 }: PageOf<unknown>, current: number): object {
  return { page: current, total: Number(total), hasMore: hasNextPage };
}

function describePrice(price: Price | null, explain: boolean): object {
  const amount = price?.amount?.amount ?? null;

  return {
    amount,
    ...(price?.customerDeal && { customerDeal: price.customerDeal }),
    ...(price?.minGuardrailHit && { raisedTo: 'minimum' }),
    ...(price?.maxGuardrailHit && { loweredTo: 'maximum' }),
    ...((price?.minGuardrailHit || price?.maxGuardrailHit) && { guardrailSource: price.guardrailSource }),
    pricingVersion: price?.pricingVersion ?? null,
    ...(explain && {
      steps: (price?.priceComponents ?? []).map((component) =>
        component.pricingPolicyId
          ? { priceListId: component.pricingPolicyId, price: component.amount?.amount }
          : withoutEmpty({
              priceAdjustmentId: component.priceAdjustmentPolicyId,
              categoryId: component.priceAdjustmentPolicyCategoryId,
              action: getActionName(component.priceAdjustmentPolicyActionId ?? '', component.priceAdjustmentPolicyActionName ?? ''),
              value: component.priceAdjustmentPolicyValue,
              ifPriceFrom: component.priceAdjustmentPolicyMinAmount,
              ifPriceTo: component.priceAdjustmentPolicyMaxAmount,
              changedPriceBy: component.appliedAmount,
              priceAfter: component.subtotalAmount,
            }),
      ),
    }),
  };
}

function describePriceList({ id, pricingPolicyDriverItems = [], prices = [] }: PriceList): object {
  return {
    id,
    drivers: groupDrivers(
      pricingPolicyDriverItems.map(({ pricingPolicyDriverName = '', driverItemValue = '' }) => ({ name: pricingPolicyDriverName, value: driverItemValue })),
    ),
    prices: prices.map(({ id: _id, currencyThreeLetterCode, ...price }) => withoutEmpty({ currency: currencyThreeLetterCode, ...price })),
  };
}

async function getPriceList(session: Session, environment: Environment, id: string): Promise<PriceList> {
  const priceList = await session.client.getJson<PriceList>(`/api/v1/pricing-policies/${id}`, [], environment.organization.id);

  if (priceList.environmentId !== environment.id) {
    throw new GrulaError('not_found', `This Price List is not in ${environment.name}.`);
  }

  return priceList;
}

export const priceTools = [
  defineTool({
    name: 'find_driver_values',
    title: 'Find drivers and their values',
    description:
      'Find the driver names and values that price lookups understand, such as Product or Client. Without a driver, it lists the drivers and what uses them. With a driver, it lists its values, optionally only those that contain a text. Names and values must match exactly in a lookup, so check them here first.',
    effect: 'read',
    input: z.strictObject({
      environmentId,
      driver: z.string().trim().min(1).optional().describe('A driver name, for example Product.'),
      search: z.string().trim().min(1).optional().describe('A part of the value. Needs a driver.'),
      page,
    }),
    run: async ({ environmentId: chosenId, driver, search, page: current }, session) => {
      if (search && !driver) {
        throw invalidInput('search needs a driver.');
      }

      const environment = await session.resolveEnvironment(chosenId, false);
      const [priceListDrivers, categories] = await Promise.all([listPriceListDrivers(session, environment), listCategories(session, environment)]);
      const uses = [
        ...priceListDrivers.map(({ name, driverId }) => ({ name, driverId, usedBy: 'Price Lists' })),
        ...categories.flatMap((category) => category.drivers.map(({ name, driverId }) => ({ name, driverId, usedBy: `Price Adjustments: ${category.name}` }))),
      ];
      const names = [...new Set(uses.map(({ name }) => name))];

      if (!driver) {
        return { environment, drivers: names.map((name) => ({ name, usedBy: uses.filter((use) => use.name === name).map(({ usedBy }) => usedBy) })) };
      }

      const driverIds = [...new Set(uses.filter(({ name }) => name.toLowerCase() === driver.toLowerCase()).map(({ driverId }) => driverId))];

      if (driverIds.length === 0) {
        throw invalidInput(`No Price List or Price Adjustment uses a driver called "${driver}".`, { drivers: names });
      }

      const pages = await Promise.all(
        driverIds.map((id) =>
          session.getPage<Schemas['DriverItemReadModel']>(
            `/api/v1/drivers/${id}/driver-items`,
            search ? [['searchTerm', search]] : [],
            current,
            environment.organization.id,
          ),
        ),
      );

      return {
        environment,
        driver: names.find((name) => name.toLowerCase() === driver.toLowerCase()),
        values: pages
          .flatMap(({ items }) => items ?? [])
          .map(({ value, name, description }) => withoutEmpty({ value, name: name === value ? null : name, description: description || null })),
        page: current,
        total: pages.reduce((sum, { total }) => sum + Number(total ?? 0), 0),
        hasMore: pages.some(({ hasNextPage }) => hasNextPage),
      };
    },
  }),
  defineTool({
    name: 'look_up_prices',
    title: 'Look up prices',
    description:
      'Look up 1 to 100 prices, exactly as an integration would get them. An amount of null means that no price was found, never a price of zero. A misspelt driver value causes no error: the price is missing, or lacks a discount. Lookups are recorded in the Organization\'s analytics as real traffic and can raise its alerts, so check values with find_driver_values first and don\'t look up prices in bulk without a reason.',
    effect: 'read',
    input: z.strictObject({
      environmentId,
      lookups: z
        .array(
          z.strictObject({
            drivers: z
              .record(notBlank, notBlank)
              .refine((drivers) => Object.keys(drivers).length > 0, 'needs at least one driver')
              .describe('For example {"Product": "ABC", "Client": "ACME GmbH"}.'),
            currency: z.string().length(3).toUpperCase().describe('For example EUR.'),
            date: day.optional().describe('The Pricing Date. The current moment if left out.'),
            quantity: z.number().positive().optional().describe('Only matters for Customer Deals with Quantity Breaks.'),
          }),
        )
        .min(1)
        .max(100),
      explain: z.boolean().default(false).describe('Also show the Price List and the Price Adjustments behind each price, step by step.'),
    }),
    run: async ({ environmentId: chosenId, lookups, explain }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const prices = await session.client.sendJson<(Price | null)[]>({
        method: 'POST',
        path: '/api/v1/prices',
        isRead: true,
        organizationId: environment.organization.id,
        body: {
          environmentId: environment.id,
          priceRequests: lookups.map(({ drivers, currency, date, quantity }) => ({
            priceDrivers: Object.entries(drivers).map(([name, value]) => ({ name, value })),
            currencyThreeLetterCode: currency,
            pricingDate: date ? startOfDay(date) : null,
            ...(quantity !== undefined && { quantity }),
          })),
        },
      });

      return { environment, prices: lookups.map((lookup, index) => ({ ...lookup, ...describePrice(prices[index] ?? null, explain) })) };
    },
  }),
  defineTool({
    name: 'find_price_lists',
    title: 'Find Price Lists',
    description:
      'Find Price Lists: the prices for one combination of driver values. Searches for the start of a driver value, a currency code, an amount such as "100", or both such as "100 EUR". Shows live and scheduled prices with their periods.',
    effect: 'read',
    input: z.strictObject({
      environmentId,
      priceListId: uuid.optional().describe('Get only this Price List.'),
      search: z.string().trim().min(1).optional(),
      page,
    }),
    run: async ({ environmentId: chosenId, priceListId, search, page: current }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);

      if (priceListId) {
        return { environment, priceLists: [describePriceList(await getPriceList(session, environment, priceListId))] };
      }

      const result = await session.getPage<PriceList>(
        '/api/v1/pricing-policies',
        [['environmentId', environment.id], ...(search ? [['searchQuery', search] as [string, string]] : [])],
        current,
        environment.organization.id,
      );
      return { environment, priceLists: (result.items ?? []).map(describePriceList), ...describePage(result, current) };
    },
  }),
  defineTool({
    name: 'find_price_adjustments',
    title: 'Find Price Adjustments',
    description:
      'Find Price Adjustments: the discounts and fees on top of Price Lists. Without a categoryId, it lists the categories in the order they are applied, with the drivers each one can use. With one, it lists the Price Adjustments in that category. They show the display name of each driver value; find_driver_values gives the exact value for lookups.',
    effect: 'read',
    input: z.strictObject({ environmentId, categoryId: uuid.optional(), page }),
    run: async ({ environmentId: chosenId, categoryId, page: current }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);

      if (!categoryId) {
        const categories = await listCategories(session, environment);
        return { environment, categories: categories.map((category) => ({ ...category, drivers: category.drivers.map(({ name }) => name) })) };
      }

      const category = await getCategory(session, environment, categoryId);
      const result = await session.getPage<Schemas['PriceAdjustmentPolicyReadModel']>(
        '/api/v1/price-adjustment-policies',
        [['priceAdjustmentPolicyCategoryId', category.id]],
        current,
        environment.organization.id,
      );

      return {
        environment,
        category: { id: category.id, name: category.name },
        priceAdjustments: (result.items ?? []).map(({ id, order, driverItems = [], prices = [] }) => ({
          id,
          order,
          drivers: groupDrivers(
            driverItems.map(({ adjustmentPolicyCategoryDriverId, driverItemName = '' }) => ({
              name: category.drivers.find((driver) => driver.id === adjustmentPolicyCategoryDriverId)?.name ?? 'Unknown driver',
              value: driverItemName,
            })),
          ),
          actions: prices.map((price) =>
            withoutEmpty({
              action: getActionName(price.priceAdjustmentPolicyActionId ?? '', price.priceAdjustmentPolicyActionName ?? ''),
              amount: price.amount,
              minAmount: price.minAmount,
              maxAmount: price.maxAmount,
              validFrom: price.validFrom,
              validTo: price.validTo,
            }),
          ),
        })),
        ...describePage(result, current),
      };
    },
  }),
  defineTool({
    name: 'list_lookups_without_price',
    title: 'List lookups without a price',
    description:
      'List the driver values for which lookups found no price, most frequent first. Use it to find out why an integration gets no prices: typical causes are misspelt values, a missing Price List, or no price in that currency or on that day. Covers at most 90 days.',
    effect: 'read',
    input: z.strictObject({
      environmentId,
      from: day.optional().describe(`The first day. ${defaultDays} days ago if left out.`),
      to: day.optional().describe('The last day. Today if left out.'),
      page,
    }),
    run: async ({ environmentId: chosenId, from, to, page: current }, session) => {
      const environment = await session.resolveEnvironment(chosenId, false);
      const today = new Date().toISOString().slice(0, 10);
      const firstDay = from ?? new Date(Date.now() - defaultDays * 86_400_000).toISOString().slice(0, 10);
      const lastDay = to ?? today;

      if (firstDay > lastDay) {
        throw invalidInput('from must not be after to.');
      }

      const result = await session.client.getJson<PageOf<NoPriceCombination>>(
        '/api/v1/analytics/price-lookups/null-price-drivers',
        [
          ['environmentId', environment.id],
          ['fromDate', startOfDay(firstDay)],
          ['toDate', endOfDay(lastDay)],
          ['pageIndex', String(current - 1)],
          ['itemsPerPage', String(pageSize)],
        ],
        environment.organization.id,
      );

      return {
        environment,
        from: firstDay,
        to: lastDay,
        lookups: (result.items ?? []).map(({ priceDriversJson, nullPriceCount, lastSeen }) => ({
          drivers: Object.fromEntries((JSON.parse(priceDriversJson) as { Name: string; Value: string }[]).map(({ Name, Value }) => [Name, Value])),
          count: nullPriceCount,
          lastSeen,
        })),
        page: current,
        total: Number(result.total ?? 0),
        hasMore: current * pageSize < Number(result.total ?? 0),
      };
    },
  }),
];
