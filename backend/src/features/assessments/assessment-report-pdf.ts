import PDFDocument from 'pdfkit';

import type { AssessmentReportSections } from './assessment-report.ts';

// The downloadable copy of an approved AI Readiness Assessment report
// (client, 2026-12-03). Same sections, in the same order, as the on-screen
// report in frontend-next/app/(site)/assessment/[assessmentId]/page.js.

// Jackie's booking calendar; the frontend copy is lib/assessmentReport.js.
export const FOLLOW_UP_CALL_URL = 'https://api.leadconnectorhq.com/widget/bookings/jackie-gross-personal-calendar-qwh_05xzk';

const NAVY = '#102F45';
const TEAL = '#0196BD';
const INK = '#1F2933';
const MUTED = '#5F6C76';
const MARGIN = 56;

// The built-in PDF fonts only cover the Windows-1252 character set; anything
// else would print as garbage.
const REPLACEMENTS: Record<string, string> = { '→': '->', '←': '<-', '≈': '~', '≥': '>=', '≤': '<=', '−': '-', '‑': '-' };
const UNSUPPORTED = /[^\n\x20-\x7E -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu;

export function toPdfText(value: unknown): string {
  return String(value ?? '')
    .replace(/[→←≈≥≤−‑]/g, (char) => REPLACEMENTS[char])
    .replace(/\t/g, ' ')
    .replace(UNSUPPORTED, '');
}

export interface ReportBlock { type: 'lead' | 'heading' | 'strong' | 'meta' | 'body'; text: string }

export function buildReportBlocks(sections: Partial<AssessmentReportSections>): ReportBlock[] {
  const blocks: ReportBlock[] = [];
  const add = (type: ReportBlock['type'], value: unknown) => {
    const text = toPdfText(value).trim();
    if (text) blocks.push({ type, text });
  };

  add('lead', sections.summary);

  if (sections.hoursReclaimable) {
    add('heading', 'Hours You Could Reclaim');
    add('strong', sections.hoursReclaimable.estimate);
    add('body', sections.hoursReclaimable.explanation);
  }

  if (sections.impactEffortPrioritization?.length) {
    add('heading', 'Where to Focus First');
    for (const item of sections.impactEffortPrioritization) {
      add('strong', item.item);
      add('meta', `Impact: ${item.impact}   |   Effort: ${item.effort}`);
      add('body', item.rationale);
    }
  }

  if (sections.toolRecommendations?.length) {
    add('heading', 'Recommended Tools');
    for (const item of sections.toolRecommendations) {
      add('strong', item.tool);
      add('body', item.reason);
    }
  }

  if (sections.estimatedFinancialReturn) {
    add('heading', 'Estimated Financial Return');
    add('strong', sections.estimatedFinancialReturn.estimate);
    add('body', sections.estimatedFinancialReturn.explanation);
  }

  return blocks;
}

const STYLES: Record<ReportBlock['type'], { font: string; size: number; color: string; gap: number }> = {
  lead: { font: 'Helvetica', size: 13, color: INK, gap: 0.6 },
  heading: { font: 'Helvetica-Bold', size: 15, color: NAVY, gap: 0.4 },
  strong: { font: 'Helvetica-Bold', size: 11.5, color: INK, gap: 0.15 },
  meta: { font: 'Helvetica', size: 9.5, color: TEAL, gap: 0.2 },
  body: { font: 'Helvetica', size: 11, color: INK, gap: 0.7 },
};

export function renderAssessmentReportPdf(input: {
  businessName?: string;
  sections: Partial<AssessmentReportSections>;
  generatedAt?: Date | string | null;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: MARGIN, bufferPages: true, info: { Title: 'AI Readiness Assessment', Author: 'SilverSurfers.ai' } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    const bottom = () => doc.page.height - doc.page.margins.bottom;

    // Title band
    doc.rect(0, 0, doc.page.width, 132).fill(NAVY);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11).text('SilverSurfers.ai', MARGIN, 34);
    doc.fontSize(23).text('AI Readiness Assessment', MARGIN, 54, { width });
    const date = input.generatedAt ? new Date(input.generatedAt) : null;
    const subtitle = [
      toPdfText(input.businessName).trim(),
      date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '',
    ].filter(Boolean).join('   |   ');
    if (subtitle) doc.font('Helvetica').fontSize(11).fillColor('#D7E6EF').text(subtitle, MARGIN, 90, { width, height: 16, ellipsis: true });
    doc.x = MARGIN;
    doc.y = 160;

    for (const block of buildReportBlocks(input.sections)) {
      const style = STYLES[block.type];
      if (block.type === 'heading') {
        // Keep a heading with the first lines of its section.
        if (doc.y + 110 > bottom()) doc.addPage();
        else doc.moveDown(0.4);
        doc.rect(MARGIN, doc.y, 36, 3).fill(TEAL);
        doc.y += 10;
      } else if (block.type === 'strong' && doc.y + 60 > bottom()) {
        doc.addPage();
      }
      doc.font(style.font).fontSize(style.size).fillColor(style.color).text(block.text, MARGIN, doc.y, { width, lineGap: 2 });
      doc.moveDown(style.gap);
    }

    // Follow-up call
    if (doc.y + 90 > bottom()) doc.addPage();
    doc.moveDown(0.5);
    const top = doc.y;
    doc.roundedRect(MARGIN, top, width, 70, 8).fill('#EAF6F9');
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(12).text('Want to talk through your results?', MARGIN + 18, top + 16, { width: width - 36 });
    doc.fillColor(TEAL).fontSize(11).text('Schedule a follow-up call', MARGIN + 18, top + 40, { link: FOLLOW_UP_CALL_URL, underline: true });

    const range = doc.bufferedPageRange();
    for (let index = range.start; index < range.start + range.count; index += 1) {
      doc.switchToPage(index);
      const margin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing in the margin must not add a page
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(`SilverSurfers.ai   |   Page ${index + 1} of ${range.count}`, MARGIN, doc.page.height - 34, { width, align: 'center', lineBreak: false });
      doc.page.margins.bottom = margin;
    }

    doc.end();
  });
}
