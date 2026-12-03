'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import ProtectedRoute from '../../../../components/ProtectedRoute';
import ChatWindow from '../../../../components/assessment/ChatWindow';
import { downloadAssessmentReportFile, getAssessmentDetail, getMe, goBackOneAssessmentAnswer, respondToAssessment, startAssessmentFlow } from '../../../../lib/apiClient';

import { FOLLOW_UP_CALL_URL } from '../../../../lib/assessmentReport';

// Milestone 3.1 Developer Plan, Module 11. Real wording from Jackie
// (client answers 2026-10-09), replacing the earlier placeholder.

function ReportView({ sections }) {
  if (!sections) return <p>Your report is ready, but no content was found. Please contact support.</p>;

  return (
    <div className="assessment-report">
      <style>{`
        .assessment-report section { margin-bottom: 28px; }
        .assessment-report h3 { margin-bottom: 10px; }
        .ief-row { display: flex; gap: 10px; align-items: baseline; margin-bottom: 10px; }
        .ief-pill { font-size: 13px; font-weight: 600; padding: 2px 10px; border-radius: 999px; background: var(--t05); color: var(--t6); }
      `}</style>

      <section>
        <p className="lead">{sections.summary}</p>
      </section>

      <section>
        <h3 className="h3">Hours You Could Reclaim</h3>
        <p><strong>{sections.hoursReclaimable?.estimate}</strong></p>
        <p>{sections.hoursReclaimable?.explanation}</p>
      </section>

      <section>
        <h3 className="h3">Where to Focus First</h3>
        {(sections.impactEffortPrioritization || []).map((item) => (
          <div key={item.item} className="ief-row">
            <div>
              <strong>{item.item}</strong>
              <div>
                <span className="ief-pill">Impact: {item.impact}</span>{' '}
                <span className="ief-pill">Effort: {item.effort}</span>
              </div>
              <p>{item.rationale}</p>
            </div>
          </div>
        ))}
      </section>

      <section>
        <h3 className="h3">Recommended Tools</h3>
        <ul>
          {(sections.toolRecommendations || []).map((item) => (
            <li key={item.tool}><strong>{item.tool}</strong> — {item.reason}</li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="h3">Estimated Financial Return</h3>
        <p><strong>{sections.estimatedFinancialReturn?.estimate}</strong></p>
        <p>{sections.estimatedFinancialReturn?.explanation}</p>
      </section>
    </div>
  );
}

function ReportActions({ assessmentId }) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  async function download() {
    setDownloading(true);
    setDownloadError('');
    const result = await downloadAssessmentReportFile(assessmentId);
    setDownloading(false);
    if (result.error) {
      setDownloadError(result.error);
      return;
    }
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = result.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="assessment-disclosure" style={{ marginTop: 8 }}>
      <p>Want to talk through your results? Book a follow-up call, or save a copy of your report.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
        <a className="btn btn-p" href={FOLLOW_UP_CALL_URL} target="_blank" rel="noopener noreferrer">Schedule a Follow-Up Call</a>
        <button type="button" className="btn btn-p" disabled={downloading} onClick={download}>
          {downloading ? 'Preparing PDF…' : 'Download PDF'}
        </button>
      </div>
      {downloadError && <p role="alert" style={{ color: '#c0392b', marginTop: 12 }}>{downloadError}</p>}
    </div>
  );
}

function AssessmentContent() {
  const { assessmentId } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [assessment, setAssessment] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);

  async function load() {
    setLoading(true);
    const result = await getAssessmentDetail(assessmentId);
    if (result?.error) {
      setError(result.error);
      setLoading(false);
      return;
    }
    setAssessment(result.assessment);
    setCurrentQuestion(result.currentQuestion);
    setLoading(false);
  }

  useEffect(() => {
    (async () => {
      const me = await getMe();
      if (!me?.user) {
        setLoading(false);
        return;
      }
      await load();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assessmentId]);

  async function handleBegin() {
    setStarting(true);
    const result = await startAssessmentFlow(assessmentId);
    setStarting(false);
    if (result?.error) {
      setError(result.error);
      return;
    }
    setAssessment(result.assessment);
    setCurrentQuestion(result.currentQuestion);
  }

  async function handleSend(answerText) {
    setSending(true);
    setError('');
    const result = await respondToAssessment(assessmentId, answerText);
    setSending(false);
    if (result?.error) {
      setError(result.error);
      return false;
    }
    setAssessment(result.assessment);
    setCurrentQuestion(result.currentQuestion ?? null);
    return true;
  }

  async function handleBack() {
    setSending(true);
    setError('');
    const result = await goBackOneAssessmentAnswer(assessmentId);
    setSending(false);
    if (result?.error) {
      setError(result.error);
      return;
    }
    setAssessment(result.assessment);
    setCurrentQuestion(result.currentQuestion);
  }

  if (loading) return <section className="sec"><div className="wrap"><p>Loading…</p></div></section>;
  if (error && !assessment) return <section className="sec"><div className="wrap"><p style={{ color: '#c0392b' }}>{error}</p></div></section>;
  if (!assessment) return null;

  return (
    <section className="sec">
      <style>{`
        .assessment-page { max-width: 760px; margin: 0 auto; padding: 104px 24px 64px; }
        .assessment-disclosure { border: 1px solid var(--sandd); border-radius: var(--rl); padding: 28px; background: var(--surface); }
      `}</style>
      <div className="assessment-page">
        <h1 className="h2" style={{ marginBottom: 24 }}>
          {assessment.source === 'preview' ? 'AI Readiness Assessment Preview' : 'AI Readiness Assessment'}
        </h1>
        {assessment.source === 'preview' && (
          <p style={{ marginBottom: 24 }}><Link href="/assessment-preview">Back to your preview</Link> · No payment required</p>
        )}

        {error && <p style={{ color: '#c0392b' }}>{error}</p>}

        {(assessment.status === 'purchased' || assessment.status === 'scheduled') && (
          <div className="assessment-disclosure">
            <p>
              You&apos;ll be chatting with our AI assistant. Your messages are saved, may be reviewed by the
              SilverSurfers.ai team, and are processed by the AI service that powers this chat on our behalf.
              Please don&apos;t share passwords, payment card numbers, or health details. Our{' '}
              <Link href="/privacy" className="card-lnk" style={{ display: 'inline', marginTop: 0 }}>Privacy Policy</Link>{' '}
              explains how we handle your information.
            </p>
            <button type="button" className="btn btn-p" style={{ marginTop: 16 }} disabled={starting} onClick={handleBegin}>
              {starting ? 'Starting…' : 'I understand, start chat'}
            </button>
          </div>
        )}

        {assessment.status === 'intake_in_progress' && (
          <ChatWindow
            transcript={assessment.transcript || []}
            currentQuestion={currentQuestion}
            answerCount={assessment.answers?.length || 0}
            answers={assessment.answers || []}
            onBack={handleBack}
            onSend={handleSend}
            sending={sending}
          />
        )}

        {assessment.status === 'data_deleted' && (
          <div className="assessment-disclosure">
            <p>Your answers and report for this assessment were deleted at your request.</p>
          </div>
        )}

        {(assessment.status === 'intake_complete' || assessment.status === 'pending_review') && (
          <div className="assessment-disclosure">
            <p>Thank you for completing the assessment. Your answers are being reviewed by our team, and we&apos;ll notify you when your report is ready.</p>
          </div>
        )}

        {(assessment.status === 'report_ready' || assessment.status === 'delivered') && (
          <>
            <ReportView sections={assessment.aiReport?.sections} />
            {assessment.aiReport?.sections && <ReportActions assessmentId={assessmentId} />}
          </>
        )}
      </div>
    </section>
  );
}

export default function AssessmentPage() {
  return (
    <ProtectedRoute>
      <AssessmentContent />
    </ProtectedRoute>
  );
}
