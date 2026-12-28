import * as z from 'zod';
import { actionIds, type ActionName, actionNames, getActionName } from '../actions.ts';
import { getApiUrl, productionApiUrl } from '../config.ts';
import { getCategory, listPriceListDrivers, resolveDriverItems } from '../drivers.ts';
import { invalidInput } from '../errors.ts';
import { readPriceFile } from '../price-file.ts';
import { describeRelease, ReleaseApi } from '../releases.ts';
import { pageSize, type PageOf, type Schemas } from '../session.ts';
import { day, defineTool, driverValues, environmentId as optionalEnvironmentId, endOfDay, page, uuid, withoutEmpty } from '../tool.ts';

const portalUrl = 'https://portal.grula.net';
const statuses = ['Draft', 'InReview', 'Approved', 'Published', 'Undone'] as const;

const environmentId = optionalEnvironmentId.describe('The Environment. Leave it out only if one is configured.');
const releaseId = uuid.describe('The ID of the Price Release.');
const back = 'If the Price Release was in review or approved, it becomes a draft again. Live prices do not change.';
const nextStep = 'Call get_price_release and check the changes before you submit it. If Price Tests are switched on, also call run_price_tests with the releaseId.';

const currency = z.string().length(3).toUpperCase();
const limit = z.number().min(0).nullable().optional();
const lastDay = day.nullable().optional().describe('The last day on which it applies (UTC). null means that it has no end.');

const priceTerms = z.strictObject({
  currency,
  amount: z.number().min(0).optional().describe('Required for a currency that the Price List has no price in yet.'),
  lastDay,
  minPriceAmount: limit,
  maxPriceAmount: limit,
  minPercentOfBase: limit,
  maxPercentOfBase: limit,
  unitCost: limit,
});

const actionTerms = z.strictObject({
  action: z.enum(actionNames),
  amount: z.number().nullable().optional().describe('The percentage, the amount, or the fixed price. Rounding actions take none.'),
  minAmount: z.number().nullable().optional().describe('Only for the actions that end in IfPriceBetween, which need both limits.'),
  maxAmount: z.number().nullable().optional(),
  lastDay,
});

const driversForNew = driverValues.optional().describe('Only for a new one, for example {"Product": ["ABC"]}. Several values of one driver mean any of them.');

function toEnd(date: string | null | undefined): string | null | undefined {
  return typeof date === 'string' ? endOfDay(date) : date;
}

function mergeTerms<T extends object>(current: T, changes: { [K in keyof T]?: T[K] | undefined }): T {
  return { ...current, ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) };
}

function requireUnique(names: string[], what: string): void {
  if (new Set(names).size !== names.length) {
    throw invalidInput(`Each ${what} can be named only once.`);
  }
}

function requireKnown(names: string[], known: string[], what: string): void {
  const unknown = names.filter((name) => !known.includes(name));

  if (unknown.length > 0) {
    throw invalidInput(`It has no ${what} ${unknown.join(', ')} on the Effective Date.`, { existing: known });
  }
}

type PriceTerms = Schemas['PriceListTermsReadModel']['prices'][number];
type NewPriceTerms = z.output<typeof priceTerms>;

function mergePrices(current: PriceTerms[], changes: NewPriceTerms[], ended: string[]): PriceTerms[] {
  requireUnique([...changes.map((change) => change.currency), ...ended], 'currency');
  requireKnown(ended, current.map((price) => price.currencyThreeLetterCode), 'price in');

  const changed = changes.map(({ currency: code, lastDay: end, ...terms }) => {
    const existing = current.find((price) => price.currencyThreeLetterCode === code);

    if (!existing && terms.amount === undefined) {
      throw invalidInput(`The price in ${code} is new, so it needs an amount.`);
    }

    return mergeTerms<PriceTerms>(existing ?? { currencyThreeLetterCode: code, amount: 0 }, { ...terms, validTo: toEnd(end) });
  });
  const untouched = current.filter(
    ({ currencyThreeLetterCode: code }) => !ended.includes(code) && !changes.some((change) => change.currency === code),
  );

  return [...untouched, ...changed];
}

type ActionTerms = Omit<Schemas['DiscountTermsReadModel']['actions'][number], 'name'>;
type NewActionTerms = z.output<typeof actionTerms>;

