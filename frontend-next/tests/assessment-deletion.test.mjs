import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getNextAction, getStatusLabel } from '../components/dashboard/productStatusLabels.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const admin = read('../app/admin/(dashboard)/assessments/page.js');
const customer = read('../app/(site)/assessment/[assessmentId]/page.js');
const api = read('../lib/apiClient.js');

test('a deleted assessment has a readable label and no action', () => {
  assert.equal(getStatusLabel('assessment', 'data_deleted'), 'Data deleted');
  assert.equal(getNextAction('assessment', 'data_deleted', 'a1'), null);
});

test('the admin can delete data, with a confirmation first', () => {
  assert.match(api, /adminDeleteAssessmentData/);
  assert.match(api, /api\.delete\(`\/admin\/assessments\/\$\{id\}\/data`\)/);
  assert.match(admin, /window\.confirm\(.*cannot be undone/i);
  assert.match(admin, /Delete Answers and Report/);
});

test('the admin is told when answers are gone', () => {
  assert.match(admin, /detail\.answersDeletedAt/);
});

test('the customer is told when their data was deleted', () => {
  assert.match(customer, /data_deleted/);
});
