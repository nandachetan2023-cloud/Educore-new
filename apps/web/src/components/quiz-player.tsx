'use client';

import { useState } from 'react';
import type { QuizQuestion } from '@/lib/media';

/**
 * Plays a quiz lesson: the learner picks one option per question, then checks
 * their answers. `onPassed` runs once every answer is correct.
 */
export default function QuizPlayer({ questions, onPassed }: { questions: QuizQuestion[]; onPassed?: () => void }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [checked, setChecked] = useState(false);

  const usable = questions.filter((q) => q.q.trim() && q.options.length >= 2);
  if (usable.length === 0) {
    return <div className="grid min-h-[320px] place-items-center p-6 text-center text-sm text-muted">This quiz has no questions yet.</div>;
  }

  const score = usable.reduce((n, q, i) => n + (picked[i] === q.answer ? 1 : 0), 0);
  const allAnswered = usable.every((_, i) => picked[i] !== undefined);

  const check = () => {
    setChecked(true);
    if (score === usable.length) onPassed?.();
  };

  return (
    <div className="p-6 sm:p-8">
      <p className="text-xs font-bold uppercase tracking-wide text-brand">Quiz · {usable.length} question{usable.length === 1 ? '' : 's'}</p>
      <ol className="mt-4 space-y-6">
        {usable.map((q, i) => (
          <li key={i}>
            <p className="font-semibold text-ink">{i + 1}. {q.q}</p>
            <div className="mt-2 space-y-2">
              {q.options.map((opt, j) => {
                const chosen = picked[i] === j;
                const tone = !checked
                  ? chosen ? 'border-brand bg-brand-soft' : 'border-line hover:border-brand/50'
                  : j === q.answer ? 'border-green-500 bg-green-50' : chosen ? 'border-red-400 bg-red-50' : 'border-line';
                return (
                  <label key={j} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm text-ink transition ${tone}`}>
                    <input
                      type="radio"
                      name={`q-${i}`}
                      checked={chosen}
                      disabled={checked}
                      onChange={() => setPicked((p) => ({ ...p, [i]: j }))}
                    />
                    {opt}
                  </label>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {!checked ? (
          <button className="btn-primary rounded-full" disabled={!allAnswered} onClick={check}>Check answers</button>
        ) : (
          <>
            <p className={`text-sm font-semibold ${score === usable.length ? 'text-green-600' : 'text-ink'}`}>
              You scored {score} / {usable.length}{score === usable.length ? ' — lesson complete!' : ''}
            </p>
            {score < usable.length && (
              <button className="btn-primary rounded-full" onClick={() => { setChecked(false); setPicked({}); }}>Try again</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
