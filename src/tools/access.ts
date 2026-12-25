import * as z from 'zod';
import { getApiUrl, getDefaultEnvironmentId, isReadOnly } from '../config.ts';
import type { Schemas, Session } from '../session.ts';
import { defineTool } from '../tool.ts';

const features = {
  priceReleases: '/api/v1/price-releases/availability',
  priceFiles: '/api/v1/price-files/availability',
  customerDeals: '/api/v1/customer-deals/availability',
};

async function readFeatures(session: Session, organizationId: string, environmentId: string): Promise<Record<string, boolean>> {
  const entries = await Promise.all(
    Object.entries(features).map(async ([name, path]) => {
      const { enabled } = await session.client.getJson<{ enabled: boolean }>(path, [['environmentId', environmentId]], organizationId);
      return [name, enabled] as const;
    }),
  );
  return Object.fromEntries(entries);
}

export const accessTools = [
  defineTool({
    name: 'get_access',
    title: 'Show access',
    description:
      'Show who you act as in Grula, and which Organizations and Environments you can reach, with your Role, its permissions and the features that are switched on. Call this first when you work with real data.',
    effect: 'read',
    input: z.strictObject({}),
    run: async (_input, session) => {
      const [user, organizations] = await Promise.all([
        session.client.getJson<Schemas['SignedInUser']>('/api/v1/identity/me'),
        session.loadOrganizations(),
      ]);

      return {
        user: user.name,
        apiUrl: getApiUrl(session.runtime.env),
        readOnly: isReadOnly(session.runtime.env),
        configuredEnvironmentId: getDefaultEnvironmentId(session.runtime.env) ?? null,
        organizations: await Promise.all(
          organizations.map(async ({ id, name, environments }) => {
            const membership = await session.client.getJson<Schemas['MyMembership']>(`/api/v1/organizations/${id}/memberships/mine`, [], id);
            return {
              id,
              name,
              role: membership.role,
              permissions: membership.permissions,
              environments: await Promise.all(
                environments.map(async (environment) => ({ ...environment, features: await readFeatures(session, id, environment.id) })),
              ),
            };
          }),
        ),
      };
    },
  }),
];