function mergeActions(current: ActionTerms[], changes: NewActionTerms[], ended: ActionName[]): ActionTerms[] {
  const touched = [...changes.map(({ action }) => action), ...ended];
  requireUnique(touched, 'action');
  const names = current.map(({ actionId }) => getActionName(actionId, actionId));
  requireKnown(ended, names, 'action');
  const repeated = touched.find((name) => names.filter((existing) => existing === name).length > 1);

  if (repeated) {
    throw invalidInput(`This Price Adjustment has ${repeated} more than once, so it isn't clear which one to change.`, {
      hint: 'Ask the person to change it in Grula.',
    });
  }

  const changed = changes.map(({ action, lastDay: end, ...terms }) =>
    mergeTerms<ActionTerms>(
      current.find(({ actionId }) => actionId === actionIds[action]) ?? { actionId: actionIds[action], amount: null, minAmount: null, maxAmount: null, validTo: null },
      { ...terms, validTo: toEnd(end) },
    ),
  );
  const untouched = current.filter(({ actionId }) => !touched.some((name) => actionIds[name] === actionId));

  return [...untouched, ...changed];
}

function requireOneTarget(id: string | undefined, drivers: unknown, idName: string): void {
  if ((id === undefined) === (drivers === undefined)) {
    throw invalidInput(`Pass either ${idName}, to change an existing one, or drivers, to add a new one.`);
  }
}

