import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { callTool } from '../test/fake-api.ts';

interface Environment {
  id: string;
  features: { priceReleases: boolean; priceTests: boolean; salesChecks: boolean; rebates: boolean };
}

interface PriceList {
  id: string;
  prices: { currency: string }[];
}

interface Release {
  version: string;
  status: string;
  changes: { changeId: string; id: string; prices: { currency: string; newAmount: number | null }[] }[];
}

const apiUrl = process.env.GRULA_API_URL ?? '';
const tokenFile = process.env.GRULA_E2E_TOKEN_FILE ?? '';
const main = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'grula-mcp-e2e-'));
const nextYear = `${new Date().getUTCFullYear() + 1}-01-01`;
const client = new Client({ name: 'e2e', version: '1.0.0' });
let token = '';
let environment: Environment;

async function succeed<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  const result = await callTool(client, name, { environmentId: environment.id, ...input });
  assert.equal(result.isError, false, `${name}: ${result.text}`);
  return result.read<T>();
}

before(async () => {
  assert.match(apiUrl, /^http:\/\/localhost:\d+$/, 'These tests change data. GRULA_API_URL must be a local API, like http://localhost:60052');
  assert.ok(tokenFile, 'GRULA_E2E_TOKEN_FILE must name a file with a local Personal Access Token of an Editor or Manager');
  token = readFileSync(tokenFile, 'utf8').trim();

  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [main],
      cwd: folder,
      env: { SystemRoot: process.env.SystemRoot ?? '', GRULA_API_URL: apiUrl, GRULA_TOKEN: token, GRULA_CONFIG_DIR: folder },
    }),
  );
  const access = await callTool(client, 'get_access');
  assert.equal(access.isError, false, access.text);
  const environments = access.read<{ organizations: { environments: Environment[] }[] }>().organizations.flatMap((organization) => organization.environments);
  const chosen = environments.find(({ id }) => id === (process.env.GRULA_ENVIRONMENT_ID ?? environments[0]?.id));
  assert.ok(chosen, 'The token must reach a local Environment');
  environment = chosen;
});

after(async () => {
  await client.close();
  rmSync(folder, { recursive: true, force: true });
});

test('reads', async () => {
  const { drivers } = await succeed<{ drivers: { name: string }[] }>('find_driver_values');
  assert.ok(drivers[0], 'The local Environment needs a driver');
  await succeed('find_driver_values', { driver: drivers[0].name });
  await succeed('find_price_lists');
  await succeed('find_price_adjustments');
  await succeed('list_lookups_without_price', { from: '2026-12-01', to: '2026-12-24' });
  await succeed('look_up_prices', { lookups: [{ drivers: { [drivers[0].name]: 'mcp-e2e-unknown' }, currency: 'EUR' }], explain: true });
});

test('Discrepancy Cases', async (context) => {
  if (!environment.features.salesChecks) {
    context.skip('Sales checks are not available on this API');
    return;
  }

  const { cases } = await succeed<{ cases: { id: string }[] }>('list_discrepancy_cases');

  if (cases[0]) {
    const { lines } = await succeed<{ lines: unknown[] }>('get_discrepancy_case', { caseId: cases[0].id });
    assert.ok(lines.length > 0);
  }
});

test('Rebate Agreements', async (context) => {
  if (!environment.features.rebates) {
    context.skip('Rebates are not available on this API');
    return;
  }

  const { rebateAgreements } = await succeed<{ rebateAgreements: { id: string }[] }>('list_rebate_agreements');

  if (rebateAgreements[0]) {
    const { terms } = await succeed<{ terms: { customerNumbers: string[] } }>('get_rebate_agreement', { rebateAgreementId: rebateAgreements[0].id });
    assert.ok(terms.customerNumbers.length > 0);
  }
});

test('a Price Release from creation to review and back', async (context) => {
  if (!environment.features.priceReleases) {
    context.skip('Price Releases are not available on this API');
    return;
  }

  const { priceLists } = await succeed<{ priceLists: PriceList[] }>('find_price_lists');
  const priceList = priceLists.find(({ prices }) => prices.length > 0);
  assert.ok(priceList?.prices[0], 'The local Environment needs a Price List with a price');
  const { currency } = priceList.prices[0];

  const created = await succeed<{ release: { id: string } }>('create_price_release', { name: `mcp-e2e-${Date.now()}`, effectiveDate: nextYear });
  const releaseId = created.release.id;
  const getRelease = async () => (await succeed<{ release: Release }>('get_price_release', { releaseId })).release;

  try {
    await succeed('save_price_list_in_release', { releaseId, priceListId: priceList.id, prices: [{ currency, amount: 123.45 }] });
    const draft = await getRelease();
    const change = draft.changes.find(({ id }) => id === priceList.id);
    assert.equal(change?.prices.find((price) => price.currency === currency)?.newAmount, 123.45);
    assert.ok(change.prices.every(({ newAmount }) => newAmount !== null), 'No other currency may end');

    writeFileSync(join(folder, 'prices.csv'), 'currency,amount\nEUR,1\n');
    await succeed('preview_price_file_in_release', { releaseId, path: 'prices.csv' });

    if (environment.features.priceTests) {
      const live = await succeed<{ passedCount: number }>('run_price_tests');
      const tested = await succeed<{ wasTested: boolean }>('run_price_tests', { releaseId });
      assert.ok(live.passedCount >= 0 && tested.wasTested);
    }

    await succeed('submit_price_release', { releaseId, version: draft.version });
    assert.equal((await getRelease()).status, 'InReview');
    await succeed('withdraw_price_release', { releaseId });
    await succeed('remove_change_from_release', { releaseId, changeId: change.changeId });
    assert.deepEqual((await getRelease()).changes, []);
  } finally {
    const query = new URLSearchParams({ environmentId: environment.id, version: (await getRelease()).version });
    const response = await fetch(`${apiUrl}/api/v1/price-releases/${releaseId}?${query}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': crypto.randomUUID() },
    });
    assert.ok(response.ok, `Deleting the test release answered ${response.status}`);
  }
});
