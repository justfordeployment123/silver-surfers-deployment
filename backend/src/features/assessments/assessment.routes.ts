import { Router } from 'express';

import { asyncHandler } from '../../shared/http/async-handler.ts';
import { authRequired } from '../auth/auth.middleware.ts';
import { respondToAssessment } from './assessment-agent.service.ts';
import { downloadAssessmentReport } from './assessment-report-download.controller.ts';
import { getAssessment, goBackOneAssessmentAnswer, startAssessment } from './assessment.controller.ts';

const router = Router();

router.get('/assessments/:id', authRequired, asyncHandler(getAssessment));
router.get('/assessments/:id/report.pdf', authRequired, asyncHandler(downloadAssessmentReport));
router.post('/assessments/:id/start', authRequired, asyncHandler(startAssessment));
router.post('/assessments/:id/back', authRequired, asyncHandler(goBackOneAssessmentAnswer));
router.post('/assessments/:id/respond', authRequired, asyncHandler(respondToAssessment));

export default router;
