import type { LeaderboardEntry } from '@krikbuzz-pulse/shared';

interface LeaderboardProps {
  entries: LeaderboardEntry[];
  currentUserId?: string;
  loading: boolean;
  error: string | null;
}

export function Leaderboard({ entries, currentUserId, loading, error }: LeaderboardProps) {
  if (loading) {
    return <div className="h-40 animate-pulse rounded-xl bg-slate-900" />;
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
        {error}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
        No points scored yet. Predict the next over to top the board!
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
      <ul className="divide-y divide-slate-800/80" aria-label="Prediction leaderboard">
        {entries.map((entry) => {
          const isMe = currentUserId === entry.userId;
          return (
            <li
              key={entry.userId}
              className={`flex items-center justify-between px-4 py-3 text-sm ${
                isMe ? 'bg-emerald-500/10' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="w-6 text-xs font-bold text-slate-400 tabular-nums">
                  #{entry.rank}
                </span>
                <span className="truncate font-medium text-slate-200">
                  {entry.name}
                  {isMe && <span className="ml-1.5 text-xs text-emerald-300">(You)</span>}
                </span>
              </div>
              <span className="shrink-0 font-bold text-emerald-300 tabular-nums">
                {entry.points} pts
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
