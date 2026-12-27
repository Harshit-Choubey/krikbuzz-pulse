import { useEffect, useState, type FormEvent } from 'react';
import type { ChatMessageDTO } from '@krikbuzz-pulse/shared';
import { ApiClientError } from '../lib/api.js';

interface ChatPanelProps {
  messages: ChatMessageDTO[];
  isAuthenticated: boolean;
  loading: boolean;
  onSend: (text: string) => Promise<void>;
  onOpenAuth: () => void;
}

export function ChatPanel({
  messages,
  isAuthenticated,
  loading,
  onSend,
  onOpenAuth,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(0);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const id = window.setInterval(() => {
      setCooldownSec((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownSec]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || cooldownSec > 0) return;

    setError(null);
    setSending(true);
    try {
      await onSend(trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 429) {
          const wait = err.retryAfterSec ?? 10;
          setCooldownSec(wait);
          setError(`Slow down! Rate limit reached (5 msgs / 10s). Retry in ${wait}s.`);
        } else if (err.status === 422) {
          setError('Message blocked by moderation policy (abusive or offensive language).');
        } else if (err.status === 401) {
          setError('Please sign in to send chat messages.');
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="max-h-80 min-h-48 space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        {loading ? (
          <div className="h-24 animate-pulse rounded-lg bg-slate-900" />
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">
            No chat messages yet. Say hello!
          </p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-lg bg-slate-950/60 px-3 py-2 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-emerald-300">{m.name}</span>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <p className="mt-0.5 break-words text-slate-200">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {!isAuthenticated ? (
        <button
          type="button"
          onClick={onOpenAuth}
          className="w-full rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Sign in to Join Chat
        </button>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2">
          <label htmlFor="chat-input" className="sr-only">
            Fan chat message
          </label>
          <div className="flex gap-2">
            <input
              id="chat-input"
              type="text"
              maxLength={280}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                cooldownSec > 0
                  ? `Rate limited — wait ${cooldownSec}s...`
                  : 'Cheer on the match (max 280 chars)...'
              }
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
            />
            <button
              type="submit"
              disabled={sending || cooldownSec > 0 || text.trim().length === 0}
              className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              {cooldownSec > 0 ? `${cooldownSec}s` : sending ? '...' : 'Send'}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-rose-300">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

