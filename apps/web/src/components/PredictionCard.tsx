import { useState } from 'react';
import type { PredictionBucket, PredictionStatus, ScoreSnapshot } from '@krikbuzz-pulse/shared';
import { ApiClientError } from '../lib/api.js';

export interface MyPrediction {
  id: string;
  gameNo: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number;
}

interface PredictionCardProps {
  score: ScoreSnapshot | null;
  predictions: MyPrediction[];
  isAuthenticated: boolean;
  loading: boolean;
  onSubmit: (innings: 1 | 2, over: number, bucket: PredictionBucket) => Promise<void>;
  onOpenAuth: () => void;
}

const BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

function getOpenWindow(score: ScoreSnapshot | null): { innings: 1 | 2; over: number } | null {
  if (!score || score.status === 'COMPLETED') return null;
  if (score.status === 'INNINGS_BREAK') return { innings: 2, over: 1 };
  const openOver = Math.floor(score.legalBalls / 6) + 1 + (score.legalBalls % 6 === 0 ? 0 : 1);
  if (openOver > 20) return null;
  return { innings: score.innings, over: openOver };
}

export function PredictionCard({
  score,
  predictions,
  isAuthenticated,
  loading,
  onSubmit,
  onOpenAuth,
}: PredictionCardProps) {
  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const openWindow = getOpenWindow(score);
  const alreadyPicked =
    openWindow && score
      ? predictions.find(
          (p) =>
            p.gameNo === score.gameNo &&
            p.innings === openWindow.innings &&
            p.over === openWindow.over,
        )
      : undefined;

  const handlePick = async (bucket: PredictionBucket) => {
    if (!openWindow) return;
    setFeedback(null);
    setSubmitting(bucket);
    try {
      await onSubmit(openWindow.innings, openWindow.over, bucket);
      setFeedback({
        type: 'ok',
        text: `Locked in "${bucket}" for Inn ${openWindow.innings}, Over ${openWindow.over}!`,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 409) {
          setFeedback({
            type: 'err',
            text: `Over locked or already predicted: ${err.message}`,
          });
        } else if (err.status === 401) {
          setFeedback({ type: 'err', text: 'Please sign in to submit predictions.' });
        } else {
          setFeedback({ type: 'err', text: err.message });
        }
      } else {
        setFeedback({ type: 'err', text: 'Failed to submit prediction.' });
      }
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Predict Next Over Runs</h2>
          {openWindow ? (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              Open: Inn {openWindow.innings} · Over {openWindow.over}
            </span>
          ) : (
            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-400">
              Locked
            </span>
          )}
        </div>

        <p className="mt-1 text-xs text-slate-400">
          Exact bucket: <strong className="text-slate-200">+10 pts</strong> · Adjacent bucket:{' '}
          <strong className="text-slate-200">+3 pts</strong>
        </p>

        {!isAuthenticated ? (
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-3 w-full rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            Sign in to Predict
          </button>
        ) : alreadyPicked ? (
          <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            Your pick for Inn {alreadyPicked.innings}, Over {alreadyPicked.over}:{' '}
            <strong className="font-bold">{alreadyPicked.bucket} runs</strong> (Locked in)
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {BUCKETS.map((bucket) => (
              <button
                key={bucket}
                type="button"
                disabled={!openWindow || submitting !== null}
                onClick={() => void handlePick(bucket)}
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2.5 text-sm font-semibold text-white transition hover:border-emerald-400 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                {submitting === bucket ? 'Saving...' : `${bucket} runs`}
              </button>
            ))}
          </div>
        )}

        {feedback && (
          <p
            role="status"
            className={`mt-3 text-xs ${
              feedback.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
          Your Picks
        </h3>
        {loading ? (
          <div className="mt-2 h-16 animate-pulse rounded-lg bg-slate-900" />
        ) : predictions.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">No predictions placed yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-800/70">
            {predictions.slice(0, 10).map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2 text-xs">
                <span className="text-slate-300">
                  Inn {p.innings} · Over {p.over}{' '}
                  <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 font-medium text-slate-200">
                    {p.bucket}
                  </span>
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    p.status === 'VOIDED'
                      ? 'text-slate-500'
                      : p.status === 'OPEN'
                        ? 'text-amber-300'
                        : p.points > 0
                          ? 'text-emerald-300'
                          : 'text-slate-400'
                  }`}
                >
                  {p.status === 'OPEN'
                    ? 'Pending'
                    : p.status === 'VOIDED'
                      ? 'Voided'
                      : `+${p.points} pts`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
