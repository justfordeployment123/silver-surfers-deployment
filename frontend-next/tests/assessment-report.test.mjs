import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getNextAction } from '../components/dashboard/productStatusLabels.js';
import { FOLLOW_UP_CALL_URL } from '../lib/assessmentReport.js';

const page = readFileSync(new URL('../app/(site)/assessment/[assessmentId]/page.js', import.meta.url), 'utf8');

// Client, 2026-12-03: "instead of Schedule Assessment button, change it to
// Start Assessment", plus a follow-up call link and a PDF download.
test('a purchased assessment offers Start Assessment', () => {
  assert.deepEqual(getNextAction('assessment', 'purchased', 'a1'), { label: 'Start Assessment', href: '/assessment/a1' });
});

test('the other assessment actions are unchanged', () => {
  assert.equal(getNextAction('assessment', 'intake_in_progress', 'a1').label, 'Continue Assessment');
  assert.equal(getNextAction('assessment', 'report_ready', 'a1').label, 'View Results');
  assert.equal(getNextAction('assessment', 'pending_review', 'a1'), null);
});

test('the follow-up call link is the booking calendar', () => {
  assert.match(FOLLOW_UP_CALL_URL, /^https:\/\/api\.leadconnectorhq\.com\/widget\/bookings\/jackie-gross/);
});

test('the finished report offers the PDF download and the follow-up call', () => {
  assert.match(page, /downloadAssessmentReportFile/);
  assert.match(page, /Download PDF/);
  assert.match(page, /Schedule a Follow-Up Call/);
  assert.match(page, /href=\{FOLLOW_UP_CALL_URL\}/);
});
