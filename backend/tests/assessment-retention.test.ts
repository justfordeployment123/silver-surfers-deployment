import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import Assessment from '../src/models/assessment.model.ts';
import { deleteExpiredAssessmentAnswers, retentionCutoff } from '../src/features/assessments/assessment-retention.service.ts';
import { generateAssessmentReport } from '../src/features/assessments/assessment-report.ts';
import { downloadAssessmentReport } from '../src/features/assessments/assessment-report-download.controller.ts';
import {
  approveAssessmentReport,
  deleteAssessmentData,
  regenerateAssessmentReport,
  updateAssessmentReport,
} from '../src/features/admin/admin-assessments.controller.ts';

// Client, 2026-12-04: delete raw assessment answers 12 months after the
// assessment is completed, keep the written report while the account is
// active, and delete a client's answers and report when they ask.
const ID = '6ad790dd9fefeb3ba6d95838';
const ADMIN_ID = '6ad790dd9fefeb3ba6d95901';
const NOW = new Date('2027-12-10T00:00:00Z');

const response = () => ({
  statusCode: 200, body: null as any, headers: {} as Record<string, string>,
  status(code: number) { this.statusCode = code; return this; },
  json(body: any) { this.body = body; return this; },
  setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; return this; },
  send(body: any) { this.body = body; return this; },
});
const request = (id = ID, body: any = {}) => ({ params: { id }, body, user: { id: ADMIN_ID } }) as any;
const lean = (value: unknown) => ({ lean: async () => value });

function quiet(t: any) {
  t.after(() => mock.restoreAll());
  mock.method(console, 'log', () => {});
  mock.method(console, 'warn', () => {});
  mock.method(console, 'error', () => {});
}

test('the cutoff is exactly twelve calendar months back, never early on leap days', () => {
  assert.equal(retentionCutoff(new Date('2027-12-10T08:00:00Z')).toISOString(), '2026-12-10T08:00:00.000Z');
  assert.equal(retentionCutoff(new Date('2028-02-29T08:00:00Z')).toISOString(), '2027-02-28T08:00:00.000Z');
});

test('only completed assessments older than the cutoff are selected', async (t) => {
  quiet(t);
  const find = mock.method(Assessment, 'find', () => lean([]));
  assert.equal(await deleteExpiredAssessmentAnswers(NOW), 0);
  assert.deepEqual(find.mock.calls[0].arguments[0], {
    completedAt: { $ne: null, $lte: new Date('2026-12-10T00:00:00Z') },
    answersDeletedAt: null,
  });
});

test('expired answers and chat are deleted while the report is kept', async (t) => {
  quiet(t);
  mock.method(Assessment, 'find', () => lean([{ _id: ID, answers: [{ questionId: 1, text: ' Acme Co ' }], aiReport: { sections: { summary: 's' } } }]));
  const update = mock.method(Assessment, 'updateOne', async () => ({}));
  assert.equal(await deleteExpiredAssessmentAnswers(NOW), 1);
  const [filter, change] = update.mock.calls[0].arguments as any[];
  assert.deepEqual(filter, { _id: ID, answersDeletedAt: null });
  assert.deepEqual(change, { $set: { answers: [], transcript: [], pendingClarificationCount: 0, businessName: 'Acme Co', answersDeletedAt: NOW } });
});

test('one failed record does not stop the others', async (t) => {
  quiet(t);
  mock.method(Assessment, 'find', () => lean([{ _id: 'a', answers: [] }, { _id: 'b', answers: [] }]));
  mock.method(Assessment, 'updateOne', async (filter: any) => { if (filter._id === 'a') throw new Error('boom'); return {}; });
  assert.equal(await deleteExpiredAssessmentAnswers(NOW), 1);
});

