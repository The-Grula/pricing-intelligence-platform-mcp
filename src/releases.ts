import { randomUUID } from 'node:crypto';
import { getActionName } from './actions.ts';
import { GrulaError } from './errors.ts';
import { type Environment, pageSize, type Schemas, type Session } from './session.ts';
import { groupDrivers, withoutEmpty } from './tool.ts';

export type Release = Schemas['PriceReleaseReadModel'];
type ReleaseItem = Release['items'][number];

export class ReleaseApi {
  readonly #session: Session;
  readonly environment: Environment;

  constructor(session: Session, environment: Environment) {
    this.#session = session;
    this.environment = environment;
  }

  static async open(session: Session, environmentId: string | undefined, isChange: boolean): Promise<ReleaseApi> {
    return new ReleaseApi(session, await session.resolveEnvironment(environmentId, isChange));
  }

  async read<T>(path: string, query: [string, string][] = []): Promise<T> {
    return this.#explainNotFound(
      this.#session.client.getJson<T>(`/api/v1/price-releases${path}`, [['environmentId', this.environment.id], ...query], this.environment.organization.id),
    );
  }

  async preview<T>(path: string, body: object): Promise<T> {
    return this.#explainNotFound(
      this.#session.client.sendJson<T>({
        method: 'POST',
        path: `/api/v1/price-releases${path}`,
        isRead: true,
        organizationId: this.environment.organization.id,
        body: { ...body, environmentId: this.environment.id },
      }),
    );
  }

  async change<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body: object = {}): Promise<T> {
    return this.#explainNotFound(
      this.#session.client.sendJson<T>({
        method,
        path: `/api/v1/price-releases${path}`,
        isRead: false,
        organizationId: this.environment.organization.id,
        idempotencyKey: randomUUID(),
        ...(method === 'DELETE' ? { query: [['environmentId', this.environment.id]] } : { body: { ...body, environmentId: this.environment.id } }),
      }),
    );
  }

  get(id: string): Promise<Release> {
    return this.read<Release>(`/${id}`);
  }

  async summarize(id: string): Promise<object> {
    const release = await this.get(id);
    return {
      environment: this.environment,
      release: {
        ...describeHeader(release),
        changeCount: release.items.length,
        problems: collectProblems(release),
      },
    };
  }

  async #explainNotFound<T>(request: Promise<T>): Promise<T> {
    try {
      return await request;
    } catch (error) {
      if (error instanceof GrulaError && error.code === 'not_found' && !(await this.#isEnabled())) {
        throw new GrulaError('feature_off', `Price Releases are switched off for ${this.environment.organization.name}.`);
      }

      throw error;
    }
  }

  async #isEnabled(): Promise<boolean> {
    const { enabled } = await this.#session.client
      .getJson<{ enabled: boolean }>('/api/v1/price-releases/availability', [['environmentId', this.environment.id]], this.environment.organization.id)
      .catch(() => ({ enabled: true }));
    return enabled;
  }
}

function describeHeader({ id, name, effectiveDate, status }: Release): object {
  return { id, name, effectiveDate, status };
}

function collectProblems({ problems, items }: Release): object[] {
  return [
    ...problems.map((problem) => withoutEmpty(problem)),
    ...items.flatMap((item) => item.problems.map((problem) => ({ changeId: item.id, ...withoutEmpty(problem) }))),
  ].slice(0, pageSize);
}

function describeActions(actions: ReleaseItem['newActions']): object[] {
  return actions.map(({ actionId, name, ...terms }) => ({ action: getActionName(actionId, name), ...withoutEmpty(terms) }));
}

function describeItem(item: ReleaseItem): object {
  return {
    changeId: item.id,
    change: item.action,
    kind: item.kind === 'Discount' ? 'PriceAdjustment' : item.kind,
    id: item.targetId,
    ...(item.category && { category: item.category }),
    drivers: groupDrivers(item.drivers.flatMap(({ name, values }) => values.map((value) => ({ name, value })))),
    ...(item.kind === 'Discount'
      ? { currentActions: describeActions(item.currentActions), newActions: describeActions(item.newActions) }
      : {
          prices: item.prices.map(({ currencyThreeLetterCode, currentAmount, newAmount, ...price }) => ({
            currency: currencyThreeLetterCode,
            currentAmount,
            newAmount,
            ...withoutEmpty(price),
          })),
        }),
    ...(item.wasLeftOnUndo && { wasLeftOnUndo: true }),
  };
}

export function describeRelease(release: Release, page: number): object {
  const start = (page - 1) * pageSize;

  return {
    ...describeHeader(release),
    version: release.version,
    ...(release.isApprovedByAuthor && { isApprovedByAuthor: true }),
    problems: collectProblems(release),
    changes: release.items.slice(start, start + pageSize).map(describeItem),
    changeCount: release.items.length,
    page,
    hasMore: start + pageSize < release.items.length,
    history: release.activities.map((activity) => withoutEmpty(activity)),
  };
}
