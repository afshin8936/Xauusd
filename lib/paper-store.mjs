import { mkdir, readFile, open, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const directory = join(process.cwd(), '.paper-trades');
const journal = join(directory, 'mt5.json');
const lock = join(directory, 'mt5.lock');

const version = 2;
const backup = join(directory, 'mt5.before-timeframe-reset.json');
const emptyJournal = calendar => ({ version, trades: [], calendar });
const currentJournal = data => data.version === version ? data : emptyJournal(data.calendar ?? null);

async function readStoredPaper() {
  let data;
  try {
    data = JSON.parse(await readFile(journal, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return emptyJournal(null);
    throw error;
  }
  if (![1, version].includes(data.version) || !Array.isArray(data.trades)) {
    throw new Error('Unsupported paper journal format');
  }
  return data;
}

export async function readPaper() {
  return currentJournal(await readStoredPaper());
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
  const backupTemp = temp + '.backup';
  try {
    const stored = await readStoredPaper();
    const migration = stored.version !== version;
    const data = currentJournal(stored);
    const changed = update(data);
    if (!changed && !migration) return true;
    if (migration) {
      await writeFile(backupTemp, JSON.stringify(stored), { flag: 'wx' });
      await rename(backupTemp, backup);
    }
    await writeFile(temp, JSON.stringify(data), { flag: 'wx' });
    await rename(temp, journal);
    return true;
  } finally {
    await unlink(backupTemp).catch(() => {});
    await unlink(temp).catch(() => {});
    await handle.close();
    await unlink(lock).catch(() => {});
  }
}
