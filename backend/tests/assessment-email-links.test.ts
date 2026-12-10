import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAssessmentReportReadyEmail } from '../src/features/assessments/assessment-email.service.ts';

// The preview link used to fall back to the staging site, so production
// preview emails would have sent people to staging.
function withEnv(values: Record<string, string | undefined>, run: () => void) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { run(); } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('the preview link follows the frontend URL when no override is set', () => {
  withEnv({ ASSESSMENT_PREVIEW_URL: undefined }, () => {
    const email = buildAssessmentReportReadyEmail(true, 'https://silversurfers.ai/');
    assert.match(email.html, /https:\/\/silversurfers\.ai\/assessment-preview/);
    assert.doesNotMatch(email.html, /staging\.silversurfers\.ai/);
  });
});

test('an explicit preview URL still wins', () => {
  withEnv({ ASSESSMENT_PREVIEW_URL: 'https://example.test/preview' }, () => {
    const email = buildAssessmentReportReadyEmail(true, 'https://silversurfers.ai');
    assert.match(email.html, /https:\/\/example\.test\/preview/);
  });
});

test('the normal report link is unchanged', () => {
  withEnv({ ASSESSMENT_PREVIEW_URL: undefined }, () => {
    const email = buildAssessmentReportReadyEmail(false, 'https://silversurfers.ai');
    assert.match(email.html, /https:\/\/silversurfers\.ai\/dashboard/);
  });
});
