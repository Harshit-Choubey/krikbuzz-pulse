import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  BallFacts,
  ChatMessageDTO,
  LeaderboardEntry,
  PredictionBucket,
  ScoreSnapshot,
  WsServerEvent,
} from '@krikbuzz-pulse/shared';
import { AskMatch } from './components/AskMatch.js';
import { BallFeed } from './components/BallFeed.js';
import { ChatPanel } from './components/ChatPanel.js';
import { Leaderboard } from './components/Leaderboard.js';
import { PredictionCard, type MyPrediction } from './components/PredictionCard.js';
import { Scoreboard } from './components/Scoreboard.js';
import { useAuth } from './hooks/useAuth.js';
import { useMatchSocket } from './hooks/useMatchSocket.js';
import { ApiClientError, apiFetch } from './lib/api.js';

type TabId = 'live' | 'scorecard' | 'predict' | 'leaderboard' | 'chat' | 'ask';

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'live', label: 'Live' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predict', label: 'Predict' },
  { id: 'leaderboard', label: 'Board' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
];

interface ScorecardPayload {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  overs: string;
  extras: { wides: number; noBalls: number; byes: number; legByes: number; total: number };
  batters: Array<{
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    dismissal: string;
  }>;
  bowlers: Array<{
    name: string;
    overs: string;
    runs: number;
    wickets: number;
    economy: number;
  }>;
}

interface MatchDetailsResponse {
  match: ScoreSnapshot;
  homeTeam: string;
  awayTeam: string;
  scorecard: { innings1: ScorecardPayload; innings2: ScorecardPayload };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function App() {
  const matchId = 'demo';
  const auth = useAuth();

  const [activeTab, setActiveTab] = useState<TabId>('live');
  const [score, setScore] = useState<ScoreSnapshot | null>(null);
  const [homeTeam, setHomeTeam] = useState('IND');
  const [awayTeam, setAwayTeam] = useState('AUS');
  const [scorecard, setScorecard] = useState<MatchDetailsResponse['scorecard'] | null>(null);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [balls, setBalls] = useState<BallFacts[]>([]);
  const [initialSeq, setInitialSeq] = useState(0);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [predictions, setPredictions] = useState<MyPrediction[]>([]);
  const [loadingPreds, setLoadingPreds] = useState(false);

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessageDTO[]>([]);
  const [loadingChat, setLoadingChat] = useState(false);

  const [summaryBanner, setSummaryBanner] = useState<{
    innings: number;
    summary: string;
    highlights: string[];
  } | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);

