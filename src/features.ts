import { GrulaError } from './errors.ts';
import type { Environment, Session } from './session.ts';

export const features = {
  priceReleases: { name: 'Price Releases', path: '/api/v1/price-releases/availability' },
  priceTests: { name: 'Price Tests', path: '/api/v1/price-tests/availability' },
  priceFiles: { name: 'Price Files', path: '/api/v1/price-files/availability' },
  salesChecks: { name: 'Sales checks', path: '/api/v1/sales-checks/availability' },
  rebates: { name: 'Rebates', path: '/api/v1/rebates/availability' },
  customerDeals: { name: 'Customer Deals', path: '/api/v1/customer-deals/availability' },
};

export type Feature = keyof typeof features;

export const featureNames = Object.keys(features) as Feature[];

export async function isEnabled(session: Session, feature: Feature, organizationId: string, environmentId: string): Promise<boolean> {
  const { enabled } = await session.client.getJson<{ enabled: boolean }>(features[feature].path, [['environmentId', environmentId]], organizationId);
  return enabled;
}

export async function explainNotFound<T>(session: Session, environment: Environment, feature: Feature, request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    const isMissing = error instanceof GrulaError && error.code === 'not_found';

    if (isMissing && !(await isEnabled(session, feature, environment.organization.id, environment.id).catch(() => true))) {
      throw new GrulaError('feature_off', `${features[feature].name} are switched off for ${environment.organization.name}.`);
    }

    throw error;
  }
}
