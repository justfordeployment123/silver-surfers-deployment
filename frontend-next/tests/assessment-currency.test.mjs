import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { HOURLY_VALUE_PROMPT, formatDollars, isDollarQuestion, withDollarSigns } from '../lib/assessmentCurrency.js';

// Client, 2026-12-03: "can you put a $ sign on the response so it's a bit
// more clear?" about the hourly value question.
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('a plain number is shown as dollars', () => {
  assert.equal(formatDollars('500'), '$500');
  assert.equal(formatDollars('1500'), '$1,500');
  assert.equal(formatDollars('12.5'), '$12.50');
  assert.equal(formatDollars('0'), '$0');
});

test('text that is not a plain number is left alone', () => {
  assert.equal(formatDollars('$500'), '$500');
  assert.equal(formatDollars('about fifty'), 'about fifty');
  assert.equal(formatDollars(''), '');
});

test('only the reply to the hourly value question gets a dollar sign', () => {
  const transcript = [
    { role: 'agent', text: 'How many hours per week?' },
    { role: 'customer', text: '20' },
    { role: 'agent', text: HOURLY_VALUE_PROMPT },
    { role: 'customer', text: '500' },
    { role: 'agent', text: 'Next question' },
    { role: 'customer', text: '7' },
  ];
  assert.deepEqual(withDollarSigns(transcript).map((entry) => entry.text), ['How many hours per week?', '20', HOURLY_VALUE_PROMPT, '$500', 'Next question', '7']);
  assert.equal(transcript[3].text, '500', 'the saved transcript is not modified');
});

test('the prompt matches the backend question exactly', () => {
  const backend = read('../../backend/src/features/assessments/assessment-questions.ts');
  assert.ok(backend.includes(HOURLY_VALUE_PROMPT.replaceAll("'", "\\'")) || backend.includes(HOURLY_VALUE_PROMPT));
});

test('a number question with a dollar hint is a dollar question', () => {
  assert.equal(isDollarQuestion({ inputType: 'number', numberHint: '$ / hour' }), true);
  assert.equal(isDollarQuestion({ inputType: 'number', numberHint: 'hours' }), false);
  assert.equal(isDollarQuestion({ inputType: 'text' }), false);
});

test('the chat uses the formatted transcript and shows a $ beside the input', () => {
  assert.match(read('../components/assessment/ChatWindow.js'), /withDollarSigns\(transcript\)/);
  assert.match(read('../components/assessment/ChatInput.js'), /isDollarQuestion\(question\)/);
});