  const refreshMatchDetails = useCallback(async () => {
    const details = await apiFetch<MatchDetailsResponse>(`/matches/${matchId}`);
    setScore(details.match);
    setHomeTeam(details.homeTeam);
    setAwayTeam(details.awayTeam);
    setScorecard(details.scorecard);
    setOfflineSavedAt(null);
    try {
      localStorage.setItem(
        'krikbuzz_pulse_offline_scorecard',
        JSON.stringify({ ...details, savedAt: new Date().toISOString() }),
      );
    } catch {
      // ignore storage quota
    }
    return details;
  }, [matchId]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setLoadingFeed(true);
        const [details, ballsRes, boardRes, chatRes] = await Promise.all([
          refreshMatchDetails(),
          apiFetch<{ balls: BallFacts[] }>(`/matches/${matchId}/balls?since=0`),
          apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/matches/${matchId}/leaderboard`),
          apiFetch<{ messages: ChatMessageDTO[] }>(`/matches/${matchId}/chat`),
        ]);
        if (!active) return;
        const sorted = [...ballsRes.balls].sort((a, b) => b.seq - a.seq).slice(0, 80);
        setBalls(sorted);
        setInitialSeq(details.match.lastSeq);
        setLeaderboard(boardRes.leaderboard);
        setChatMessages(chatRes.messages);
        setFeedError(null);
      } catch (err) {
        if (!active) return;
        try {
          const cached = localStorage.getItem('krikbuzz_pulse_offline_scorecard');
          if (cached) {
            const parsed = JSON.parse(cached) as MatchDetailsResponse & { savedAt: string };
            setScore(parsed.match);
            setHomeTeam(parsed.homeTeam);
            setAwayTeam(parsed.awayTeam);
            setScorecard(parsed.scorecard);
            setOfflineSavedAt(parsed.savedAt);
            setFeedError(null);
            return;
          }
        } catch {
          // ignore
        }
        setFeedError(err instanceof Error ? err.message : 'Failed to load match');
      } finally {
        if (active) setLoadingFeed(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [matchId, refreshMatchDetails]);

  useEffect(() => {
    apiFetch<{ enabled: boolean; publicKey: string | null }>('/push/vapid-public-key')
      .then((res) => {
        if (res.enabled && res.publicKey) {
          setVapidPublicKey(res.publicKey);
        }
      })
      .catch(() => {});
  }, []);

  const handleEnableWicketPush = async () => {
    if (!vapidPublicKey || !auth.token || !('serviceWorker' in navigator)) return;
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;
    await apiFetch('/push/subscribe', {
      method: 'POST',
      token: auth.token,
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
    setPushSubscribed(true);
  };

  useEffect(() => {
    if (!auth.token) {
      setPredictions([]);
      return;
    }
    setLoadingPreds(true);
    apiFetch<{ predictions: MyPrediction[] }>(`/matches/${matchId}/predictions/me`, {
      token: auth.token,
    })
      .then((res) => setPredictions(res.predictions))
      .catch(() => {})
      .finally(() => setLoadingPreds(false));
  }, [auth.token, matchId]);

  const handleWsEvent = useCallback(
    (event: WsServerEvent) => {
      switch (event.type) {
        case 'ball': {
          setScore(event.score);
          setBalls((prev) => {
            if (prev.some((b) => b.seq === event.ball.seq)) return prev;
            return [event.ball, ...prev].slice(0, 80);
          });
          break;
        }
        case 'commentary': {
          // Patch commentary in place without reordering or layout shift
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === event.ballSeq ? { ...b, commentary: event.text } : b,
            ),
          );
          break;
        }
        case 'leaderboard': {
          setLeaderboard(event.entries);
          if (auth.token) {
            apiFetch<{ predictions: MyPrediction[] }>(`/matches/${matchId}/predictions/me`, {
              token: auth.token,
            })
              .then((res) => setPredictions(res.predictions))
              .catch(() => {});
          }
          break;
        }
        case 'chat': {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === event.message.id)) return prev;
            return [...prev, event.message].slice(-60);
          });
          break;
        }
        case 'summary': {
          setSummaryBanner({
            innings: event.innings,
            summary: event.summary,
            highlights: event.highlights,
          });
          break;
        }
      }
    },
    [auth.token, matchId],
  );

  const socket = useMatchSocket({
    matchId,
    initialSeq,
    onEvent: handleWsEvent,
  });

  useEffect(() => {
    if (activeTab === 'scorecard') {
      void refreshMatchDetails();
    } else if (activeTab === 'leaderboard') {
      setLoadingBoard(true);
      apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/matches/${matchId}/leaderboard`)
        .then((res) => {
          setLeaderboard(res.leaderboard);
          setBoardError(null);
        })
        .catch((err) => setBoardError(err instanceof Error ? err.message : 'Failed'))
        .finally(() => setLoadingBoard(false));
    } else if (activeTab === 'chat') {
      setLoadingChat(true);
      apiFetch<{ messages: ChatMessageDTO[] }>(`/matches/${matchId}/chat`)
        .then((res) => setChatMessages(res.messages))
        .catch(() => {})
        .finally(() => setLoadingChat(false));
    }
  }, [activeTab, matchId, refreshMatchDetails]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      if (authMode === 'login') {
        await auth.login(email, password);
      } else {
        await auth.signup(email, password, name);
      }
      setAuthModalOpen(false);
    } catch (err) {
      setAuthError(err instanceof ApiClientError ? err.message : 'Authentication failed');
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      const next = TABS[(idx + 1) % TABS.length]!;
      setActiveTab(next.id);
    } else if (e.key === 'ArrowLeft') {
      const prev = TABS[(idx - 1 + TABS.length) % TABS.length]!;
      setActiveTab(prev.id);
    }
  };

  const triggerSimulate = async (outcome?: '6' | 'WICKET') => {
    if (!auth.token) return;
    await apiFetch(`/matches/${matchId}/simulate`, {
      method: 'POST',
      token: auth.token,
      body: JSON.stringify(outcome ? { outcome } : {}),
    });
  };

  const currentOverNo = score ? Math.floor(score.legalBalls / 6) + 1 : 1;
  const thisOverBalls = score
    ? [...balls]
        .filter(
          (b) =>
            b.gameNo === score.gameNo &&
            b.innings === score.innings &&
            b.overNo === currentOverNo,
        )
        .sort((a, b) => a.seq - b.seq)
    : [];

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-950 text-slate-100">
      <header className="border-b border-slate-900 bg-slate-950">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500 text-xs font-black text-slate-950">
              KP
            </span>
            <h1 className="text-sm font-bold tracking-tight text-white">Krikbuzz Pulse</h1>
          </div>

          {auth.user ? (
            <div className="flex items-center gap-2 text-xs">
              {vapidPublicKey && 'PushManager' in window && (
                <button
                  type="button"
                  disabled={pushSubscribed}
                  onClick={() => void handleEnableWicketPush()}
                  className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60"
                >
                  {pushSubscribed ? 'Alerts On' : 'Wicket Alerts'}
                </button>
              )}
              <span className="max-w-28 truncate text-slate-300">
                {auth.user.name}
                {auth.user.role === 'admin' && (
                  <span className="ml-1 rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
                    ADMIN
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={auth.logout}
                className="rounded-md border border-slate-800 px-2 py-1 text-slate-400 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      <Scoreboard
        score={score}
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        latestBall={balls[0] ?? null}
        thisOverBalls={thisOverBalls}
        socketStatus={socket.status}
        simulatedOffline={socket.simulatedOffline}
        onToggleOffline={() => socket.setSimulatedOffline(!socket.simulatedOffline)}
      />

      <main className="mx-auto max-w-3xl space-y-3 px-3 py-3">
        {socket.caughtUpCount !== null && (
          <div
            role="status"
            className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200"
          >
            <span>Caught up {socket.caughtUpCount} missed balls seamlessly.</span>
            <button
              type="button"
              onClick={socket.clearCaughtUp}
              className="font-semibold text-emerald-300 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {summaryBanner && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-100">
            <div className="flex items-center justify-between font-semibold text-sky-300">
              <span>Innings {summaryBanner.innings} Summary</span>
              <button type="button" onClick={() => setSummaryBanner(null)} className="underline">
                Close
              </button>
            </div>
            <p className="mt-1">{summaryBanner.summary}</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-sky-200/90">
              {summaryBanner.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
        )}

        {auth.user?.role === 'admin' && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs">
            <span className="font-semibold text-amber-300">Admin Controls:</span>
            <button
              type="button"
              onClick={() => void triggerSimulate()}
              className="rounded-md bg-amber-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-400"
            >
              Bowl Ball
            </button>
            <button
              type="button"
              onClick={() => void triggerSimulate('6')}
              className="rounded-md border border-amber-500/40 bg-slate-900 px-2.5 py-1 font-semibold text-amber-200 hover:bg-slate-800"
            >
              Force Six
            </button>
            <button
              type="button"
              onClick={() => void triggerSimulate('WICKET')}
              className="rounded-md border border-rose-500/40 bg-slate-900 px-2.5 py-1 font-semibold text-rose-300 hover:bg-slate-800"
            >
              Force Wicket
            </button>
          </div>
        )}

        {/* Accessible Tab Bar */}
        <div
          role="tablist"
          aria-label="Match sections"
          className="grid grid-cols-6 gap-1 rounded-xl border border-slate-800 bg-slate-900/70 p-1"
        >
          {TABS.map((t, idx) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(t.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`rounded-lg px-1 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                  selected
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Active Panel */}
        <section role="tabpanel" aria-label={activeTab} className="pb-8">
          {activeTab === 'live' && (
            <BallFeed balls={balls} loading={loadingFeed} error={feedError} />
          )}

          {activeTab === 'scorecard' && scorecard && (
            <div className="space-y-4">
              {offlineSavedAt && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  Last updated {new Date(offlineSavedAt).toLocaleTimeString()} — Offline cached scorecard
                </div>
              )}
              {[scorecard.innings1, scorecard.innings2].map((inn) => (
                <div
                  key={inn.innings}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"
                >
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-sm font-semibold">
                    <span>Innings {inn.innings}</span>
                    <span className="tabular-nums text-emerald-300">
                      {inn.runs}/{inn.wickets} ({inn.overs} ov)
                    </span>
                  </div>
                  {inn.batters.length === 0 ? (
                    <p className="py-3 text-xs text-slate-400">Innings not started yet.</p>
                  ) : (
                    <div className="mt-2 space-y-3 text-xs">
                      <div className="space-y-1">
                        {inn.batters.map((b) => (
                          <div key={b.name} className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium text-slate-200">{b.name}</span>
                              <span className="ml-1.5 text-slate-500">{b.dismissal}</span>
                            </div>
                            <span className="shrink-0 tabular-nums text-slate-200">
                              <strong>{b.runs}</strong> ({b.balls})
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="border-t border-slate-800/80 pt-2 text-slate-400">
                        Extras: {inn.extras.total} (W {inn.extras.wides}, NB {inn.extras.noBalls}, B{' '}
                        {inn.extras.byes}, LB {inn.extras.legByes})
                      </div>

                      {inn.bowlers.length > 0 && (
                        <div className="border-t border-slate-800/80 pt-2">
                          <div className="mb-1 grid grid-cols-12 text-[11px] font-semibold text-slate-500">
                            <span className="col-span-5">Bowler</span>
                            <span className="col-span-2 text-right">O</span>
                            <span className="col-span-2 text-right">R</span>
                            <span className="col-span-1 text-right">W</span>
                            <span className="col-span-2 text-right">Econ</span>
                          </div>
                          <div className="space-y-1">
                            {inn.bowlers.map((bw) => (
                              <div
                                key={bw.name}
                                className="grid grid-cols-12 items-center text-xs tabular-nums"
                              >
                                <span className="col-span-5 truncate font-medium text-slate-200">
                                  {bw.name}
                                </span>
                                <span className="col-span-2 text-right text-slate-300">
                                  {bw.overs}
                                </span>
                                <span className="col-span-2 text-right text-slate-300">
                                  {bw.runs}
                                </span>
                                <span className="col-span-1 text-right font-semibold text-emerald-300">
                                  {bw.wickets}
                                </span>
                                <span className="col-span-2 text-right text-slate-400">
                                  {bw.economy.toFixed(1)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {activeTab === 'predict' && (
            <PredictionCard
              score={score}
              predictions={predictions}
              isAuthenticated={Boolean(auth.token)}
              loading={loadingPreds}
              onOpenAuth={() => setAuthModalOpen(true)}
              onSubmit={async (innings: 1 | 2, over: number, bucket: PredictionBucket) => {
                const res = await apiFetch<{ prediction: MyPrediction }>(
                  `/matches/${matchId}/predictions`,
                  {
                    method: 'POST',
                    token: auth.token,
                    body: JSON.stringify({ innings, over, bucket }),
                  },
                );
                setPredictions((prev) => [res.prediction, ...prev]);
              }}
            />
          )}

          {activeTab === 'leaderboard' && (
            <Leaderboard
              entries={leaderboard}
              currentUserId={auth.user?.id}
              loading={loadingBoard}
              error={boardError}
            />
          )}

          {activeTab === 'chat' && (
            <ChatPanel
              messages={chatMessages}
              isAuthenticated={Boolean(auth.token)}
              loading={loadingChat}
              onOpenAuth={() => setAuthModalOpen(true)}
              onSend={async (text) => {
                await apiFetch(`/matches/${matchId}/chat`, {
                  method: 'POST',
                  token: auth.token,
                  body: JSON.stringify({ text }),
                });
              }}
            />
          )}

          {activeTab === 'ask' && (
            <AskMatch
              isAuthenticated={Boolean(auth.token)}
              onOpenAuth={() => setAuthModalOpen(true)}
              onAsk={async (question) => {
                const res = await apiFetch<{ answer: string }>(`/matches/${matchId}/ask`, {
                  method: 'POST',
                  token: auth.token,
                  body: JSON.stringify({ question }),
                });
                return res.answer;
              }}
            />
          )}
        </section>
      </main>

      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="auth-dialog-title" className="text-base font-bold text-white">
                {authMode === 'login' ? 'Sign in to Krikbuzz Pulse' : 'Create Fan Account'}
              </h2>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="mt-4 space-y-3">
              {authMode === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs text-slate-400">
                    Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs text-slate-400">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs text-slate-400">
                  Password
                </label>
                <div className="relative mt-1">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pr-10 pl-3 text-sm text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
                  >
                    {showPassword ? (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        className="h-4 w-4"
                      >
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        className="h-4 w-4"
                      >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {authMode === 'login' && (
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEmail('fan@krikbuzz.pulse');
                      setPassword('FanPass123!');
                      setAuthError(null);
                    }}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-400"
                  >
                    Fill Fan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail('admin@krikbuzz.pulse');
                      setPassword('ChangeMe123!');
                      setAuthError(null);
                    }}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:border-amber-400"
                  >
                    Fill Admin
                  </button>
                </div>
              )}

              {authError && (
                <p role="alert" className="text-xs text-rose-300">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={auth.loading}
                className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {auth.loading ? 'Please wait...' : authMode === 'login' ? 'Sign in' : 'Sign up'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setAuthMode(authMode === 'login' ? 'signup' : 'login');
              }}
              className="mt-3 w-full text-center text-xs text-slate-400 hover:text-white"
            >
              {authMode === 'login'
                ? 'Need an account? Sign up'
                : 'Already have an account? Sign in'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

