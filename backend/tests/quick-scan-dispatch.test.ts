import assert from 'node:assert/strict';
import test from 'node:test';

import { runQuickScanProcess } from '../src/features/audits/quick-scan.processor.ts';
import { captureRecordWrites, captureSqs, finalFields, JOB_QUEUE, useScannerSettings } from './helpers/quick-scan-harness.ts';

// What a quick scan sends to the scanner. Recorded before the retry work so
// that moving this into a shared builder cannot change a first attempt.

const job = {
  email: 'owner@example.com',
  url: 'https://example.com/',
  firstName: 'Ada',
  lastName: 'Lovelace',
  quickScanId: '6b1adfcdd08c7a457f03f763',
  selectedDevice: 'mobile',
  wcagStandard: 'wcag22',
  conformanceLevel: 'A',
};

test('a first attempt sends the scan with its device, standard and report details', async (t) => {
  useScannerSettings(t);
  const sent = captureSqs();
  const writes = captureRecordWrites();

  await runQuickScanProcess(job);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].QueueUrl, JOB_QUEUE);
  assert.equal(sent[0].DelaySeconds, undefined);
  const { scannerJobId, requestedAt, ...body } = JSON.parse(sent[0].MessageBody);
  assert.match(scannerJobId, /^scan-\d+-/);
  assert.deepEqual(body, {
    schemaVersion: 1,
    url: 'https://example.com/',
    device: 'mobile',
    format: 'json',
    isLiteVersion: true,
    includeReport: true,
    queueKind: 'quick',
    scannerTier: 'aws',
    artifact: { bucket: 'bucket', region: 'eu-north-1', prefix: body.artifact.prefix },
    reportGeneration: {
      enabled: true,
      email: 'owner@example.com',
      quickScanId: '6b1adfcdd08c7a457f03f763',
      url: 'https://example.com/',
      fullName: 'Ada Lovelace',
      wcagStandard: 'wcag22',
      conformanceLevel: 'A',
    },
    wcagFilter: { version: '2.2', level: 'A' },
  });
  assert.equal(finalFields(writes).status, 'processing');
});
