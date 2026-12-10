import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import { env, readEnv } from '../src/config/env.ts';
import { createScannerJobId, ownsScannerJobId } from '../src/features/scanner/scanner-client.ts';
import { QuickScanResultWorker } from '../src/features/scanner/quick-scan-result-worker.ts';
import { ScannerResultInboxWorker } from '../src/features/scanner/scanner-result-inbox-worker.ts';
import ScannerResult from '../src/models/scanner-result.model.ts';

// 2026-12-10: staging and production share the same scanner SQS result
// queues, and each result worker deleted (quick) or swallowed (full) any
// result it received, so one environment could lose the other's scans.
// Jobs now carry an environment tag in their scannerJobId, and a worker hands
// back any result that is not its own instead of consuming it.

function fakeSqs() {
  const sent: Array<{ type: string; input: any }> = [];
  const command = (type: string) => class { input: any; type = type; constructor(input: any) { this.input = input; } };
  const runtime = {
    DeleteMessageCommand: command('delete'),
    ChangeMessageVisibilityCommand: command('release'),
    ReceiveMessageCommand: command('receive'),
  };
  const client = { send: async (cmd: any) => { sent.push({ type: cmd.type, input: cmd.input }); return {}; } };
  return { runtime, client, sent };
}

const message = (scannerJobId: string) => ({
  MessageId: 'm1',
  ReceiptHandle: 'r1',
  Body: JSON.stringify({ scannerJobId, success: true, url: 'https://example.com' }),
});

test('the environment tag comes from settings and must be short and plain', () => {
  assert.equal(readEnv({ SCANNER_JOB_ID_TAG: 'stg' } as any).scannerJobIdTag, 'stg');
  assert.equal(readEnv({ SCANNER_JOB_ID_TAG: ' Prod ' } as any).scannerJobIdTag, 'prod');
  assert.equal(readEnv({ SCANNER_JOB_ID_TAG: 'not a tag!' } as any).scannerJobIdTag, undefined);
  assert.equal(readEnv({} as any).scannerJobIdTag, undefined);
  assert.equal(readEnv({} as any).scannerAcceptUntaggedResults, false);
  assert.equal(readEnv({ SCANNER_ACCEPT_UNTAGGED_RESULTS: 'true' } as any).scannerAcceptUntaggedResults, true);
});

test('job ids carry the environment tag when one is set', () => {
  assert.match(createScannerJobId('stg'), /^scan-stg-\d+-[a-z0-9]+$/);
  assert.match(createScannerJobId(undefined), /^scan-\d+-[a-z0-9]+$/);
});

test('a worker owns only its own tagged jobs', () => {
  // No tag set: behaves exactly as before and owns everything.
  assert.equal(ownsScannerJobId('scan-1796-abc', undefined, false), true);
  assert.equal(ownsScannerJobId('scan-stg-1796-abc', undefined, false), true);
  // Staging owns only scan-stg-*.
  assert.equal(ownsScannerJobId('scan-stg-1796-abc', 'stg', false), true);
  assert.equal(ownsScannerJobId('scan-prod-1796-abc', 'stg', false), false);
  assert.equal(ownsScannerJobId('scan-1796-abc', 'stg', false), false);
  // Production can also take untagged jobs still in flight from older code,
  // but never staging's.
  assert.equal(ownsScannerJobId('scan-1796-abc', 'prod', true), true);
  assert.equal(ownsScannerJobId('scan-stg-1796-abc', 'prod', true), false);
});

test('the quick result worker hands back a result that is not its own', async (t) => {
  const savedQueueUrl = env.scannerSqsQuickResultQueueUrl;
  env.scannerSqsQuickResultQueueUrl = 'https://sqs.example/quick-results';
  t.after(() => { env.scannerSqsQuickResultQueueUrl = savedQueueUrl; });
  const { runtime, client, sent } = fakeSqs();
  const worker = new QuickScanResultWorker() as any;
  const handled = await worker.handleMessage(runtime, client, message('scan-prod-1796-abc'), 'stg', false);
  assert.equal(handled, false);
  assert.deepEqual(sent.map((entry) => entry.type), ['release']);
  assert.equal(sent[0].input.VisibilityTimeout, 0);
  assert.equal(sent[0].input.ReceiptHandle, 'r1');
});

test('the full result inbox hands back a result that is not its own', async (t) => {
  t.after(() => mock.restoreAll());
  const stored = mock.method(ScannerResult, 'updateOne', async () => ({}));
  const { runtime, client, sent } = fakeSqs();
  const worker = new ScannerResultInboxWorker('full', 'https://sqs.example/full-results') as any;
  const handled = await worker.handleMessage(runtime, client, message('scan-1796-abc'), 'stg', false);
  assert.equal(handled, false);
  assert.equal(stored.mock.callCount(), 0);
  assert.deepEqual(sent.map((entry) => entry.type), ['release']);
});

test('the full result inbox still stores its own results', async (t) => {
  t.after(() => mock.restoreAll());
  mock.method(console, 'log', () => {});
  const stored = mock.method(ScannerResult, 'updateOne', async () => ({}));
  const { runtime, client, sent } = fakeSqs();
  const worker = new ScannerResultInboxWorker('full', 'https://sqs.example/full-results') as any;
  const handled = await worker.handleMessage(runtime, client, message('scan-stg-1796-abc'), 'stg', false);
  assert.equal(handled, true);
  assert.equal(stored.mock.callCount(), 1);
  assert.deepEqual(sent.map((entry) => entry.type), ['delete']);
});
