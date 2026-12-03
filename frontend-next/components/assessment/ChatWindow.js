'use client';

import { useEffect, useRef } from 'react';
import ChatMessage from './ChatMessage';
import ChatInput from './ChatInput';
import { withDollarSigns } from '../../lib/assessmentCurrency';

// Milestone 3.1 Developer Plan, Module 11. Turn-based, not streaming
// (Architecture Decision 2.4) — onSend awaits a single POST /respond and
// the parent re-renders with the updated transcript, no WebSocket/SSE.
export default function ChatWindow({ transcript, currentQuestion, answerCount, answers, onBack, onSend, sending }) {
  const scrollRef = useRef(null);
  const questionNumber = Number(currentQuestion?.id || 0);
  const totalQuestions = 36;
  const completedQuestions = Math.max(0, Math.min(totalQuestions, questionNumber - 1));
  const progressPercent = Math.round((completedQuestions / totalQuestions) * 100);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcript.length]);

  return (
    <div className="chat-window">
      <style>{`
        .chat-window { display: flex; flex-direction: column; height: 100%; }
        .assessment-progress { position: sticky; top: 64px; z-index: 5; margin: 0 -8px 16px; padding: 10px 8px 8px; background: var(--bg); border-bottom: 1px solid var(--sandd); }
        .assessment-progress-copy {
          display: flex;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 7px;
          color: var(--ink2);
          font-size: 14px;
          font-weight: 700;
        }
        .assessment-progress-track {
          height: 9px;
          overflow: hidden;
          border-radius: 999px;
          background: var(--sandd);
        }
        .assessment-progress-value {
          height: 100%;
          border-radius: inherit;
          background: var(--t6);
          transition: width 220ms ease;
        }
        .chat-transcript {
          flex: 1;
          overflow-y: auto;
          padding: 20px;
          border: 1px solid var(--sandd);
          border-radius: var(--rl);
          background: var(--bg);
          min-height: 360px;
          max-height: 520px;
          margin-bottom: 16px;
        }
        .chat-thinking { font-size: 15px; color: var(--ink3); font-style: italic; margin-top: 4px; }
        .chat-actions { display: flex; align-items: flex-end; gap: 12px; }
        .chat-actions > :last-child { flex: 1; }
        .chat-back { flex: 0 0 auto; margin-bottom: 0; }
        @media (max-width: 560px) {
          .chat-actions { align-items: stretch; flex-direction: column; }
          .chat-back { width: 100%; }
        }
      `}</style>

      {/* Current question is announced here so screen-reader users hear it
          advance without needing to re-scan the whole scrolling transcript. */}
      <div aria-live="polite" className="sr-only-visually-hidden" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>
        {currentQuestion?.prompt}
      </div>

      {currentQuestion && (
        <div className="assessment-progress">
          <div className="assessment-progress-copy">
            <span>Question {questionNumber} of {totalQuestions}</span>
            <span>{progressPercent}% complete</span>
          </div>
          <div
            className="assessment-progress-track"
            role="progressbar"
            aria-label="Assessment progress"
            aria-valuemin="0"
            aria-valuemax={totalQuestions}
            aria-valuenow={completedQuestions}
          >
            <div className="assessment-progress-value" style={{ width: `${progressPercent}%` }} />
          </div>
        </div>
      )}

      <div className="chat-transcript" ref={scrollRef}>
        {withDollarSigns(transcript).map((entry, index) => (
          // Transcript entries have no stable id from the backend (plain
          // array, not a sub-document with _id) — index is safe here since
          // this list is append-only and never reordered.
          <ChatMessage key={index} role={entry.role} text={entry.text} />
        ))}
        {sending && <p className="chat-thinking">Thinking…</p>}
      </div>

      {currentQuestion && (
        <div className="chat-actions">
          {answerCount > 0 && (
            <button type="button" className="btn btn-s chat-back" onClick={onBack} disabled={sending}>
              Back and change answer
            </button>
          )}
          <ChatInput question={currentQuestion} answers={answers} onSubmit={onSend} disabled={sending} />
        </div>
      )}
    </div>
  );
}
