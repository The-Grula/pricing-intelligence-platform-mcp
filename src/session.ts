import { readFileSync } from 'node:fs';
import { ApiClient } from './client.ts';
import { getApiUrl, getDefaultEnvironmentId, getToken } from './config.ts';
import { GrulaError } from './errors.ts';
import type { components } from './generated/api.ts';
import type { Runtime } from './runtime.ts';

export type Schemas = components['schemas'];

export interface NamedId {
  id: string;
  name: string;
}

export interface Organization extends NamedId {
  environments: NamedId[];
}

export interface Environment extends NamedId {
  organization: NamedId;
}

export interface PageOf<T> {
  items?: T[] | null;
  hasNextPage?: boolean;
  total?: number | string;
}

export const packageVersion = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

export const pageSize = 50;
const maxPageSize = 100;

export class Session {
  readonly runtime: Runtime;
  #organizations: Organization[] | undefined;

  constructor(runtime: Runtime) {
    this.runtime = runtime;
  }

  get client(): ApiClient {
    return new ApiClient(this.runtime, getApiUrl(this.runtime.env), getToken(this.runtime.env), packageVersion);
  }

  async loadOrganizations(): Promise<Organization[]> {
    const organizations = await this.listAll<Schemas['OrganizationReadModel']>('/api/v1/organizations');

    this.#organizations = await Promise.all(
      organizations.map(async ({ id = '', name = '' }) => ({
        id,
        name,
        environments: (await this.listAll<Schemas['EnvironmentReadModel']>(`/api/v1/organizations/${id}/environments`, [], id)).map(
          (environment) => ({ id: environment.id ?? '', name: environment.name ?? '' }),
        ),
      })),
    );
    return this.#organizations;
  }

  async resolveEnvironment(chosenId: string | undefined, isChange: boolean): Promise<Environment> {
    const id = chosenId?.toLowerCase() ?? getDefaultEnvironmentId(this.runtime.env);
    const known = toEnvironments(this.#organizations ?? (await this.loadOrganizations()));
    const isKnown = known.some((environment) => environment.id === id);
    const environments = id && !isKnown ? toEnvironments(await this.loadOrganizations()) : known;
    const found = environments.find((environment) => environment.id === id);

    if (found) return found;

    if (id) {
      throw new GrulaError('environment_not_found', `You can't reach an Environment with the ID ${id}.`, { choices: environments });
    }

    if (!isChange && environments.length === 1) {
      return environments[0]!;
    }

    throw new GrulaError('environment_required', isChange ? 'A change needs an explicitly chosen Environment.' : 'Choose an Environment.', {
      hint: 'Ask the person which one to use, then pass its ID as environmentId.',
      choices: environments,
    });
  }

  async getPage<T>(path: string, query: [string, string][], page: number, organizationId?: string): Promise<PageOf<T>> {
    return this.client.getJson<PageOf<T>>(path, [...query, ['pageIndex', String(page)], ['itemsPerPage', String(pageSize)]], organizationId);
  }

  async listAll<T>(path: string, query: [string, string][] = [], organizationId?: string): Promise<T[]> {
    const found: T[] = [];

    for (let page = 1; ; page++) {
      const result = await this.client.getJson<PageOf<T>>(
        path,
        [...query, ['pageIndex', String(page)], ['itemsPerPage', String(maxPageSize)]],
        organizationId,
      );
      found.push(...(result.items ?? []));
      if (!result.hasNextPage) return found;
    }
  }
}

function toEnvironments(organizations: Organization[]): Environment[] {
  return organizations.flatMap(({ id, name, environments }) =>
    environments.map((environment) => ({ ...environment, organization: { id, name } })),
  );
}
