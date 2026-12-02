export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { startPaperWorker } = await import('./lib/paper-worker.mjs');
    startPaperWorker();
  }
}
