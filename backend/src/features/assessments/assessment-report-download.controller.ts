import type { Request, Response } from 'express';
import mongoose from 'mongoose';

import { logger } from '../../config/logger.ts';
import Assessment from '../../models/assessment.model.ts';
import { canAccessAssessment } from './assessment-preview.access.ts';
import { renderAssessmentReportPdf, toPdfText } from './assessment-report-pdf.ts';

const downloadLogger = logger.child('feature:assessments:report-download');

function reportFileName(businessName: string): string {
  const slug = businessName.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `AI-Readiness-Assessment${slug ? `-${slug}` : ''}.pdf`;
}

export async function downloadAssessmentReport(request: Request, response: Response): Promise<void> {
  try {
    const userId = request.user?.id;
    const id = String(request.params.id || '');
    if (!userId) {
      response.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const assessment: any = mongoose.isValidObjectId(id) ? await Assessment.findOne({ _id: id, userId }).lean() : null;
    if (!assessment || !canAccessAssessment(assessment, request.user)) {
      response.status(404).json({ error: 'Assessment not found.' });
      return;
    }

    // Same rule as assessment-customer-view.ts: a report is a draft until
    // staff approve it.
    const approved = assessment.status === 'report_ready' || assessment.status === 'delivered';
    if (!approved || !assessment.aiReport?.sections) {
      response.status(409).json({ error: 'Your report is not ready to download yet.' });
      return;
    }

    const businessName = toPdfText(assessment.businessName || assessment.answers?.find((answer: any) => answer.questionId === 1)?.text).trim().slice(0, 100);
    const pdf = await renderAssessmentReportPdf({
      businessName,
      sections: assessment.aiReport.sections,
      generatedAt: assessment.aiReport.generatedAt,
    });

    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="${reportFileName(businessName)}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(pdf);
  } catch (error) {
    downloadLogger.error('Assessment report download failed.', { error: error instanceof Error ? error.message : String(error) });
    response.status(500).json({ error: 'Failed to create the report PDF.' });
  }
}
