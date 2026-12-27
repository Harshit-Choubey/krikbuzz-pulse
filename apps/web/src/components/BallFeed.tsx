import type { BallFacts } from '@krikbuzz-pulse/shared';

interface BallFeedProps {
  balls: BallFacts[];
  loading: boolean;
  error: string | null;
}

function getOutcomeBadge(ball: BallFacts): { label: string; cls: string } {
  if (ball.wicketType) {
    return { label: 'W', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  }
  if (ball.extraType === 'WIDE') {
    return { label: 'WD', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  }
  if (ball.extraType === 'NO_BALL') {
    return { label: 'NB', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  }
  if (ball.runsBatter === 6) {
    return { label: '6', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
  }
  if (ball.runsBatter === 4) {
    return { label: '4', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
  }
  const total = ball.runsBatter + ball.extraRuns;
  return {
    label: String(total),
    cls: 'bg-slate-800 text-slate-200 border-slate-700',
  };
}

export function BallFeed({ balls, loading, error }: BallFeedProps) {
  if (loading) {
    return (
      <div className="space-y-2.5">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-900" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
        {error}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
        Waiting for the first delivery...
      </div>
    );
  }

  return (
    <ul className="space-y-2.5" aria-label="Ball by ball feed">
      {balls.map((ball) => {
        const badge = getOutcomeBadge(ball);
        const overLabel = `${ball.overNo - 1}.${ball.ballInOver}`;
        return (
          <li
            key={ball.seq}
            className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-slate-900/60 p-3"
          >
            <div className="flex shrink-0 flex-col items-center gap-1">
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-lg border text-xs font-bold tabular-nums ${badge.cls}`}
              >
                {badge.label}
              </span>
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                {overLabel}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span className="truncate font-medium text-slate-300">
                  {ball.bowler} to {ball.striker}
                </span>
                <span className="shrink-0 text-[11px] text-slate-600 tabular-nums">
                  #{ball.seq}
                </span>
              </div>
              <p className="mt-1 text-sm leading-snug text-slate-200">{ball.commentary}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