test('an admin deletion removes answers, chat and report but keeps the purchase record', async (t) => {
  quiet(t);
  mock.method(Assessment, 'findById', () => lean({ _id: ID, status: 'report_ready' }));
  const update = mock.method(Assessment, 'updateOne', async () => ({}));
  const remove = mock.method(Assessment, 'deleteOne', async () => ({}));
  const res = response();
  await deleteAssessmentData(request(), res as any);
  assert.equal(res.statusCode, 200);
  assert.equal(remove.mock.callCount(), 0);
  const [, change] = update.mock.calls[0].arguments as any[];
  assert.deepEqual(change.$set.answers, []);
  assert.deepEqual(change.$set.transcript, []);
  assert.equal(change.$set.status, 'data_deleted');
  assert.deepEqual(change.$set.aiReport, { status: 'pending' });
  assert.equal(change.$set['adminReview.notes'], '');
  assert.equal(change.$set.businessName, '');
  assert.ok(change.$set.dataDeletedAt instanceof Date);
  assert.ok(change.$set.answersDeletedAt instanceof Date);
  assert.equal(change.$set.dataDeletedBy, ADMIN_ID);
  for (const kept of ['externalOrderId', 'stripeSessionId', 'amount', 'userId']) assert.equal(kept in change.$set, false);
});

test('deleting an unknown or malformed assessment is not found', async (t) => {
  quiet(t);
  mock.method(Assessment, 'findById', () => lean(null));
  const update = mock.method(Assessment, 'updateOne', async () => ({}));
  for (const id of [ID, 'nope']) {
    const res = response();
    await deleteAssessmentData(request(id), res as any);
    assert.equal(res.statusCode, 404);
  }
  assert.equal(update.mock.callCount(), 0);
});

test('a report cannot be regenerated once the answers are gone', async (t) => {
  quiet(t);
  mock.method(Assessment, 'findById', () => lean({ _id: ID, answersDeletedAt: NOW }));
  const res = response();
  await regenerateAssessmentReport(request(), res as any);
  assert.equal(res.statusCode, 409);
});

test('deleted data cannot be edited or approved back into existence', async (t) => {
  quiet(t);
  const save = mock.fn(async () => {});
  mock.method(Assessment, 'findById', async () => ({ _id: ID, dataDeletedAt: NOW, aiReport: {}, save }));
  const edit = response();
  await updateAssessmentReport(request(ID, { sections: { summary: 'x' } }), edit as any);
  assert.equal(edit.statusCode, 409);
  const approve = response();
  await approveAssessmentReport(request(), approve as any);
  assert.equal(approve.statusCode, 409);
  assert.equal(save.mock.callCount(), 0);
});

test('report generation never runs on deleted answers', async (t) => {
  quiet(t);
  const save = mock.fn(async () => {});
  mock.method(Assessment, 'findById', async () => ({ _id: ID, answers: [], answersDeletedAt: NOW, save }));
  await generateAssessmentReport(ID);
  assert.equal(save.mock.callCount(), 0);
});

test('a deletion that lands while a report is generating wins', async (t) => {
  quiet(t);
  const save = mock.fn(async () => {});
  let reads = 0;
  mock.method(Assessment, 'findById', async () => (reads++ === 0
    ? { _id: ID, answers: [{ questionId: 1, text: 'Acme' }], save }
    : { _id: ID, dataDeletedAt: NOW }));
  mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  await generateAssessmentReport(ID);
  assert.equal(save.mock.callCount(), 0);
});

test('the PDF keeps the business name after the answers are deleted', async (t) => {
  quiet(t);
  mock.method(Assessment, 'findOne', () => lean({ _id: ID, status: 'report_ready', answers: [], businessName: 'Acme Co', aiReport: { sections: { summary: 's' } } }));
  const res = response();
  await downloadAssessmentReport(request(), res as any);
  assert.equal(res.headers['content-disposition'], 'attachment; filename="AI-Readiness-Assessment-Acme-Co.pdf"');
});

test('the model accepts the deletion fields', () => {
  const record = new (Assessment as any)({ userId: ID, questionnaireVersion: 1, status: 'data_deleted', businessName: 'x', answersDeletedAt: NOW, dataDeletedAt: NOW, dataDeletedBy: ADMIN_ID });
  assert.equal(record.validateSync(), undefined);
  for (const field of ['businessName', 'answersDeletedAt', 'dataDeletedAt', 'dataDeletedBy']) assert.ok((Assessment as any).schema.path(field), field);
});
