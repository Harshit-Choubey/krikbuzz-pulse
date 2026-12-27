import { useCallback, useEffect, useRef, useState } from 'react';
import type { WsServerEvent } from '@krikbuzz-pulse/shared';

export type SocketStatus = 'connecting' | 'replaying' | 'live' | 'offline';

export interface UseMatchSocketOptions {
  matchId: string;
  wsBaseUrl?: string;
  initialSeq?: number;
  onEvent: (event: WsServerEvent) => void;
}

export interface UseMatchSocketResult {
  status: SocketStatus;
  lastSeq: number;
  caughtUpCount: number | null;
  simulatedOffline: boolean;
  setSimulatedOffline: (offline: boolean) => void;
  clearCaughtUp: () => void;
}

export function useMatchSocket({
  matchId,
  wsBaseUrl,
  initialSeq = 0,
  onEvent,
}: UseMatchSocketOptions): UseMatchSocketResult {
  const [status, setStatus] = useState<SocketStatus>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(initialSeq);
  const [caughtUpCount, setCaughtUpCount] = useState<number | null>(null);
  const [simulatedOffline, setSimulatedOffline] = useState(false);

  const lastSeqRef = useRef<number>(initialSeq);
  const attemptRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const clearCaughtUp = useCallback(() => setCaughtUpCount(null), []);

  useEffect(() => {
    lastSeqRef.current = initialSeq;
    setLastSeq(initialSeq);
  }, [matchId, initialSeq]);

  useEffect(() => {
    if (simulatedOffline) {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      wsRef.current?.close(1000, 'Simulated offline');
      wsRef.current = null;
      setStatus('offline');
      return;
    }

    let disposed = false;

    const buildUrl = (): string => {
      const envWs = (import.meta.env.VITE_WS_URL ?? '').replace(/\/+$/, '');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const rawBase = wsBaseUrl ?? (envWs || `${proto}//${window.location.host}`);
      const wsEndpoint = rawBase.endsWith('/ws') ? rawBase : `${rawBase}/ws`;
      const sincePart = lastSeqRef.current > 0 ? `&since=${lastSeqRef.current}` : '';
      return `${wsEndpoint}?matchId=${encodeURIComponent(matchId)}${sincePart}`;
    };

    const connect = (): void => {
      if (disposed) return;
      setStatus(lastSeqRef.current > 0 ? 'replaying' : 'connecting');

      const ws = new WebSocket(buildUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        attemptRef.current = 0;
        if (lastSeqRef.current === 0) {
          setStatus('live');
        }
      };

      ws.onmessage = (msg) => {
        let event: WsServerEvent;
        try {
          event = JSON.parse(String(msg.data)) as WsServerEvent;
        } catch {
          return;
        }

        if (event.type === 'ball') {
          if (event.seq <= lastSeqRef.current) return;
          lastSeqRef.current = event.seq;
          setLastSeq(event.seq);
        } else if (event.type === 'replay_complete') {
          setStatus('live');
          if (event.replayedCount > 0) {
            setCaughtUpCount(event.replayedCount);
          }
        }

        onEventRef.current(event);
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (disposed) return;
        setStatus('offline');

        const exp = Math.min(15_000, 500 * Math.pow(2, attemptRef.current));
        const jitter = Math.floor(Math.random() * 400);
        attemptRef.current += 1;

        retryTimerRef.current = window.setTimeout(connect, exp + jitter);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const handleWake = (): void => {
      if (disposed) return;
      if (document.visibilityState === 'visible' && !wsRef.current) {
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        attemptRef.current = 0;
        connect();
      }
    };

    connect();
    window.addEventListener('online', handleWake);
    document.addEventListener('visibilitychange', handleWake);

    return () => {
      disposed = true;
      window.removeEventListener('online', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      wsRef.current?.close(1000, 'Component unmount');
      wsRef.current = null;
    };
  }, [matchId, wsBaseUrl, simulatedOffline]);

  return {
    status,
    lastSeq,
    caughtUpCount,
    simulatedOffline,
    setSimulatedOffline,
    clearCaughtUp,
  };
}

