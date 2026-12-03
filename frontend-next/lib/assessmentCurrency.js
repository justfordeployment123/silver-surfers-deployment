// The hourly value question is answered as a bare number; these helpers show
// it as dollars (client, 2026-12-03). Display only: the saved answer stays a
// number so validation and the report calculation are unchanged.

// Must match question 25 in backend assessment-questions.ts (a test checks).
export const HOURLY_VALUE_PROMPT = "Roughly what is an hour of your (or your team's) time worth to the business? A rough estimate is fine.";

export function isDollarQuestion(question) {
  return question?.inputType === 'number' && String(question.numberHint || '').startsWith('$');
}

export function formatDollars(text) {
  const value = String(text ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return String(text ?? '');
  const amount = Number(value);
  const digits = Number.isInteger(amount) ? 0 : 2;
  return '$' + amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function withDollarSigns(transcript) {
  let lastQuestion = '';
  return transcript.map((entry) => {
    if (entry.role === 'agent') {
      lastQuestion = entry.text;
      return entry;
    }
    return lastQuestion === HOURLY_VALUE_PROMPT ? { ...entry, text: formatDollars(entry.text) } : entry;
  });
}
