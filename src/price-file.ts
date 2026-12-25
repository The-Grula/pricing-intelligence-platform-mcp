import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { invalidInput } from './errors.ts';
import type { Runtime } from './runtime.ts';

const maxBytes = 8_000_000;
const maxCharacters = 2_000_000;

export async function readPriceFile({ workingFolder }: Runtime, path: string): Promise<string> {
  const folder = await realpath(workingFolder);
  const hint = `Price Files are read only from ${folder}. Ask the person to put the file there.`;
  const file = await realpath(resolve(folder, path)).catch(() => {
    throw invalidInput(`There is no file ${path}.`, { hint });
  });
  const pathInFolder = relative(folder, file);

  if (pathInFolder.startsWith('..') || isAbsolute(pathInFolder)) {
    throw invalidInput('The file is outside the allowed folder.', { hint });
  }

  if (extname(file).toLowerCase() !== '.csv') {
    throw invalidInput('A Price File must be a .csv file.');
  }

  const details = await stat(file);

  if (!details.isFile() || details.size > maxBytes) {
    throw invalidInput(details.isFile() ? 'The file is too large.' : 'That is not a file.');
  }

  let text: string;

  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
  } catch {
    throw invalidInput('The file is not UTF-8 text.', { hint: 'In Excel, save it as "CSV UTF-8".' });
  }

  if (text.length > maxCharacters) {
    throw invalidInput('The file is too large.');
  }

  return text;
}
