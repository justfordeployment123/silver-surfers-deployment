import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import { env, readEnv } from '../src/config/env.ts';
import QuickScan from '../src/models/quick-scan.model.ts';
import { bulkQuickScans } from '../src/features/admin/admin.controller.ts';
import { createBulkScanPacer, resetBulkScanPacer } from '../src/features/admin/bulk-scan-pacer.ts';
import { setAuditQueues } from '../src/features/audits/audits.runtime.ts';
import { buildBullJobOptions } from '../src/infrastructure/queues/bullmq-queue.ts';

// 2026-12-15: 500 admin scans sent at once made sites block the scanner for
// too many requests. Large bulk batches now start a few at a time.

const NOW = 1_796_000_000_000;

test('the pace defaults to ten scans a minute and can be turned off', () => {
  assert.equal(readEnv({} as any).adminBulkQuickScansPerMinute, 10);
  assert.equal(readEnv({ ADMIN_BULK_QUICK_SCANS_PER_MINUTE: '0' } as any).adminBulkQuickScansPerMinute, 0);
});

test('scans are spaced evenly, and a later batch waits its turn', () => {
  const pacer = createBulkScanPacer();
  assert.deepEqual([0, 1, 2].map(() => pacer.reserve(NOW, 10)), [0, 6000, 12000]);
  assert.equal(pacer.reserve(NOW + 1000, 10), 17000);
  // Once the queue has drained, a new scan starts at once.
  assert.equal(pacer.reserve(NOW + 60_000, 10), 0);
});

test('a pace of zero means no waiting', () => {
  const pacer = createBulkScanPacer();
  assert.deepEqual([0, 1, 2].map(() => pacer.reserve(NOW, 0)), [0, 0, 0]);
});

test('the queue holds a delayed job back, and only a delayed one', () => {
  const options = { maxAttempts: 3, retryDelay: 5000 };
  assert.equal(buildBullJobOptions('t1', { delayMs: 6000, priority: 2 }, options).delay, 6000);
  assert.equal('delay' in buildBullJobOptions('t2', { priority: 2 }, options), false);
  assert.equal('delay' in buildBullJobOptions('t3', { delayMs: 0 }, options), false);
  assert.deepEqual(buildBullJobOptions('t4', { priority: 2 }, options), {
    jobId: 't4',
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: false,
    removeOnFail: false,
    priority: 2,
  });
});

async function submit(t: any, urls: string[], perMinute: number) {
  const saved = { skip: env.skipUrlPrecheck, pace: env.adminBulkQuickScansPerMinute };
  env.skipUrlPrecheck = true;
  env.adminBulkQuickScansPerMinute = perMinute;
  t.after(() => {
    env.skipUrlPrecheck = saved.skip;
    env.adminBulkQuickScansPerMinute = saved.pace;
    mock.restoreAll();
  });
  resetBulkScanPacer();
  const added: any[] = [];
  const queue = { addJob: async (job: any) => { added.push(job); return job; } } as any;
  setAuditQueues(queue, queue);
  mock.method(QuickScan, 'create', async (data: any) => ({ _id: `id-${data.url}` }));
  const response = { statusCode: 200, body: null as any, status(code: number) { this.statusCode = code; return this; }, json(body: any) { this.body = body; return this; } };
  await bulkQuickScans({ body: { urls, email: 'Admin@Example.com' } } as any, response as any);
  return { added, response };
}

test('a bulk submission starts its scans a few at a time and says how long', async (t) => {
  const urls = Array.from({ length: 25 }, (_, i) => `https://site${i}.example`);
  const { added, response } = await submit(t, urls, 10);
  assert.equal(added.length, 25);
  assert.equal(added[0].delayMs, 0);
  assert.equal(added[1].delayMs > 5000 && added[1].delayMs <= 6000, true);
  assert.equal(added[24].delayMs > 140_000, true);
  assert.equal(added[0].email, 'admin@example.com');
  assert.equal(added[0].priority, 2);
  assert.match(response.body.message, /^Queued 25 of 25 quick scans\. They start 10 a minute, the last in about 3 minutes\.$/);
});

test('a small batch and an unpaced server keep the old message', async (t) => {
  const { added, response } = await submit(t, ['https://one.example'], 10);
  assert.equal(added[0].delayMs, 0);
  assert.equal(response.body.message, 'Queued 1 of 1 quick scans.');
});

test('with pacing off every scan is queued at once', async (t) => {
  const { added, response } = await submit(t, ['https://a.example', 'https://b.example'], 0);
  assert.deepEqual(added.map((job) => job.delayMs), [0, 0]);
  assert.equal(response.body.message, 'Queued 2 of 2 quick scans.');
});
