import { readFileSync, writeFileSync } from 'node:fs';

const liveUrl = 'https://api.grula.net/openapi/v1.json';
const committedFile = new URL('../openapi/v1.json', import.meta.url);

interface OpenApiDocument {
  servers?: unknown;
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

function normalize(text: string): OpenApiDocument {
  const document = JSON.parse(text.replace(/^\uFEFF/, '')) as OpenApiDocument;
  delete document.servers;
  return document;
}

function describeDifferences(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();

  return names.flatMap((name) => {
    if (!(name in before)) return [`added    ${name}`];
    if (!(name in after)) return [`removed  ${name}`];
    return JSON.stringify(before[name]) === JSON.stringify(after[name]) ? [] : [`changed  ${name}`];
  });
}

function listOperations(document: OpenApiDocument): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => [`${method.toUpperCase()} ${path}`, operation]),
    ),
  );
}

const response = await fetch(liveUrl, { signal: AbortSignal.timeout(30_000) });

if (!response.ok) {
  throw new Error(`${liveUrl} answered ${response.status}`);
}

const live = normalize(await response.text());

if (process.argv[2] === 'update') {
  writeFileSync(committedFile, `${JSON.stringify(live, null, 2)}\n`);
  console.log('Updated openapi/v1.json');
} else {
  const committed = normalize(readFileSync(committedFile, 'utf8'));
  const differences = [
    ...describeDifferences(listOperations(committed), listOperations(live)),
    ...describeDifferences(committed.components.schemas, live.components.schemas),
  ];

  if (differences.length > 0) {
    console.error(`The live API differs from openapi/v1.json:\n${differences.join('\n')}\n\nRun "npm run spec:update", then check the tools and guides that use these.`);
    process.exitCode = 1;
  } else {
    console.log('openapi/v1.json matches the live API');
  }
}
