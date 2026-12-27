import { useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiClientError } from '../lib/api.js';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface AskMatchProps {
  isAuthenticated: boolean;
  onAsk: (question: string) => Promise<string>;
  onOpenAuth: () => void;
}

const SAMPLE_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'What is the required run rate?',
  'How many extras so far?',
];

export function AskMatch({ isAuthenticated, onAsk, onOpenAuth }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const SpeechCtor = useMemo(() => getSpeechRecognitionCtor(), []);

  const toggleVoice = () => {
    if (!SpeechCtor) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const rec = new SpeechCtor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        // Put transcript in input so user can verify/edit before submitting
        setQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);

    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || asking) return;
    setError(null);
    setAsking(true);
    try {
      const res = await onAsk(trimmed);
      setAnswer(res);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.status === 401 ? 'Please sign in to ask match questions.' : err.message);
      } else {
        setError('Could not fetch answer.');
      }
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div>
        <h2 className="text-sm font-semibold text-white">Ask the Match</h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Answers are grounded strictly in live stored match stats.
        </p>
      </div>

      {!isAuthenticated ? (
        <button
          type="button"
          onClick={onOpenAuth}
          className="w-full rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Sign in to Ask
        </button>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setQuestion(q);
                  void submitQuestion(q);
                }}
                className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-300 transition hover:border-emerald-400 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                {q}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex gap-2">
            <label htmlFor="ask-input" className="sr-only">
              Ask a question about the match
            </label>
            <input
              id="ask-input"
              type="text"
              maxLength={300}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Who is the top scorer?"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
            />
            {SpeechCtor && (
              <button
                type="button"
                onClick={toggleVoice}
                aria-label={listening ? 'Stop voice input' : 'Speak question'}
                className={`shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                  listening
                    ? 'border-rose-500 bg-rose-500/20 text-rose-200 animate-pulse'
                    : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-slate-500'
                }`}
              >
                {listening ? 'Stop' : 'Mic'}
              </button>
            )}
            <button
              type="submit"
              disabled={asking || question.trim().length < 2}
              className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              {asking ? '...' : 'Ask'}
            </button>
          </form>
        </>
      )}

      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}

      {answer && (
        <div
          role="status"
          className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-100"
        >
          {answer}
        </div>
      )}
    </div>
  );
}
