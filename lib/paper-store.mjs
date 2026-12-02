import { mkdir, readFile, open, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const directory = join(process.cwd(), '.paper-trades');
const journal = join(directory, 'mt5.json');
const lock = join(directory, 'mt5.lock');

export async function readPaper() {
  let data;
  try {
    data = JSON.parse(await readFile(journal, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, trades: [], calendar: null };
    throw error;
  }
  if (data.version !== 1 || !Array.isArray(data.trades)) throw new Error('Unsupported paper journal format');
  return data;
}

export async function updatePaper(update) {
  await mkdir(directory, { recursive: true });
  let handle;
  try {
    handle = await open(lock, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = await stat(lock).catch(() => null);
    if (previous && Date.now() - previous.mtimeMs > 120_000) await unlink(lock).catch(() => {});
    return false;
  }
  const temp = join(directory, randomUUID() + '.tmp');
  try {
    const data = await readPaper();
    if (!update(data)) return true;
    await writeFile(temp, JSON.stringify(data), { flag: 'wx' });
    await rename(temp, journal);
    return true;
  } finally {
    await unlink(temp).catch(() => {});
    await handle.close();
    await unlink(lock).catch(() => {});
  }
}
