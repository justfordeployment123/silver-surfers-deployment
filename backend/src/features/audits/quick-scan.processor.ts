import { dispatchLimits } from '../scanner/scan-cooldown.ts';
import fs from 'node:fs/promises';
import path from 'node:path';

import { env } from '../../config/env.ts';
import { logger } from '../../config/logger.ts';
import type { QueueJobInput, QueueReportStorage, QueueResult } from '../../infrastructure/queues/job-queue.ts';
import {
  createScannerJobId,
  dispatchScannerAuditJob,
  requestScannerAudit,
  type ScannerServiceAuditRequest,
  type ScannerServiceAuditSuccess,
} from '../scanner/scanner-client.ts';
import { buildAuditScorecard } from './audit-scorecard.ts';
import { buildWcagMatrix, resolveWcagMatrixFilterOptions } from './wcag-matrix.ts';
import { WCAG_REMEDIATION_FALLBACKS } from './wcag-remediation-fallbacks.ts';
import { generateLiteAccessibilityReport } from './report-generation.ts';
import { collectAttachmentsRecursive, sendAuditReportEmail, sendStoredAuditReportEmail } from './report-delivery.ts';
import { buildStoredReportFilesFromAttachments, mergeStoredReportFilesWithStorage } from './report-files.ts';
import { cleanupLocalReportDirectoryWhenStored } from './report-retention.ts';
import { getQuickScanModel } from './audits.dependencies.ts';

const quickScanLogger = logger.child('feature:audits:quick-scan');

export interface QuickScanJobPayload {
  email: string;
  url: string;
  firstName?: string;
  lastName?: string;
  quickScanId?: string;
  selectedDevice?: string;
  wcagStandard?: string;
  conformanceLevel?: string;
}

function requireString(value: unknown, field: string): string {
  const normalized = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  if (!normalized) {
    throw new Error(`${field} is required.`);
  }

  return normalized;
}

function optionalString(value: unknown): string | undefined {
  const normalized = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  return normalized || undefined;
}

function normalizeQuickScanDevice(value: unknown): 'desktop' | 'mobile' | 'tablet' {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'mobile' || normalized === 'tablet') {
    return normalized;
  }

  return 'desktop';
}

function sanitizePathSegment(value: string, maxLength?: number): string {
  const sanitized = value.replace(/[^a-z0-9]/gi, '_');
  const trimmed = maxLength ? sanitized.slice(0, maxLength) : sanitized;
  return trimmed || 'scan';
}

