import { logger } from '../../config/logger.ts';
import Assessment from '../../models/assessment.model.ts';

// Client, 2026-12-04: raw assessment answers are deleted 12 months after the
// assessment is completed. The written report stays on the customer's
// dashboard. Run daily by the worker (server/runtime.ts).

const retentionLogger = logger.child('feature:assessments:retention');

export const ANSWER_RETENTION_MONTHS = 12;

export function retentionCutoff(now: Date): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - ANSWER_RETENTION_MONTHS);
  // 29 February has no match a year earlier and rolls into March, which
  // would delete a day early; step back to the end of February instead.
  if (cutoff.getUTCMonth() !== now.getUTCMonth()) cutoff.setUTCDate(0);
  return cutoff;
}

export async function deleteExpiredAssessmentAnswers(now: Date = new Date()): Promise<number> {
  const expired: any[] = await Assessment.find({
    completedAt: { $ne: null, $lte: retentionCutoff(now) },
    answersDeletedAt: null,
  }, { _id: 1, answers: 1 }).lean();

  let deleted = 0;
  for (const assessment of expired) {
    try {
      // The business name is kept on its own because the report PDF titles
      // itself with it.
      const businessName = String(assessment.answers?.find((answer: any) => answer.questionId === 1)?.text || '').trim().slice(0, 100);
      await Assessment.updateOne({ _id: assessment._id, answersDeletedAt: null }, {
        $set: { answers: [], transcript: [], pendingClarificationCount: 0, businessName, answersDeletedAt: now },
      });
      deleted += 1;
    } catch (error) {
      retentionLogger.error('Deleting expired assessment answers failed.', {
        assessmentId: String(assessment._id),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (deleted) retentionLogger.info('Expired assessment answers deleted.', { deleted });
  return deleted;
}
