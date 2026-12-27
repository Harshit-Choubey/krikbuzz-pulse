import type { BallFacts, ScoreSnapshot } from '@krikbuzz-pulse/shared';
import type { SocketStatus } from '../hooks/useMatchSocket.js';

interface ScoreboardProps {
  score: ScoreSnapshot | null;
  homeTeam: string;
  awayTeam: string;
  latestBall: BallFacts | null;
  thisOverBalls: BallFacts[];
  socketStatus: SocketStatus;
  simulatedOffline: boolean;
  onToggleOffline: () => void;
}

function getMiniBallBadge(ball: BallFacts): { label: string; cls: string } {
  if (ball.wicketType) return { label: 'W', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  if (ball.extraType === 'WIDE') return { label: 'WD', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  if (ball.extraType === 'NO_BALL') return { label: 'NB', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  if (ball.runsBatter === 6) return { label: '6', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
  if (ball.runsBatter === 4) return { label: '4', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
  return {
    label: String(ball.runsBatter + ball.extraRuns),
    cls: 'bg-slate-800 text-slate-200 border-slate-700',
  };
}

function buildAnnouncement(
  score: ScoreSnapshot | null,
  battingTeam: string,
  latestBall: BallFacts | null,
): string {
  if (!score) return 'Loading match score';
  const base = `${battingTeam} ${score.runs} for ${score.wickets} after ${score.oversDisplay} overs`;
  if (!latestBall) return base;
  if (latestBall.wicketType) return `Wicket! ${base}`;
  const runs = latestBall.runsBatter + latestBall.extraRuns;
  return `${runs} run${runs === 1 ? '' : 's'}, ${base}`;
}

export function Scoreboard({
  score,
  homeTeam,
  awayTeam,
  latestBall,
  thisOverBalls,
  socketStatus,
  simulatedOffline,
  onToggleOffline,
}: ScoreboardProps) {
  const battingTeam = score?.innings === 2 ? awayTeam : homeTeam;
  const bowlingTeam = score?.innings === 2 ? homeTeam : awayTeam;

  const pillStyles: Record<SocketStatus, string> = {
    live: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    replaying: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    connecting: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    offline: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };

  const pillLabel: Record<SocketStatus, string> = {
    live: 'Live',
    replaying: 'Catching up',
    connecting: 'Connecting',
    offline: 'Offline',
  };

  const winHome = score?.winProbabilityHome ?? 50;

  return (
    <section
      aria-label="Live scoreboard"
      className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/95 backdrop-blur-md"
    >
      {/* Dedicated screen-reader announcement region */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {buildAnnouncement(score, battingTeam, latestBall)}
      </div>

      <div className="mx-auto max-w-3xl px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-xs font-semibold tracking-wider text-slate-400 uppercase">
              {homeTeam} vs {awayTeam} · Game {score?.gameNo ?? 1} · Inn {score?.innings ?? 1}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${pillStyles[socketStatus]}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  socketStatus === 'live'
                    ? 'bg-emerald-400 animate-pulse'
                    : socketStatus === 'offline'
                      ? 'bg-rose-400'
                      : 'bg-amber-400'
                }`}
              />
              {pillLabel[socketStatus]}
            </span>

            <button
              type="button"
              onClick={onToggleOffline}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              {simulatedOffline ? 'Reconnect' : 'Go Offline'}
            </button>
          </div>
        </div>

        {!score ? (
          <div className="mt-2 h-14 animate-pulse rounded-lg bg-slate-900" />
        ) : (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div className="flex items-baseline gap-2.5">
                <span className="text-lg font-bold text-slate-200">{battingTeam}</span>
                <span className="text-3xl font-extrabold tracking-tight text-white tabular-nums">
                  {score.runs}/{score.wickets}
                </span>
                <span className="text-sm font-medium text-slate-400 tabular-nums">
                  ({score.oversDisplay} ov)
                </span>
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-300 tabular-nums">
                <span>CRR {score.runRate.toFixed(2)}</span>
                {score.target !== null && (
                  <>
                    <span>Target {score.target}</span>
                    {score.requiredRunRate !== null && (
                      <span className="text-amber-300">
                        RRR {score.requiredRunRate.toFixed(2)}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <div className="truncate">
                <span className="font-semibold text-emerald-300">{score.striker}*</span>
                <span className="mx-1.5 text-slate-600">·</span>
                <span>{score.nonStriker}</span>
              </div>
              <div className="truncate">
                <span className="text-slate-500">{bowlingTeam}: </span>
                <span className="font-medium text-slate-200">{score.bowler}</span>
              </div>
            </div>

            {thisOverBalls.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
                <span className="shrink-0 text-[11px] font-medium text-slate-500">
                  This Over:
                </span>
                <div className="flex items-center gap-1">
                  {thisOverBalls.map((b) => {
                    const mini = getMiniBallBadge(b);
                    return (
                      <span
                        key={b.seq}
                        className={`inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 text-[10px] font-bold tabular-nums ${mini.cls}`}
                      >
                        {mini.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Win probability bar */}
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-medium text-slate-400 tabular-nums">
                <span>
                  {homeTeam} {winHome}%
                </span>
                <span>
                  {awayTeam} {100 - winHome}%
                </span>
              </div>
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
                role="progressbar"
                aria-valuenow={winHome}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Home team win probability"
              >
                <div
                  className="bg-emerald-500 transition-all duration-300"
                  style={{ width: `${winHome}%` }}
                />
                <div
                  className="bg-amber-500 transition-all duration-300"
                  style={{ width: `${100 - winHome}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

