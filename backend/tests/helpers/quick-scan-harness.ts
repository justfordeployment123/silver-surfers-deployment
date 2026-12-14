import { createRequire } from 'node:module';
import { mock } from 'node:test';

import { env } from '../../src/config/env.ts';
import QuickScan from '../../src/models/quick-scan.model.ts';

// Shared setup for quick scan tests: SQS settings, a captured SQS "send" and
// quick scan record writes, so no test touches AWS or a database.

const { SQSClient } = createRequire(import.meta.url)('@aws-sdk/client-sqs');

export const JOB_QUEUE = 'https://sqs.example/quick-jobs';
export const RESULT_QUEUE = 'https://sqs.example/quick-results';

export function useScannerSettings(t: any, overrides: Record<string, unknown> = {}) {
  const settings: Record<string, unknown> = {
    scannerDispatchMode: 'sqs',
    scannerSqsResultWorkerEnabled: true,
    scannerSqsQuickJobQueueUrl: JOB_QUEUE,
    scannerSqsQuickResultQueueUrl: RESULT_QUEUE,
    scannerSqsArtifactBucket: 'bucket',
    scannerSqsArtifactRegion: 'eu-north-1',
    scannerJobIdTag: undefined,
    scannerFallbackToVpsEnabled: false,
    ...overrides,
  };
  const target = env as unknown as Record<string, unknown>;
  const saved = Object.fromEntries(Object.keys(settings).map((key) => [key, target[key]]));
  Object.assign(target, settings);
  t.after(() => {
    Object.assign(target, saved);
    mock.restoreAll();
  });
  mock.method(console, 'log', () => {});
  mock.method(console, 'warn', () => {});
  mock.method(console, 'error', () => {});
}

export function captureSqs() {
  const sent: any[] = [];
  mock.method(SQSClient.prototype, 'send', async (command: any) => {
    sent.push(command.input);
    return {};
  });
  return sent;
}

export function captureRecordWrites(record: Record<string, unknown> | null = null) {
  const writes: any[] = [];
  mock.method(QuickScan, 'findOne', async () => record);
  mock.method(QuickScan, 'countDocuments', async () => 0);
  mock.method(QuickScan, 'updateOne', async (_filter: unknown, change: any) => {
    writes.push(change);
    return {};
  });
  mock.method(QuickScan, 'findByIdAndUpdate', async (_id: unknown, change: any) => {
    writes.push(change);
    return {};
  });
  return writes;
}

// Field values from all writes, later writes winning.
export function finalFields(writes: any[]): Record<string, any> {
  return writes.reduce((fields, change) => Object.assign(fields, change.$set || change), {});
}
