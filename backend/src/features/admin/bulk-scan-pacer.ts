// Spaces out admin bulk quick scans so hundreds are not sent at once, which
// makes sites block the scanner for too many requests. Each scan reserves the
// next free start time, so a second batch queues behind the first. Held in
// memory: after an API restart new batches simply start from now.

export function createBulkScanPacer() {
  let nextFreeAt = 0;

  return {
    // How long (ms) the next scan should wait before it starts.
    reserve(now: number, perMinute: number): number {
      if (perMinute <= 0) return 0;
      const startAt = Math.max(now, nextFreeAt);
      nextFreeAt = startAt + Math.round(60_000 / perMinute);
      return startAt - now;
    },
    reset(): void {
      nextFreeAt = 0;
    },
  };
}

export const bulkScanPacer = createBulkScanPacer();

export function resetBulkScanPacer(): void {
  bulkScanPacer.reset();
}
