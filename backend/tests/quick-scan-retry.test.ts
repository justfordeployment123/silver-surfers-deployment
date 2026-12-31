import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import { env, readEnv } from '../src/config/env.ts';
import QuickScan from '../src/models/quick-scan.model.ts';
import { runQuickScanProcess } from '../src/features/audits/quick-scan.processor.ts';
import { QuickScanResultWorker } from '../src/features/scanner/quick-scan-result-worker.ts';
import { isScannerFailureWorthRetrying, retryDelaySeconds } from '../src/features/scanner/quick-scan-retry.ts';
import { captureRecordWrites, captureSqs, finalFields, JOB_QUEUE, RESULT_QUEUE, useScannerSettings } from './helpers/quick-scan-harness.ts';

// 2026-12-15: many quick scans in Jackie's batches failed because a page did
// not load in time or met a bot check. Such a scan is now tried once more,
// after a short wait, on the same scanner.

const ID = '6b1adfcdd08c7a457f03f763';
const FIRST = 'scan-1796000000000-first';
const TIMEOUT = 'Website did not reach a stable, auditable page before the readiness timeout. No score was generated.';

const record = (extra: Record<string, unknown> = {}) => ({
  _id: ID,
  email: 'owner@example.com',
  url: 'https://example.com/',
  firstName: 'Ada',
  lastName: 'Lovelace',
  device: 'mobile',
  wcagStandard: 'wcag22',
  conformanceLevel: 'A',
  status: 'processing',
  scannerTier: 'aws',
  scannerJobId: FIRST,
  primaryScannerJobId: FIRST,
  scannerFallbackCount: 0,
  scannerRetryCount: 0,
  ...extra,
});

const failure = (errorCode: string, scannerJobId = FIRST, error = TIMEOUT, extra: Record<string, unknown> = {}) => ({
  MessageId: 'm1',
  ReceiptHandle: 'r1',
  Body: JSON.stringify({ scannerJobId, success: false, url: 'https://example.com/', device: 'mobile', errorCode, error, scannerTier: 'aws', ...extra }),
});

const command = (type: string) => class { input: any; type = type; constructor(input: any) { this.input = input; } };
async function deliver(message: ReturnType<typeof failure>) {
  const deleted: any[] = [];
  const runtime = { DeleteMessageCommand: command('delete'), ChangeMessageVisibilityCommand: command('release') };
  const client = { send: async (cmd: any) => { deleted.push(cmd.type); return {}; } };
  await (new QuickScanResultWorker() as any).handleMessage(runtime, client, message, undefined, false);
  return deleted;
}

function setup(t: any, found: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  useScannerSettings(t, { scannerQuickRetryMaxAttempts: 1, scannerQuickRetryDelaySeconds: 60, ...overrides });
  assert.equal(env.scannerSqsQuickResultQueueUrl, RESULT_QUEUE);
  return { sent: captureSqs(), writes: captureRecordWrites(found) };
}

test('retry settings default to one retry after a minute and can be turned off', () => {
  assert.equal(readEnv({} as any).scannerQuickRetryMaxAttempts, 1);
  assert.equal(readEnv({} as any).scannerQuickRetryDelaySeconds, 60);
  assert.equal(readEnv({ SCANNER_QUICK_RETRY_MAX_ATTEMPTS: '0' } as any).scannerQuickRetryMaxAttempts, 0);
});

test('only failures that can pass on a second try are retried', () => {
  for (const errorCode of ['RATE_LIMITED', 'SCAN_TIMEOUT', 'REQUEST_TIMEOUT', 'SERVICE_UNAVAILABLE', 'SERVER_ERROR', 'SCANNER_BROWSER_UNAVAILABLE', 'SCANNER_BROWSER_LAUNCH_FAILED']) {
    assert.equal(isScannerFailureWorthRetrying({ errorCode }), true, errorCode);
  }
  assert.equal(isScannerFailureWorthRetrying({ errorCode: 'SCANNER_WORKER_FAILED', error: 'Page.goto: Timeout 30000ms exceeded' }), true);
  // Same-page failures repeat on a second try (1 rescued in 56 on 2026-12-15).
  for (const errorCode of ['PAGE_NOT_READY', 'BOT_CHALLENGE', 'REDIRECT_NOT_SETTLED', 'EMPTY_DOCUMENT', 'ACCESS_DENIED', 'CROSS_DOMAIN_REDIRECT', 'PAGE_NOT_FOUND', 'PAGE_HTTP_ERROR', 'ORIGIN_TLS_ERROR', 'NON_HTML', 'TLS_HANDSHAKE_ERROR', 'SSL_ERROR_UNKNOWN', 'SOMETHING_NEW']) {
    assert.equal(isScannerFailureWorthRetrying({ errorCode }), false, errorCode);
  }
  // A site that refuses the connection or has no DNS will do so again.
  for (const error of ['Page.goto: NS_ERROR_CONNECTION_REFUSED', 'getaddrinfo ENOTFOUND example.invalid', 'NS_ERROR_UNKNOWN_HOST', 'SEC_ERROR_EXPIRED_CERTIFICATE']) {
    assert.equal(isScannerFailureWorthRetrying({ errorCode: 'SCANNER_WORKER_FAILED', error }), false, error);
  }
});

test('a rate limited site is given longer before the retry', () => {
  assert.equal(retryDelaySeconds('PAGE_NOT_READY', 60), 60);
  assert.equal(retryDelaySeconds('RATE_LIMITED', 60), 300);
  assert.equal(retryDelaySeconds('RATE_LIMITED', 600), 600);
  assert.equal(retryDelaySeconds('PAGE_NOT_READY', 5000), 900);
});