function sleep(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function mapScannerError(errorCode: string | undefined, fallback: string): string {
  if (errorCode === 'SCAN_TIMEOUT' || errorCode === 'REQUEST_TIMEOUT') {
    return 'The website scan timed out. The website may be slow to load or experiencing issues. Please try again in a few moments.';
  }

  if (errorCode === 'SERVICE_UNAVAILABLE') {
    return 'The scanner service is temporarily unavailable. Please try again in a few moments.';
  }

  if (errorCode === 'SCANNER_BROWSER_UNAVAILABLE' || errorCode === 'SCANNER_BROWSER_LAUNCH_FAILED') {
    return fallback;
  }

  if (errorCode === 'SERVER_ERROR') {
    return 'The scanner service encountered an error. Please try again later or contact support if the issue persists.';
  }

  return fallback;
}

function buildReportDirectory(reportStorage: QueueReportStorage | undefined, fallback: string): string {
  if (reportStorage?.provider === 's3' && reportStorage.bucket && reportStorage.prefix) {
    return `s3://${reportStorage.bucket}/${reportStorage.prefix}`;
  }

  return fallback;
}

function shouldUseEventDrivenQuickResults(): boolean {
  return env.scannerDispatchMode === 'sqs' && env.scannerSqsResultWorkerEnabled;
}

function toQuickScanJobPayload(payload: QueueJobInput): QuickScanJobPayload {
  return {
    email: requireString(payload.email, 'Quick scan email'),
    url: requireString(payload.url, 'Quick scan URL'),
    firstName: optionalString(payload.firstName),
    lastName: optionalString(payload.lastName),
    quickScanId: payload.quickScanId == null ? undefined : String(payload.quickScanId),
    selectedDevice: normalizeQuickScanDevice(payload.selectedDevice),
    wcagStandard: optionalString(payload.wcagStandard),
    conformanceLevel: optionalString(payload.conformanceLevel),
  };
}

export function buildQuickScanJobFromRecord(record: {
  _id?: unknown;
  email?: string;
  url?: string;
  firstName?: string;
  lastName?: string;
  device?: string | null;
  wcagStandard?: string | null;
  conformanceLevel?: string | null;
}): QuickScanJobPayload {
  return {
    email: requireString(record.email, 'Quick scan email'),
    url: requireString(record.url, 'Quick scan URL'),
    firstName: optionalString(record.firstName),
    lastName: optionalString(record.lastName),
    quickScanId: record._id == null ? undefined : String(record._id),
    selectedDevice: normalizeQuickScanDevice(record.device),
    wcagStandard: optionalString(record.wcagStandard),
    conformanceLevel: optionalString(record.conformanceLevel),
  };
}

// What a quick scan asks the scanner for. The automatic retry uses it too, so a
// second attempt is identical to the first.
export function buildQuickScanDispatchRequest(
  job: QuickScanJobPayload,
  scannerJobId: string,
): ScannerServiceAuditRequest {
  const fullName = [job.firstName, job.lastName].filter(Boolean).join(' ') || 'Valued Customer';
  return {
    url: job.url,
    device: normalizeQuickScanDevice(job.selectedDevice),
    format: 'json',
    isLiteVersion: true,
    includeReport: true,
    scannerQueue: 'quick',
    scannerJobId,
    reportGeneration: {
      enabled: true,
      email: job.email,
      quickScanId: job.quickScanId,
      url: job.url,
      fullName,
      // Client-reported UAT: a quick scan run against a non-default
      // standard (e.g. "WCAG 2.2 Level A") still printed "Evaluated
      // against: Full Combined" on the delivered PDF. wcagFilter below
      // (version/level) only scopes which axe rules run and which
      // matrix rows print — it never reached the scanner-orchestrated
      // report worker's report-label text, which reads the raw
      // wcagStandard/conformanceLevel values instead (see
      // describeWcagStandardLabel). Threading them through here lets
      // sqs_worker.py pass them on to generate-quick-scan-report.mjs.
      ...(job.wcagStandard ? { wcagStandard: job.wcagStandard } : {}),
      ...(job.conformanceLevel ? { conformanceLevel: job.conformanceLevel } : {}),
    },
    wcagFilter: resolveWcagMatrixFilterOptions(job.wcagStandard, job.conformanceLevel),
  };
}

export async function completeQuickScanFromAuditResult(
  job: QuickScanJobPayload,
  auditResult: ScannerServiceAuditSuccess,
): Promise<QueueResult> {
  const QuickScan = await getQuickScanModel();
  let jsonReportPath: string | undefined;

  try {
    jsonReportPath = auditResult.reportPath;
    const reportData = JSON.parse(await fs.readFile(jsonReportPath, 'utf8')) as Record<string, unknown>;
    const liteScorecard = buildAuditScorecard(reportData, {
      isLiteVersion: true,
      pageUrl: job.url,
    });
    const rawWcagMatrix = buildWcagMatrix(
      liteScorecard.issues,
      liteScorecard.notApplicableAuditIds,
      liteScorecard.manualReviewAuditIds,
      resolveWcagMatrixFilterOptions(job.wcagStandard, job.conformanceLevel),
    );
    const wcagMatrix = rawWcagMatrix.map((row) => ({
      ...row,
      remediationGuidance: row.manualReviewRequired
        ? row.remediationGuidance
        : WCAG_REMEDIATION_FALLBACKS[row.criterion] ?? row.remediationGuidance,
    }));
    const uniqueQuickScanId = job.quickScanId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const userSpecificOutputDir = path.join(
      'reports-lite',
      sanitizePathSegment(job.email),
      `${uniqueQuickScanId}-${sanitizePathSegment(job.url, 50)}`,
    );

    await fs.rm(userSpecificOutputDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.mkdir(userSpecificOutputDir, { recursive: true });

    const pdfResult = await generateLiteAccessibilityReport(jsonReportPath, userSpecificOutputDir, {
      wcagStandard: job.wcagStandard,
      conformanceLevel: job.conformanceLevel,
    });
    const score = Number.isFinite(liteScorecard.overallScore)
      ? Math.round(liteScorecard.overallScore)
      : Number.parseFloat(String(pdfResult.score));
    if (job.quickScanId) {
      const attachmentsPreview = await collectAttachmentsRecursive(userSpecificOutputDir).catch(() => []);
      await QuickScan.findByIdAndUpdate(job.quickScanId, {
        device: normalizeQuickScanDevice(job.selectedDevice),
        ...(job.wcagStandard ? { wcagStandard: job.wcagStandard } : {}),
        ...(job.conformanceLevel ? { conformanceLevel: job.conformanceLevel } : {}),
        scanScore: Number.isFinite(score) ? Math.round(score) : undefined,
        scoreCard: liteScorecard,
        wcagMatrix,
        status: 'completed',
        emailStatus: 'sending',
        emailError: undefined,
        reportGenerated: true,
        reportPath: pdfResult.reportPath,
        reportDirectory: userSpecificOutputDir,
        reportFiles: buildStoredReportFilesFromAttachments(attachmentsPreview),
      }).catch((error) => {
        quickScanLogger.warn('Failed to persist quick scan score.', {
          quickScanId: job.quickScanId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }

    const emailResult = await Promise.race([
      sendAuditReportEmail({
        to: job.email,
        subject: 'Your SilverSurfers Quick Scan Results',
        text: 'Attached is your older adult-friendly Quick Scan report. Thanks for trying SilverSurfers! For a full multi-page audit analysis and detailed guidance, consider upgrading.',
        folderPath: userSpecificOutputDir,
        isQuickScan: true,
        websiteUrl: job.url,
        quickScanScore: pdfResult.score,
        planName: 'Quick Scan',
        deviceName: normalizeQuickScanDevice(job.selectedDevice),
        pagesAudited: 1,
        recipientName: [job.firstName, job.lastName].filter(Boolean).join(' '),
      }),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('Quick scan email timed out after 5 minutes')), 300_000);
      }),
    ]);

    if (emailResult.success === false) {
      const emailFailureMessage = emailResult.error || 'Quick scan email failed.';

      if (job.quickScanId) {
        await QuickScan.findByIdAndUpdate(job.quickScanId, {
          status: 'completed',
          emailStatus: 'failed',
          emailError: emailFailureMessage,
        }).catch((error) => {
          quickScanLogger.warn('Failed to persist quick scan email failure state.', {
            quickScanId: job.quickScanId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }

      quickScanLogger.warn('Quick scan completed but email delivery failed.', {
        email: job.email,
        url: job.url,
        quickScanId: job.quickScanId,
        error: emailFailureMessage,
      });

      return {
        emailStatus: 'failed',
        attachmentCount: 0,
        reportDirectory: userSpecificOutputDir,
        scansUsed: 1,
      };
    }

    if (job.quickScanId && emailResult.storage) {
      const attachmentsPreview = await collectAttachmentsRecursive(userSpecificOutputDir).catch(() => []);
      await QuickScan.findByIdAndUpdate(job.quickScanId, {
        emailStatus: 'sent',
        emailError: undefined,
        reportStorage: emailResult.storage,
        reportPath: emailResult.storage.provider === 's3'
          ? emailResult.storage.objects?.[0]?.key || pdfResult.reportPath
          : pdfResult.reportPath,
        reportDirectory: buildReportDirectory(emailResult.storage, userSpecificOutputDir),
        reportFiles: mergeStoredReportFilesWithStorage(
          buildStoredReportFilesFromAttachments(attachmentsPreview),
          emailResult.storage,
        ),
      }).catch((error) => {
        quickScanLogger.warn('Failed to persist quick scan storage metadata.', {
          quickScanId: job.quickScanId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }

    if (job.quickScanId && !emailResult.storage) {
      await QuickScan.findByIdAndUpdate(job.quickScanId, {
        emailStatus: 'sent',
        emailError: undefined,
      }).catch((error) => {
        quickScanLogger.warn('Failed to persist quick scan email sent status.', {
          quickScanId: job.quickScanId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }

    await cleanupLocalReportDirectoryWhenStored({
      reportDirectory: userSpecificOutputDir,
      reportStorage: emailResult.storage,
      taskId: job.quickScanId,
      source: 'quick-scan',
    }).catch((cleanupError) => {
      quickScanLogger.warn('Failed to remove local quick scan reports after S3 upload.', {
        quickScanId: job.quickScanId,
        reportDirectory: userSpecificOutputDir,
        error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
      });
    });

    await sleep(10_000);

    quickScanLogger.info('Quick scan completed.', {
      email: job.email,
      url: job.url,
      quickScanId: job.quickScanId,
      scorePct: Number.isFinite(score) ? score : pdfResult.score,
      cacheMinutes: Math.max(1, Math.round(env.quickScanReportTtlMs / 60_000)),
    });

    return {
      emailStatus: 'sent',
      attachmentCount: emailResult.attachmentCount || emailResult.totalFiles || 0,
      reportDirectory: buildReportDirectory(emailResult.storage, userSpecificOutputDir),
      reportStorage: emailResult.storage,
      scansUsed: 1,
    };
  } finally {
    if (jsonReportPath) {
      await fs.unlink(jsonReportPath).catch((error) => {
        quickScanLogger.warn('Failed to delete temporary quick scan report.', {
          reportPath: jsonReportPath,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }
}

export async function completeQuickScanFromStoredReport(
  job: QuickScanJobPayload,
  auditResult: ScannerServiceAuditSuccess,
  reportStorage: QueueReportStorage,
  scannerScore?: number,
): Promise<QueueResult> {
  const QuickScan = await getQuickScanModel();
  let jsonReportPath: string | undefined;

  try {
    jsonReportPath = auditResult.reportPath;
    const reportData = JSON.parse(await fs.readFile(jsonReportPath, 'utf8')) as Record<string, unknown>;
    const liteScorecard = buildAuditScorecard(reportData, {
      isLiteVersion: true,
      pageUrl: job.url,
    });
    const score = Number.isFinite(scannerScore)
      ? Math.round(Number(scannerScore))
      : Number.isFinite(liteScorecard.overallScore)
        ? Math.round(liteScorecard.overallScore)
        : undefined;
    const reportDirectory = buildReportDirectory(reportStorage, '');

    if (job.quickScanId) {
      await QuickScan.findByIdAndUpdate(job.quickScanId, {
        device: normalizeQuickScanDevice(job.selectedDevice),
        scanScore: score,
        scoreCard: liteScorecard,
        status: 'completed',
        emailStatus: 'sending',
        emailError: undefined,
        reportGenerated: true,
        reportPath: reportStorage.provider === 's3'
          ? reportStorage.objects?.[0]?.key
          : undefined,
        reportDirectory,
        reportStorage,
        reportFiles: mergeStoredReportFilesWithStorage([], reportStorage),
      }).catch((error) => {
        quickScanLogger.warn('Failed to persist quick scan worker-generated report metadata.', {
          quickScanId: job.quickScanId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }

    const emailResult = await Promise.race([
      sendStoredAuditReportEmail({
        to: job.email,
        subject: 'Your SilverSurfers Quick Scan Results',
        text: 'Attached is your older adult-friendly Quick Scan report. Thanks for trying SilverSurfers! For a full multi-page audit analysis and detailed guidance, consider upgrading.',
        storage: reportStorage,
        isQuickScan: true,
        websiteUrl: job.url,
        quickScanScore: score == null ? undefined : String(score),
        planName: 'Quick Scan',
        deviceName: normalizeQuickScanDevice(job.selectedDevice),
        pagesAudited: 1,
        recipientName: [job.firstName, job.lastName].filter(Boolean).join(' '),
      }),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('Quick scan email timed out after 5 minutes')), 300_000);
      }),
    ]);

    if (emailResult.success === false) {
      const emailFailureMessage = emailResult.error || 'Quick scan email failed.';

      if (job.quickScanId) {
        await QuickScan.findByIdAndUpdate(job.quickScanId, {
          status: 'completed',
          emailStatus: 'failed',
          emailError: emailFailureMessage,
          ...(emailResult.storage ? {
            reportStorage: emailResult.storage,
            reportFiles: mergeStoredReportFilesWithStorage([], emailResult.storage),
          } : {}),
        }).catch((error) => {
          quickScanLogger.warn('Failed to persist quick scan stored-report email failure state.', {
            quickScanId: job.quickScanId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }

      quickScanLogger.warn('Quick scan completed with scanner-generated report but email delivery failed.', {
        email: job.email,
        url: job.url,
        quickScanId: job.quickScanId,
        error: emailFailureMessage,
      });

      return {
        emailStatus: 'failed',
        attachmentCount: 0,
        reportDirectory,
        reportStorage: emailResult.storage || reportStorage,
        scansUsed: 1,
      };
    }

    if (job.quickScanId) {
      await QuickScan.findByIdAndUpdate(job.quickScanId, {
        emailStatus: 'sent',
        emailError: undefined,
        reportStorage: emailResult.storage || reportStorage,
        reportPath: (emailResult.storage || reportStorage).provider === 's3'
          ? (emailResult.storage || reportStorage).objects?.[0]?.key
          : undefined,
        reportDirectory: buildReportDirectory(emailResult.storage || reportStorage, reportDirectory),
        reportFiles: mergeStoredReportFilesWithStorage([], emailResult.storage || reportStorage),
      }).catch((error) => {
        quickScanLogger.warn('Failed to persist quick scan stored-report email sent state.', {
          quickScanId: job.quickScanId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }

    quickScanLogger.info('Quick scan completed from scanner-generated report.', {
      email: job.email,
      url: job.url,
      quickScanId: job.quickScanId,
      scorePct: score,
      reportStorage: reportDirectory,
    });

    return {
      emailStatus: 'sent',
      attachmentCount: emailResult.attachmentCount || emailResult.totalFiles || 0,
      reportDirectory: buildReportDirectory(emailResult.storage || reportStorage, reportDirectory),
      reportStorage: emailResult.storage || reportStorage,
      scansUsed: 1,
    };
  } finally {
    if (jsonReportPath) {
      await fs.unlink(jsonReportPath).catch((error) => {
        quickScanLogger.warn('Failed to delete temporary quick scan report.', {
          reportPath: jsonReportPath,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }
}

export async function runQuickScanProcess(payload: QueueJobInput): Promise<QueueResult> {
  const job = toQuickScanJobPayload(payload);
  const fullName = [job.firstName, job.lastName].filter(Boolean).join(' ') || 'Valued Customer';
  const QuickScan = await getQuickScanModel();

  quickScanLogger.info('Starting quick scan job.', {
    email: job.email,
    url: job.url,
    quickScanId: job.quickScanId,
    device: job.selectedDevice,
    fullName,
  });

  if (job.quickScanId) {
    await QuickScan.findByIdAndUpdate(job.quickScanId, {
      status: 'processing',
      emailStatus: shouldUseEventDrivenQuickResults() ? 'pending' : 'sending',
      emailError: undefined,
      scannerQueueStatus: 'pending',
      scannerErrorCode: undefined,
    }).catch((error) => {
      quickScanLogger.warn('Failed to mark quick scan as processing.', {
        quickScanId: job.quickScanId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  try {
    if (shouldUseEventDrivenQuickResults()) {
      const scannerJobId = createScannerJobId();

      if (job.quickScanId) {
        await QuickScan.findByIdAndUpdate(job.quickScanId, {
          $set: {
            status: 'processing',
            emailStatus: 'pending',
            scannerJobId,
            primaryScannerJobId: scannerJobId,
            fallbackScannerJobId: undefined,
            scannerTier: 'aws',
            scannerFallbackCount: 0,
            scannerRetryCount: 0,
            scannerQueueStatus: 'pending',
            scannerErrorCode: undefined,
            scannerArtifact: undefined,
          },
          $push: {
            scannerAttemptHistory: {
              scannerJobId,
              scannerTier: 'aws',
              queueKind: 'quick',
              status: 'queued',
              queuedAt: new Date(),
            },
          },
        }).catch((error) => {
          quickScanLogger.warn('Failed to persist quick scan scanner job id before dispatch.', {
            quickScanId: job.quickScanId,
            scannerJobId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }

      const limits = await dispatchLimits(job.url);
      quickScanLogger.info('Quick scan dispatch limits', { scannerJobId, ...limits });
      if (limits.delaySeconds > 900) throw new Error('Website rate limit exceeds queue delay budget.');
      const dispatchResult = await dispatchScannerAuditJob({
        ...buildQuickScanDispatchRequest(job, scannerJobId),
        ...(limits.delaySeconds ? { delaySeconds: limits.delaySeconds } : {}),
        ...(limits.pauseProxy ? { pauseProxy: true } : {}),
      });

      if (!dispatchResult.success) {
        throw new Error(mapScannerError(dispatchResult.errorCode, dispatchResult.error));
      }

      if (job.quickScanId) {
        await QuickScan.findByIdAndUpdate(job.quickScanId, {
          status: 'processing',
          emailStatus: 'pending',
          scannerQueueStatus: 'queued',
          scannerErrorCode: undefined,
          scannerTier: dispatchResult.scannerTier,
        }).catch((error) => {
          quickScanLogger.warn('Failed to persist quick scan scanner job id.', {
            quickScanId: job.quickScanId,
            scannerJobId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }

      quickScanLogger.info('Quick scan scanner job dispatched; result worker will finish report delivery.', {
        email: job.email,
        url: job.url,
        quickScanId: job.quickScanId,
        scannerJobId,
      });

      return {
        emailStatus: 'pending',
        scansUsed: 1,
      };
    }

    const auditResult = await requestScannerAudit({
      url: job.url,
      device: normalizeQuickScanDevice(job.selectedDevice),
      format: 'json',
      isLiteVersion: true,
      includeReport: true,
      scannerQueue: 'quick',
      wcagFilter: resolveWcagMatrixFilterOptions(job.wcagStandard, job.conformanceLevel),
    });

    if (!auditResult.success) {
      quickScanLogger.error('Scanner-service audit failed during quick scan.', {
        email: job.email,
        url: job.url,
        quickScanId: job.quickScanId,
        errorCode: auditResult.errorCode,
        statusCode: auditResult.statusCode,
        error: auditResult.error,
        originalError: auditResult.originalError,
      });

      throw new Error(mapScannerError(auditResult.errorCode, auditResult.error));
    }

    return await completeQuickScanFromAuditResult(job, auditResult);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (job.quickScanId) {
      await QuickScan.findByIdAndUpdate(job.quickScanId, {
        status: 'failed',
        emailStatus: 'failed',
        emailError: message,
        errorMessage: message,
        scannerQueueStatus: 'failed',
      }).catch((updateError) => {
        quickScanLogger.warn('Failed to persist quick scan failure status.', {
          quickScanId: job.quickScanId,
          error: updateError instanceof Error ? updateError.message : String(updateError),
        });
      });
    }

    quickScanLogger.error('Quick scan job failed.', {
      email: job.email,
      url: job.url,
      quickScanId: job.quickScanId,
      error: message,
    });

    throw error instanceof Error ? error : new Error(message);
  }
}