export const releaseTools = [
  defineTool({
    name: 'list_price_releases',
    title: 'List Price Releases',
    description: 'List Price Releases, newest first. A Price Release is a set of price changes that is reviewed, published and undone as one.',
    effect: 'read',
    input: z.strictObject({
      environmentId: optionalEnvironmentId,
      statuses: z.array(z.enum(statuses)).default([]).describe('Only those with one of these statuses.'),
      page,
    }),
    run: async ({ environmentId: chosenId, statuses: chosen, page: current }, session) => {
      const api = await ReleaseApi.open(session, chosenId, false);
      const result = await api.read<PageOf<Schemas['PriceReleaseSummaryReadModel']>>('', [
        ...chosen.map((status): [string, string] => ['status', status]),
        ['pageIndex', String(current)],
        ['itemsPerPage', String(pageSize)],
      ]);

      return {
        environment: api.environment,
        priceReleases: (result.items ?? []).map(({ id, name, effectiveDate, status, itemCount, lastModifiedDate }) => ({
          id,
          name,
          effectiveDate,
          status,
          changeCount: itemCount,
          lastModifiedDate,
        })),
        page: current,
        total: Number(result.total ?? 0),
        hasMore: result.hasNextPage ?? false,
      };
    },
  }),
  defineTool({
    name: 'get_price_release',
    title: 'Get a Price Release',
    description:
      'Get a Price Release with its changes, what they do to prices, its problems, its history and its version. Blocking problems must be solved before it can be submitted.',
    effect: 'read',
    input: z.strictObject({ environmentId: optionalEnvironmentId, releaseId, page: page.describe('The page of changes. Starts at 1.') }),
    run: async ({ environmentId: chosenId, releaseId: id, page: current }, session) => {
      const api = await ReleaseApi.open(session, chosenId, false);
      return { environment: api.environment, release: describeRelease(await api.get(id), current) };
    },
  }),
  defineTool({
    name: 'create_price_release',
    title: 'Create a Price Release',
    description:
      'Create an empty draft Price Release. Then add changes to it, check it and submit it. A person approves and publishes it in Grula; no tool here can. Live prices do not change.',
    effect: 'change',
    input: z.strictObject({
      environmentId,
      name: z.string().trim().min(1).max(200).describe('Says what changes and why, for the person who reviews it.'),
      effectiveDate: day.describe('The first day on which the new prices apply. Today or later.'),
    }),
    run: async ({ environmentId: chosenId, name, effectiveDate }, session) => {
      const api = await ReleaseApi.open(session, chosenId, true);
      const id = await api.change<string>('POST', '', { name, effectiveDate });
      return api.summarize(id);
    },
  }),
  defineTool({
    name: 'edit_price_release',
    title: 'Edit a Price Release',
    description: `Change the name or the Effective Date of an unpublished Price Release. What you leave out stays. ${back}`,
    effect: 'change',
    input: z.strictObject({ environmentId, releaseId, name: z.string().trim().min(1).max(200).optional(), effectiveDate: day.optional() }),
    run: async ({ environmentId: chosenId, releaseId: id, name, effectiveDate }, session) => {
      if (name === undefined && effectiveDate === undefined) {
        throw invalidInput('Pass a name or an effectiveDate.');
      }

      const api = await ReleaseApi.open(session, chosenId, true);
      const release = await api.get(id);
      await api.change('PUT', `/${id}`, { name: name ?? release.name, effectiveDate: effectiveDate ?? release.effectiveDate, version: release.version });
      return api.summarize(id);
    },
  }),
  defineTool({
    name: 'save_price_list_in_release',
    title: 'Save a Price List in a release',
    description: `Add a new Price List, or new prices for an existing one, to an unpublished Price Release. For an existing one, currencies and fields you leave out keep their value, and null clears a field. A price ends only if you name its currency in endCurrencies. ${back}`,
    effect: 'change',
    input: z.strictObject({
      environmentId,
      releaseId,
      priceListId: uuid.optional().describe('An existing Price List, from find_price_lists.'),
      drivers: driversForNew,
      prices: z.array(priceTerms).default([]),
      endCurrencies: z.array(currency).default([]),
    }),
    run: async ({ environmentId: chosenId, releaseId: id, priceListId, drivers, prices, endCurrencies }, session) => {
      requireOneTarget(priceListId, drivers, 'priceListId');

      if (prices.length + endCurrencies.length === 0) {
        throw invalidInput('Pass prices or endCurrencies.');
      }

      const api = await ReleaseApi.open(session, chosenId, true);
      const current = priceListId ? await api.read<Schemas['PriceListTermsReadModel']>(`/${id}/price-lists/${priceListId}`) : undefined;
      const driverItems = current
        ? current.driverItems.map(({ driverId, driverItemId }) => ({ pricingPolicyDriverId: driverId, driverItemId }))
        : (await resolveDriverItems(session, api.environment, await listPriceListDrivers(session, api.environment), drivers ?? {}, 'Price Lists')).map(
            ({ id: pricingPolicyDriverId, driverItemId }) => ({ pricingPolicyDriverId, driverItemId }),
          );
      const merged = mergePrices(current?.prices ?? [], prices, endCurrencies);

      if (merged.length === 0) {
        throw invalidInput('That would end every price of the Price List.', { hint: 'Use end_in_release to end the whole Price List.' });
      }

      const savedId = await api.change<string>('PUT', `/${id}/price-lists`, { priceListId: priceListId ?? null, driverItems, prices: merged });
      return { priceListId: savedId, ...(await api.summarize(id)), nextStep };
    },
  }),
  defineTool({
    name: 'save_price_adjustment_in_release',
    title: 'Save a Price Adjustment in a release',
    description: `Add a new Price Adjustment (a discount or fee), or new terms for an existing one, to an unpublished Price Release. For an existing one, actions and fields you leave out keep their value. An action ends only if you name it in endActions. ${back}`,
    effect: 'change',
    input: z.strictObject({
      environmentId,
      releaseId,
      priceAdjustmentId: uuid.optional().describe('An existing Price Adjustment, from find_price_adjustments.'),
      categoryId: uuid.optional().describe('Only for a new one: its category, from find_price_adjustments.'),
      drivers: driverValues
        .optional()
        .describe('Only for a new one, for example {"Client": ["ACME GmbH"]}. An empty object {} applies it to every price in the Environment.'),
      actions: z.array(actionTerms).default([]),
      endActions: z.array(z.enum(actionNames)).default([]),
    }),
    run: async ({ environmentId: chosenId, releaseId: id, priceAdjustmentId, categoryId, drivers, actions, endActions }, session) => {
      requireOneTarget(priceAdjustmentId, drivers, 'priceAdjustmentId');

      if ((priceAdjustmentId === undefined) !== (categoryId !== undefined)) {
        throw invalidInput('A new Price Adjustment needs a categoryId. An existing one keeps its category.');
      }

      if (actions.length + endActions.length === 0) {
        throw invalidInput('Pass actions or endActions.');
      }

      const api = await ReleaseApi.open(session, chosenId, true);
      const current = priceAdjustmentId ? await api.read<Schemas['DiscountTermsReadModel']>(`/${id}/discounts/${priceAdjustmentId}`) : undefined;
      const category = categoryId ? await getCategory(session, api.environment, categoryId) : undefined;
      const driverItems = current
        ? current.driverItems.map(({ driverId, driverItemId }) => ({ categoryDriverId: driverId, driverItemId }))
        : (await resolveDriverItems(session, api.environment, category?.drivers ?? [], drivers ?? {}, category?.name ?? '')).map(
            ({ id: categoryDriverId, driverItemId }) => ({ categoryDriverId, driverItemId }),
          );
      const merged = mergeActions((current?.actions ?? []).map(({ name: _name, ...terms }) => terms), actions, endActions);

      if (merged.length === 0) {
        throw invalidInput('That would end every action of the Price Adjustment.', { hint: 'Use end_in_release to end the whole Price Adjustment.' });
      }

      const savedId = await api.change<string>('PUT', `/${id}/discounts`, {
        discountId: priceAdjustmentId ?? null,
        categoryId: current?.categoryId ?? category?.id,
        driverItems,
        actions: merged,
      });
      return { priceAdjustmentId: savedId, ...(await api.summarize(id)), nextStep };
    },
  }),
  defineTool({
    name: 'end_in_release',
    title: 'End a Price List or Price Adjustment in a release',
    description: `Plan the end of a whole Price List or Price Adjustment on the Effective Date. ${back}`,
    effect: 'change',
    input: z.strictObject({ environmentId, releaseId, kind: z.enum(['PriceList', 'PriceAdjustment']), id: uuid }),
    run: async ({ environmentId: chosenId, releaseId: release, kind, id }, session) => {
      const api = await ReleaseApi.open(session, chosenId, true);
      await api.change('POST', `/${release}/end`, { kind: kind === 'PriceAdjustment' ? 'Discount' : kind, targetId: id });
      return { ...(await api.summarize(release)), nextStep };
    },
  }),
  defineTool({
    name: 'change_many_prices_in_release',
    title: 'Change many prices in a release',
    description: `Change the prices of up to 1000 Price Lists by a percentage or a fixed amount in an unpublished Price Release. ${back}`,
    effect: 'change',
    input: z.strictObject({
      environmentId,
      releaseId,
      priceListIds: z.array(uuid).min(1).max(1000),
      changeBy: z.enum(['Percentage', 'FixedAmount']),
      value: z.number().refine((value) => value !== 0, 'must not be 0').describe('For example 3.5 to raise prices, or -3.5 to lower them.'),
      currency: currency.optional().describe('Required for FixedAmount, and not allowed for Percentage.'),
      lastDay: day.optional().describe('The last day of the new prices (UTC). Without it, they have no end.'),
    }),
    run: async ({ environmentId: chosenId, releaseId: id, priceListIds, changeBy, value, currency: code, lastDay: end }, session) => {
      if ((changeBy === 'FixedAmount') !== (code !== undefined)) {
        throw invalidInput('FixedAmount needs a currency, and Percentage takes none.');
      }

      const api = await ReleaseApi.open(session, chosenId, true);
      const result = await api.change<Schemas['PriceReleaseBulkChangeReadModel']>('POST', `/${id}/mass-update`, {
        priceListIds: [...new Set(priceListIds)],
        adjustmentType: changeBy,
        adjustmentValue: value,
        currencyCode: code ?? null,
        validTo: toEnd(end) ?? null,
      });
      return { ...result, ...(await api.summarize(id)), nextStep };
    },
  }),
  defineTool({
    name: 'preview_price_file_in_release',
    title: 'Preview a Price File in a release',
    description:
      'Show what importing a Price File (CSV) into an unpublished Price Release would change, which driver values are new, and every problem in the file. Nothing is stored. The file has one column per driver, then currency and amount, and optionally minPrice, maxPrice, minPercentOfBase, maxPercentOfBase and unitCost.',
    effect: 'read',
    input: z.strictObject({ environmentId, releaseId, path: z.string().min(1).describe('A .csv file in the project folder.') }),
    run: async ({ environmentId: chosenId, releaseId: id, path }, session) => {
      const csv = await readPriceFile(session.runtime, path);
      const api = await ReleaseApi.open(session, chosenId, true);
      const { rows, problems, pricingVersion: _pricingVersion, ...preview } = await api.preview<Schemas['PriceFilePreviewReadModel']>(`/${id}/import/preview`, { csv });

      return {
        environment: api.environment,
        ...preview,
        problems: problems.slice(0, pageSize).map((problem) => withoutEmpty(problem)),
        rows: rows.slice(0, pageSize).map((row) => withoutEmpty(row)),
        ...(rows.length > pageSize && { rowsNotShown: rows.length - pageSize }),
      };
    },
  }),
  defineTool({
    name: 'import_price_file_into_release',
    title: 'Import a Price File into a release',
    description: `Add the prices in a Price File (CSV) to an unpublished Price Release: all of them or nothing. Preview it first. ${back}`,
    effect: 'change',
    input: z.strictObject({
      environmentId,
      releaseId,
      path: z.string().min(1).describe('A .csv file in the project folder.'),
      createDriverValues: z
        .boolean()
        .default(false)
        .describe('Allow driver values that do not exist yet. They are created when the release is published. Ask the person first, because a typo also looks like a new value.'),
    }),
    run: async ({ environmentId: chosenId, releaseId: id, path, createDriverValues }, session) => {
      const csv = await readPriceFile(session.runtime, path);
      const api = await ReleaseApi.open(session, chosenId, true);
      const result = await api.change<Schemas['PriceFileImportReadModel']>('POST', `/${id}/import`, { csv, createDriverItems: createDriverValues });
      return {
        newCount: result.newCount,
        changedCount: result.changedCount,
        newDriverValueCount: result.createdDriverItemCount,
        ...(await api.summarize(id)),
        nextStep,
      };
    },
  }),
  defineTool({
    name: 'remove_change_from_release',
    title: 'Remove a change from a release',
    description: `Remove one change from an unpublished Price Release. ${back}`,
    effect: 'change',
    isDestructive: true,
    input: z.strictObject({ environmentId, releaseId, changeId: uuid.describe('The changeId from get_price_release.') }),
    run: async ({ environmentId: chosenId, releaseId: id, changeId }, session) => {
      const api = await ReleaseApi.open(session, chosenId, true);
      await api.change('DELETE', `/${id}/items/${changeId}`);
      return api.summarize(id);
    },
  }),
  defineTool({
    name: 'refresh_price_release',
    title: 'Refresh a Price Release',
    description: `Take over live prices that changed since they were added to an unpublished Price Release. It solves the problem OutOfDate. ${back}`,
    effect: 'change',
    input: z.strictObject({ environmentId, releaseId }),
    run: async ({ environmentId: chosenId, releaseId: id }, session) => {
      const api = await ReleaseApi.open(session, chosenId, true);
      await api.change('POST', `/${id}/refresh`);
      return { ...(await api.summarize(id)), nextStep };
    },
  }),
  defineTool({
    name: 'submit_price_release',
    title: 'Submit a Price Release for review',
    description:
      'Hand a draft Price Release over for review. Do this only when the person asked for it, after you showed them the changes. Then give them the link: a Manager or Administrator approves and publishes it in Grula. Live prices do not change.',
    effect: 'change',
    input: z.strictObject({
      environmentId,
      releaseId,
      version: z.string().min(1).describe('The version from the get_price_release that you showed the person. If the release changed since then, nothing is submitted.'),
    }),
    run: async ({ environmentId: chosenId, releaseId: id, version }, session) => {
      const api = await ReleaseApi.open(session, chosenId, true);
      await api.change('POST', `/${id}/submit`, { version });

      return {
        ...(await api.summarize(id)),
        ...(getApiUrl(session.runtime.env) === productionApiUrl && { reviewLink: `${portalUrl}/price-releases/${id}` }),
        nextStep: `A Manager or Administrator reviews it in Grula, with the Environment ${api.environment.name} of ${api.environment.organization.name} selected there.`,
      };
    },
  }),
  defineTool({
    name: 'withdraw_price_release',
    title: 'Withdraw a Price Release from review',
    description: 'Take a Price Release that is in review or approved back, as a draft. It then has to be reviewed again. Live prices do not change.',
    effect: 'change',
    input: z.strictObject({ environmentId, releaseId }),
    run: async ({ environmentId: chosenId, releaseId: id }, session) => {
      const api = await ReleaseApi.open(session, chosenId, true);
      const { version } = await api.get(id);
      await api.change('POST', `/${id}/withdraw`, { version });
      return api.summarize(id);
    },
  }),
];