test('a timed out scan is queued once more instead of being marked failed', async (t) => {
  const { sent, writes } = setup(t, record());
  const actions = await deliver(failure('SCAN_TIMEOUT'));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].QueueUrl, JOB_QUEUE);
  assert.equal(sent[0].DelaySeconds, 60);
  const body = JSON.parse(sent[0].MessageBody);
  assert.notEqual(body.scannerJobId, FIRST);

  const fields = finalFields(writes);
  assert.equal(fields.status, 'processing');
  assert.equal(fields.scannerJobId, body.scannerJobId);
  assert.equal(fields.scannerQueueStatus, 'queued');
  // Cleared so stale-scan recovery still watches the retry.
  assert.equal(fields.scannerResultAt, null);
  assert.equal(writes.filter((change) => change.$inc?.scannerRetryCount === 1).length, 1);
  assert.deepEqual(actions, ['delete']);
});

test('the retry asks for exactly what the first attempt asked for', async (t) => {
  useScannerSettings(t, { scannerQuickRetryMaxAttempts: 1, scannerQuickRetryDelaySeconds: 60 });
  const sent = captureSqs();
  captureRecordWrites(record());
  await runQuickScanProcess({ email: 'owner@example.com', url: 'https://example.com/', firstName: 'Ada', lastName: 'Lovelace', quickScanId: ID, selectedDevice: 'mobile', wcagStandard: 'wcag22', conformanceLevel: 'A' });
  await deliver(failure('SCAN_TIMEOUT'));

  assert.equal(sent.length, 2);
  const [first, retry] = sent.map((input) => {
    const { scannerJobId: _id, requestedAt: _at, ...body } = JSON.parse(input.MessageBody);
    return body;
  });
  assert.deepEqual(retry, first);
});

test('a retry that fails too is marked failed', async (t) => {
  const { sent, writes } = setup(t, record({ scannerRetryCount: 1, scannerJobId: 'scan-1796000000001-retry' }));
  await deliver(failure('SCAN_TIMEOUT', 'scan-1796000000001-retry'));
  assert.equal(sent.length, 0);
  assert.equal(finalFields(writes).status, 'failed');
  assert.equal(finalFields(writes).scannerErrorCode, 'SCAN_TIMEOUT');
});

test('failures that would repeat are marked failed straight away', async (t) => {
  for (const [errorCode, error] of [['ACCESS_DENIED', 'Page returned HTTP 403 during navigation. URL skipped.'], ['PAGE_NOT_READY', TIMEOUT], ['BOT_CHALLENGE', TIMEOUT]]) {
    const { sent, writes } = setup(t, record());
    await deliver(failure(errorCode, FIRST, error));
    assert.equal(sent.length, 0, errorCode);
    assert.equal(finalFields(writes).status, 'failed', errorCode);
    mock.restoreAll();
  }
});

test('setting the retry count to zero restores the old behaviour', async (t) => {
  const { sent, writes } = setup(t, record(), { scannerQuickRetryMaxAttempts: 0 });
  await deliver(failure('SCAN_TIMEOUT'));
  assert.equal(sent.length, 0);
  assert.equal(finalFields(writes).status, 'failed');
});

test('a late second copy of the first failure does not cancel the retry', async (t) => {
  const { sent, writes } = setup(t, record({ scannerRetryCount: 1, scannerJobId: 'scan-1796000000001-retry' }));
  const actions = await deliver(failure('SCAN_TIMEOUT', FIRST));
  assert.equal(sent.length, 0);
  assert.equal(writes.length, 0);
  assert.deepEqual(actions, ['delete']);
});

test('a scan already marked failed is not brought back', async (t) => {
  const { sent } = setup(t, record({ status: 'failed' }));
  await deliver(failure('SCAN_TIMEOUT'));
  assert.equal(sent.length, 0);
});

test('a backup scanner result is not retried', async (t) => {
  const { sent, writes } = setup(t, record({ scannerTier: 'vps', scannerFallbackCount: 1 }));
  await deliver(failure('SCAN_TIMEOUT', FIRST, TIMEOUT, { scannerTier: 'vps' }));
  assert.equal(sent.length, 0);
  assert.equal(finalFields(writes).status, 'failed');
});

test('if the retry cannot be queued the scan is marked failed', async (t) => {
  useScannerSettings(t, { scannerQuickRetryMaxAttempts: 1, scannerSqsQuickJobQueueUrl: undefined, scannerSqsJobQueueUrl: undefined });
  const sent = captureSqs();
  const writes = captureRecordWrites(record());
  await deliver(failure('SCAN_TIMEOUT'));
  assert.equal(sent.length, 0);
  assert.equal(finalFields(writes).status, 'failed');
});

test('a fresh scan starts with no retries used', async (t) => {
  useScannerSettings(t);
  captureSqs();
  const writes = captureRecordWrites();
  await runQuickScanProcess({ email: 'owner@example.com', url: 'https://example.com/', quickScanId: ID });
  assert.equal(writes.find((change) => change.$set?.primaryScannerJobId)?.$set.scannerRetryCount, 0);
  assert.ok((QuickScan as any).schema.path('scannerRetryCount'));
  mock.restoreAll();
});

test('proxy authentication failures never enqueue another quick scan', async (t) => {
  const { sent, writes } = setup(t, record());
  await deliver(failure('SCANNER_WORKER_FAILED', FIRST, 'Page.goto: HTTP 407 Proxy Authentication Required'));
  assert.equal(sent.length, 0);
  assert.equal(finalFields(writes).status, 'failed');
});
