import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import Assessment from '../src/models/assessment.model.ts';
import { downloadAssessmentReport } from '../src/features/assessments/assessment-report-download.controller.ts';
import {
  FOLLOW_UP_CALL_URL,
  buildReportBlocks,
  renderAssessmentReportPdf,
  toPdfText,
} from '../src/features/assessments/assessment-report-pdf.ts';

// Client, 2026-12-03: customers should be able to download the AI Readiness
// Assessment report as a nicely formatted PDF, with a way to book a call.
const ID = '6ad790dd9fefeb3ba6d95838';
const USER_ID = '6ad790dd9fefeb3ba6d95900';
const sections = {
  summary: 'Acme can save time on admin work.',
  hoursReclaimable: { estimate: 'Roughly 6 hours per week', explanation: 'A third of 20 hours.' },
  impactEffortPrioritization: [{ item: 'Invoicing', impact: 'high', effort: 'low', rationale: 'Takes the most time.' }],
  toolRecommendations: [{ tool: 'AI assistant', reason: 'Low risk start.' }],
  estimatedFinancialReturn: { estimate: 'Roughly $15,600 per year', explanation: 'At $50/hour.' },
};
const answers = [{ questionId: 1, text: 'Acme Co' }];

const response = () => ({
  statusCode: 200, body: null as any, headers: {} as Record<string, string>,
  status(code: number) { this.statusCode = code; return this; },
  json(body: any) { this.body = body; return this; },
  setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; return this; },
  send(body: any) { this.body = body; return this; },
});
const request = (id = ID, user: any = { id: USER_ID, email: 'a@b.co', verified: true }) => ({ params: { id }, user }) as any;

function withAssessment(t: any, assessment: any) {
  t.after(() => mock.restoreAll());
  mock.method(console, 'error', () => {});
  return mock.method(Assessment, 'findOne', () => ({ lean: async () => assessment }));
}

test('the report blocks follow the on-screen order and include every section', () => {
  const text = buildReportBlocks(sections as any).map((block) => block.text).join('\n');
  const order = ['Acme can save time', 'Hours You Could Reclaim', 'Roughly 6 hours', 'Where to Focus First', 'Invoicing', 'Impact: high', 'Recommended Tools', 'AI assistant', 'Estimated Financial Return', '$15,600'];
  let last = -1;
  for (const piece of order) {
    const at = text.indexOf(piece);
    assert.ok(at > last, `${piece} is missing or out of order`);
    last = at;
  }
});

test('missing sections do not break the report', () => {
  assert.ok(buildReportBlocks({ summary: 'Only a summary.' } as any).length > 0);
});

test('characters the PDF font cannot draw are replaced with readable ones', () => {
  assert.equal(toPdfText('Lead → quote ≈ 2 hrs ≥ 1 ✓ 😀'), 'Lead -> quote ~ 2 hrs >= 1  ');
  assert.equal(toPdfText('“Quoted” — it’s fine • café $5'), '“Quoted” — it’s fine • café $5');
});

test('the PDF is a real document that links to the follow-up booking page', async () => {
  const pdf = await renderAssessmentReportPdf({ businessName: 'Acme Co', sections: sections as any, generatedAt: new Date('2026-12-03T00:00:00Z') });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.toString('latin1').includes(FOLLOW_UP_CALL_URL));
});

test('a long report flows onto more pages', async () => {
  const long = { ...sections, impactEffortPrioritization: Array.from({ length: 30 }, (_, i) => ({ item: `Task ${i}`, impact: 'high', effort: 'low', rationale: 'Detail '.repeat(40) })) };
  const pdf = await renderAssessmentReportPdf({ businessName: 'Acme Co', sections: long as any });
  const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g) || [];
  assert.ok(pages.length > 1);
});

test('the owner of an approved report downloads it as a PDF attachment', async (t) => {
  const find = withAssessment(t, { _id: ID, status: 'report_ready', answers, aiReport: { sections } });
  const res = response();
  await downloadAssessmentReport(request(), res as any);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(find.mock.calls[0].arguments[0], { _id: ID, userId: USER_ID });
  assert.equal(res.headers['content-type'], 'application/pdf');
  assert.equal(res.headers['content-disposition'], 'attachment; filename="AI-Readiness-Assessment-Acme-Co.pdf"');
  assert.equal(res.headers['cache-control'], 'private, no-store');
  assert.equal(res.body.subarray(0, 5).toString(), '%PDF-');
});

test('an unapproved draft is never downloadable', async (t) => {
  withAssessment(t, { _id: ID, status: 'pending_review', answers, aiReport: { sections } });
  const res = response();
  await downloadAssessmentReport(request(), res as any);
  assert.equal(res.statusCode, 409);
  assert.equal(typeof res.body.error, 'string');
});

test("someone else's assessment, a malformed id and an uninvited preview are not found", async (t) => {
  withAssessment(t, null);
  const missing = response();
  await downloadAssessmentReport(request(), missing as any);
  assert.equal(missing.statusCode, 404);

  const malformed = response();
  await downloadAssessmentReport(request('not-an-id'), malformed as any);
  assert.equal(malformed.statusCode, 404);

  mock.method(Assessment, 'findOne', () => ({ lean: async () => ({ _id: ID, status: 'report_ready', source: 'preview', aiReport: { sections } }) }));
  const preview = response();
  await downloadAssessmentReport(request(), preview as any);
  assert.equal(preview.statusCode, 404);
});

test('a signed-out request is rejected', async (t) => {
  withAssessment(t, null);
  const res = response();
  await downloadAssessmentReport(request(ID, null), res as any);
  assert.equal(res.statusCode, 401);
});
