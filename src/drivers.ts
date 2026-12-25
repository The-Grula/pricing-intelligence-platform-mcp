import { GrulaError, invalidInput } from './errors.ts';
import type { Environment, Schemas, Session } from './session.ts';

export interface UsableDriver {
  id: string;
  driverId: string;
  name: string;
}

export interface Category {
  id: string;
  name: string;
  calculationBase: string;
  isPassThrough: boolean;
  drivers: UsableDriver[];
}

interface DriverItem {
  id: string;
  name: string;
  value: string;
  description: string | null;
}

export async function listPriceListDrivers(session: Session, environment: Environment): Promise<UsableDriver[]> {
  const drivers = await session.listAll<Schemas['PricingPolicyDriverReadModel']>(
    '/api/v1/pricing-policy-drivers',
    [['environmentId', environment.id]],
    environment.organization.id,
  );
  return drivers.map(({ id, driverId, name }) => ({ id, driverId, name }));
}

export async function listCategories(session: Session, environment: Environment): Promise<Category[]> {
  const organizationId = environment.organization.id;
  const categories = await session.listAll<Schemas['PriceAdjustmentPolicyCategoryReadModel']>(
    '/api/v1/price-adjustment-policy-categories',
    [['environmentId', environment.id]],
    organizationId,
  );

  return Promise.all(
    categories
      .toSorted((a, b) => Number(a.order) - Number(b.order))
      .map(async ({ id, name, calculationBase, isPassThrough }) => {
        const drivers = await session.listAll<Schemas['PriceAdjustmentPolicyCategoryDriverReadModel']>(
          `/api/v1/price-adjustment-policy-categories/${id}/drivers`,
          [],
          organizationId,
        );
        return { id, name, calculationBase, isPassThrough, drivers: drivers.map((driver) => ({ id: driver.id, driverId: driver.driverId, name: driver.name })) };
      }),
  );
}

export async function getCategory(session: Session, environment: Environment, categoryId: string): Promise<Category> {
  const categories = await listCategories(session, environment);
  const category = categories.find(({ id }) => id === categoryId.toLowerCase());

  if (!category) {
    throw new GrulaError('not_found', `${environment.name} has no Price Adjustment category with the ID ${categoryId}.`, {
      choices: categories.map(({ id, name }) => ({ id, name })),
    });
  }

  return category;
}

export function findDriver<T extends UsableDriver>(drivers: T[], name: string, usedBy: string): T {
  const driver = drivers.find((candidate) => candidate.name.toLowerCase() === name.trim().toLowerCase());

  if (!driver) {
    throw invalidInput(`${usedBy} can't use a driver called "${name}".`, { drivers: [...new Set(drivers.map((candidate) => candidate.name))] });
  }

  return driver;
}

async function findDriverItemId(session: Session, environment: Environment, driver: UsableDriver, value: string): Promise<string> {
  const items = await session.listAll<DriverItem>(
    `/api/v1/drivers/${driver.driverId}/driver-items`,
    [['searchTerm', value.trim()]],
    environment.organization.id,
  );
  const sameText = items.filter((item) => item.value.trim().toLowerCase() === value.trim().toLowerCase());
  const matches = sameText.some((item) => item.value === value) ? sameText.filter((item) => item.value === value) : sameText;

  if (matches.length === 1) return matches[0]!.id;

  throw invalidInput(matches.length > 1 ? `${driver.name} has the value "${value}" more than once.` : `${driver.name} has no value "${value}".`, {
    similar: items.slice(0, 10).map((item) => item.value),
    hint:
      matches.length > 1
        ? 'Ask the person to remove the duplicate in Grula.'
        : 'Check the spelling with find_driver_values. New values can only come from a Price File, with createDriverValues.',
  });
}

export async function resolveDriverItems(
  session: Session,
  environment: Environment,
  usableDrivers: UsableDriver[],
  drivers: Record<string, string[]>,
  usedBy: string,
): Promise<{ id: string; driverItemId: string }[]> {
  const chosen = Object.entries(drivers).flatMap(([name, values]) => {
    const driver = findDriver(usableDrivers, name, usedBy);
    return values.map((value) => ({ driver, value }));
  });

  return Promise.all(
    chosen.map(async ({ driver, value }) => ({ id: driver.id, driverItemId: await findDriverItemId(session, environment, driver, value) })),
  );
}
