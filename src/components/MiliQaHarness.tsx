'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CircleDot, ExternalLink, Eye, EyeOff, Play, RotateCcw, Square, XCircle } from 'lucide-react';
import { MiliMessage, ToolCallIndicator } from './MiliMessage';
import type { ChatMessage, ChatVisualization, GroundingSource, MiliTheme, StreamChunk } from '../types';

type QASport = 'NBA' | 'Soccer' | 'Coverage';
type QAFilter = 'All' | QASport;
type QARating = 'untested' | 'pass' | 'fail';
type QARunState = 'idle' | 'running' | 'complete' | 'error';

interface QACase {
  id: string;
  sport: QASport;
  title: string;
  prompt: string;
  expected: string;
  checks: string[];
}

interface QAResult {
  runState: QARunState;
  rating: QARating;
  response: ChatMessage;
  tools: Array<{ name: string; displayName: string; done: boolean }>;
  error: string | null;
  warning: string | null;
  latencyMs: number | null;
  lastRunAt: string | null;
  runCount: number;
  notes: string;
}

const RESULTS_STORAGE_KEY = 'mili-qa-results-v1';
const TOKEN_STORAGE_KEY = 'mili-qa-bearer-token-v1';

const QA_THEME: MiliTheme = {
  bg: 'var(--bg)',
  bgSecondary: 'var(--bg-secondary)',
  bgTertiary: 'var(--bg-tertiary)',
  text: 'var(--text)',
  textSecondary: 'var(--text-secondary)',
  accent: 'var(--accent)',
  gold: 'var(--gold)',
  border: 'var(--border)',
};

const QA_CASES: QACase[] = [
  {
    id: 'nba-shot-profile-sga',
    sport: 'NBA',
    title: 'SGA shot profile',
    prompt: "Show me SGA's shot profile with charts.",
    expected: 'Should return a real shot-diet answer for Shai Gilgeous-Alexander with multiple zone visuals.',
    checks: [
      'References actual shot profile concepts like rim, paint, mid-range, or threes.',
      'Renders at least two charts.',
      'Response feels specific to SGA, not like a generic player template.',
    ],
  },
  {
    id: 'nba-compare-sga-luka',
    sport: 'NBA',
    title: 'SGA vs Luka scoring compare',
    prompt: 'Compare SGA and Luka as scorers with visuals.',
    expected: 'Should compare both players directly and render a comparison chart or radar.',
    checks: [
      'Mentions both players clearly.',
      'Shows at least one comparison chart.',
      'Uses analyst language around scoring profile, efficiency, or volume.',
    ],
  },
  {
    id: 'nba-thunder-dashboard',
    sport: 'NBA',
    title: 'Thunder dashboard',
    prompt: 'Give me the Thunder team dashboard.',
    expected: 'Should return a team-level dashboard with visuals, not just standings text.',
    checks: [
      'Includes a dashboard-style summary of the Thunder.',
      'Renders charts or a radial profile.',
      'Uses team ratings, efficiency, or environment context.',
    ],
  },
  {
    id: 'nba-rankings-context',
    sport: 'NBA',
    title: 'Thunder rankings context',
    prompt: 'Why are the Thunder ranked where they are? Use team ratings and show charts.',
    expected: 'Should explain ranking using net rating, offense, defense, or pace with visuals.',
    checks: [
      'Explains why the rank exists instead of only listing the rank.',
      'Uses advanced team metrics.',
      'Shows at least one chart.',
    ],
  },
  {
    id: 'soccer-arsenal-process',
    sport: 'Soccer',
    title: 'Arsenal process profile',
    prompt: 'Give me Arsenal\'s team process profile in the Premier League with charts.',
    expected: 'Should return league-relative Arsenal process context with charts.',
    checks: [
      'Mentions xG, xGA, xPTS, PPDA, or similar process metrics.',
      'Renders at least one process-oriented chart.',
      'Feels specific to Arsenal and the Premier League.',
    ],
  },
  {
    id: 'soccer-arsenal-xpts',
    sport: 'Soccer',
    title: 'Arsenal xPTS over/underperformance',
    prompt: 'Is Arsenal overperforming or underperforming xPTS? Show me the process vs results view.',
    expected: 'Should answer the regression/luck question directly and show process-vs-results context.',
    checks: [
      'Directly answers overperforming or underperforming.',
      'Shows process vs results logic or charting.',
      'Uses actual underlying metrics instead of vibes.',
    ],
  },
  {
    id: 'soccer-arsenal-bournemouth-xg',
    sport: 'Soccer',
    title: 'Arsenal vs Bournemouth xG review',
    prompt: 'Break down Arsenal vs Bournemouth on April 11, 2026 by xG. Did the right team win?',
    expected: 'Should resolve the match and explain whether the result matched the chance quality.',
    checks: [
      'Mentions the date or correctly identifies the match.',
      'Uses xG reasoning to discuss deserved result.',
      'Provides a concrete verdict, not just raw numbers.',
    ],
  },
  {
    id: 'soccer-arsenal-dashboard',
    sport: 'Soccer',
    title: 'Arsenal dashboard',
    prompt: 'Show me Arsenal\'s team dashboard.',
    expected: 'Should return a chart-heavy soccer team dashboard rather than a plain team bio.',
    checks: [
      'Feels like a dashboard, not just a paragraph.',
      'Renders multiple visuals when data is available.',
      'Uses style, chance creation, or recent form context.',
    ],
  },
  {
    id: 'soccer-style-compare',
    sport: 'Soccer',
    title: 'Arsenal vs Liverpool style compare',
    prompt: 'Compare Arsenal and Liverpool styles with visuals.',
    expected: 'Should return a side-by-side style answer with charts.',
    checks: [
      'Compares both teams directly.',
      'Uses style language like pressing, possession, progression, or chance creation.',
      'Shows at least one comparison visual.',
    ],
  },
  {
    id: 'soccer-understat-coverage-gap',
    sport: 'Coverage',
    title: 'Unsupported Understat coverage',
    prompt: 'Break down Arsenal vs Sporting CP on April 15, 2026 by xG.',
    expected: 'Should fail gracefully and explain that Understat does not cover that competition.',
    checks: [
      'Does not hallucinate a fake xG breakdown.',
      'Clearly explains the coverage limitation.',
      'Error message still feels useful and product-quality.',
    ],
  },
];

function defaultResult(): QAResult {
  return {
    runState: 'idle',
    rating: 'untested',
    response: { role: 'assistant', content: '' },
    tools: [],
    error: null,
    warning: null,
    latencyMs: null,
    lastRunAt: null,
    runCount: 0,
    notes: '',
  };
}

function buildDefaultResults(): Record<string, QAResult> {
  return Object.fromEntries(QA_CASES.map((testCase) => [testCase.id, defaultResult()]));
}

function mergeSources(existing: GroundingSource[] | undefined, incoming: GroundingSource[]): GroundingSource[] {
  const byUri = new Map<string, GroundingSource>();
  for (const source of existing || []) byUri.set(source.uri, source);
  for (const source of incoming) byUri.set(source.uri, source);
  return Array.from(byUri.values());
}

function mergeVisualizations(existing: ChatVisualization[] | undefined, incoming: ChatVisualization[]): ChatVisualization[] {
  const byId = new Map<string, ChatVisualization>();
  for (const visualization of existing || []) byId.set(visualization.id, visualization);
  for (const visualization of incoming) byId.set(visualization.id, visualization);
  return Array.from(byId.values());
}

function formatLatency(latencyMs: number | null): string {
  if (latencyMs == null) return '-';
  return `${(latencyMs / 1000).toFixed(1)}s`;
}

function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return 'Never';
  return new Date(timestamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function statusLabel(result: QAResult): string {
  if (result.runState === 'running') return 'Running';
  if (result.rating === 'pass') return 'Pass';
  if (result.rating === 'fail') return 'Fail';
  if (result.runState === 'error') return 'Error';
  if (result.runState === 'complete') return 'Needs review';
  return 'Untested';
}

function statusColors(result: QAResult): { color: string; borderColor: string; background: string } {
  if (result.runState === 'running') {
    return {
      color: 'var(--gold)',
      borderColor: 'rgba(196, 163, 90, 0.25)',
      background: 'rgba(196, 163, 90, 0.08)',
    };
  }

  if (result.rating === 'pass') {
    return {
      color: 'var(--green)',
      borderColor: 'rgba(90, 140, 90, 0.25)',
      background: 'rgba(90, 140, 90, 0.1)',
    };
  }

  if (result.rating === 'fail' || result.runState === 'error') {
    return {
      color: 'var(--red)',
      borderColor: 'rgba(229, 69, 69, 0.25)',
      background: 'rgba(229, 69, 69, 0.08)',
    };
  }

  return {
    color: 'var(--text-secondary)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    background: 'rgba(255, 255, 255, 0.03)',
  };
}

function summaryStats(results: Record<string, QAResult>) {
  const all = Object.values(results);
  return {
    pass: all.filter((result) => result.rating === 'pass').length,
    fail: all.filter((result) => result.rating === 'fail').length,
    needsReview: all.filter((result) => result.runState === 'complete' && result.rating === 'untested').length,
    ran: all.filter((result) => result.runCount > 0).length,
  };
}

export function MiliQaHarness() {
  const [results, setResults] = useState<Record<string, QAResult>>(buildDefaultResults);
  const [selectedId, setSelectedId] = useState(QA_CASES[0]?.id ?? '');
  const [filter, setFilter] = useState<QAFilter>('All');
  const [bearerToken, setBearerToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setHydrated(true);

    try {
      const savedResults = localStorage.getItem(RESULTS_STORAGE_KEY);
      if (savedResults) {
        const parsed = JSON.parse(savedResults) as Record<string, Partial<QAResult>>;
        setResults((prev) => {
          const next = buildDefaultResults();
          for (const [id, saved] of Object.entries(parsed)) {
            if (!next[id]) continue;
            next[id] = {
              ...prev[id],
              ...saved,
              response: {
                role: 'assistant',
                content: saved.response?.content || '',
                sources: saved.response?.sources,
                visualizations: saved.response?.visualizations,
              },
              tools: Array.isArray(saved.tools) ? saved.tools : [],
            };
          }
          return next;
        });
      }
    } catch {
      setResults(buildDefaultResults());
    }

    try {
      const savedToken = sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (savedToken) setBearerToken(savedToken);
    } catch {
      setBearerToken('');
    }

    return () => abortControllerRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(RESULTS_STORAGE_KEY, JSON.stringify(results));
    } catch {
      // Ignore local persistence errors in restrictive browser modes.
    }
  }, [hydrated, results]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (bearerToken.trim()) {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, bearerToken.trim());
      } else {
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore session persistence errors in restrictive browser modes.
    }
  }, [bearerToken, hydrated]);

  const visibleCases = useMemo(() => {
    if (filter === 'All') return QA_CASES;
    return QA_CASES.filter((testCase) => testCase.sport === filter);
  }, [filter]);

  const selectedCase = QA_CASES.find((testCase) => testCase.id === selectedId) ?? QA_CASES[0];
  const selectedResult = results[selectedCase.id] ?? defaultResult();
  const stats = summaryStats(results);
  const isRunning = selectedResult.runState === 'running';

  function patchResult(testId: string, updater: (current: QAResult) => QAResult) {
    setResults((prev) => ({
      ...prev,
      [testId]: updater(prev[testId] ?? defaultResult()),
    }));
  }

  function setRating(testId: string, rating: Exclude<QARating, 'untested'> | 'untested') {
    patchResult(testId, (current) => ({
      ...current,
      rating,
    }));
  }

  function setNotes(testId: string, notes: string) {
    patchResult(testId, (current) => ({
      ...current,
      notes,
    }));
  }

  async function runCase(testCase: QACase) {
    abortControllerRef.current?.abort();

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setSelectedId(testCase.id);

    patchResult(testCase.id, (current) => ({
      ...current,
      runState: 'running',
      rating: 'untested',
      response: { role: 'assistant', content: '' },
      tools: [],
      error: null,
      warning: null,
      latencyMs: null,
    }));

    const startedAt = performance.now();

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(bearerToken.trim() ? { Authorization: `Bearer ${bearerToken.trim()}` } : {}),
        },
        body: JSON.stringify({
          message: testCase.prompt,
          history: [],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let errorMessage = `Request failed with status ${response.status}.`;
        try {
          const errorData = await response.json() as { error?: string; message?: string };
          errorMessage = errorData.message || errorData.error || errorMessage;
        } catch {
          // Ignore JSON parse failures and keep the default message.
        }

        patchResult(testCase.id, (current) => ({
          ...current,
          runState: 'error',
          error: errorMessage,
          latencyMs: performance.now() - startedAt,
          lastRunAt: new Date().toISOString(),
          runCount: current.runCount + 1,
        }));
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        patchResult(testCase.id, (current) => ({
          ...current,
          runState: 'error',
          error: 'Streaming response was unavailable in this browser session.',
          latencyMs: performance.now() - startedAt,
          lastRunAt: new Date().toISOString(),
          runCount: current.runCount + 1,
        }));
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let receivedAssistantText = false;
      let completed = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const event of events) {
          if (!event.startsWith('data: ')) continue;
          const payload = event.slice(6);

          try {
            const data = JSON.parse(payload) as StreamChunk;

            switch (data.type) {
              case 'text':
                receivedAssistantText = true;
                patchResult(testCase.id, (current) => ({
                  ...current,
                  response: {
                    ...current.response,
                    role: 'assistant',
                    content: current.response.content + data.content,
                  },
                }));
                break;

              case 'tool_call':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  tools: [...current.tools, { name: data.name, displayName: data.displayName, done: false }],
                }));
                break;

              case 'tool_result':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  tools: current.tools.map((tool) =>
                    tool.name === data.name && !tool.done ? { ...tool, done: true } : tool
                  ),
                }));
                break;

              case 'sources':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  response: {
                    ...current.response,
                    sources: mergeSources(current.response.sources, data.sources),
                  },
                }));
                break;

              case 'visualization':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  response: {
                    ...current.response,
                    visualizations: mergeVisualizations(current.response.visualizations, data.visualizations),
                  },
                }));
                break;

              case 'warning':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  warning: data.message,
                }));
                break;

              case 'error':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  runState: 'error',
                  error: data.message,
                }));
                break;

              case 'rate_limited':
                patchResult(testCase.id, (current) => ({
                  ...current,
                  runState: 'error',
                  error: `Rate limited: ${data.count}/${data.limit} used.`,
                }));
                break;

              case 'done':
                completed = true;
                patchResult(testCase.id, (current) => ({
                  ...current,
                  runState: current.error ? 'error' : 'complete',
                  latencyMs: performance.now() - startedAt,
                  lastRunAt: new Date().toISOString(),
                  runCount: current.runCount + 1,
                }));
                break;
            }
          } catch {
            // Ignore malformed SSE chunks.
          }
        }
      }

      if (!completed) {
        patchResult(testCase.id, (current) => ({
          ...current,
          runState: current.error ? 'error' : 'complete',
          latencyMs: performance.now() - startedAt,
          lastRunAt: new Date().toISOString(),
          runCount: current.runCount + 1,
        }));
      }

      if (!receivedAssistantText) {
        patchResult(testCase.id, (current) => ({
          ...current,
          response: {
            ...current.response,
            content: current.response.content || "Hmm, I couldn't generate a response. Try asking again.",
          },
        }));
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        patchResult(testCase.id, (current) => ({
          ...current,
          runState: current.response.content || current.error || current.tools.length ? 'complete' : 'idle',
        }));
      } else {
        patchResult(testCase.id, (current) => ({
          ...current,
          runState: 'error',
          error: 'Failed to get a response from /api/chat.',
          latencyMs: performance.now() - startedAt,
          lastRunAt: new Date().toISOString(),
          runCount: current.runCount + 1,
        }));
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  }

  function stopRun() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }

  return (
    <div
      style={{
        maxWidth: 1440,
        margin: '0 auto',
        padding: '24px 16px 40px',
      }}
    >
      <header
        className="glass-header page-enter"
        style={{
          padding: '18px 20px',
          borderRadius: 22,
          border: '1px solid rgba(255,255,255,0.06)',
          marginBottom: 20,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ maxWidth: 760 }}>
            <p
              className="font-mono"
              style={{
                fontSize: 11,
                color: 'var(--gold)',
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                marginBottom: 8,
              }}
            >
              Internal QA Harness
            </p>
            <h1
              className="font-display"
              style={{
                fontSize: 'clamp(2rem, 4vw, 3.2rem)',
                lineHeight: 1,
                marginBottom: 12,
              }}
            >
              Test the real Vercel chat path before wider rollout
            </h1>
            <p
              style={{
                fontSize: 17,
                color: 'var(--text-secondary)',
                lineHeight: 1.5,
                maxWidth: 720,
              }}
            >
              Each case below hits <code>/api/chat</code>, captures the streamed answer, tool activity, charts, sources, and lets you mark a pass or fail without leaving the app.
            </p>
          </div>

          <a
            href="/"
            className="glass-pill"
            style={{
              color: 'var(--text)',
              padding: '10px 14px',
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
            }}
          >
            Open main chat
            <ExternalLink size={14} />
          </a>
        </div>
      </header>

      <section
        className="glass-card page-enter"
        style={{
          padding: 18,
          marginBottom: 20,
        }}
      >
        <div
          style={{
            display: 'flex',
            gap: 20,
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ flex: '1 1 520px' }}>
            <p
              className="font-mono"
              style={{
                fontSize: 11,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: 'var(--text-secondary)',
                marginBottom: 8,
              }}
            >
              Session setup
            </p>
            <label
              style={{
                display: 'block',
                fontSize: 13,
                color: 'var(--text-secondary)',
                marginBottom: 8,
              }}
            >
              Optional Supabase bearer token
            </label>
            <div
              className="glass-input"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 12px',
              }}
            >
              <input
                type={showToken ? 'text' : 'password'}
                value={bearerToken}
                onChange={(event) => setBearerToken(event.target.value)}
                placeholder="Paste a bearer token to test as an authenticated user"
                style={{
                  flex: 1,
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: 'var(--text)',
                  fontSize: 14,
                }}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
              />
              <button
                type="button"
                onClick={() => setShowToken((current) => !current)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                aria-label={showToken ? 'Hide bearer token' : 'Show bearer token'}
              >
                {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p
              style={{
                marginTop: 8,
                fontSize: 12,
                lineHeight: 1.45,
                color: 'var(--text-secondary)',
              }}
            >
              Anonymous requests use the same public path as the chat link and are capped. Add a token here if you want a longer internal test session.
            </p>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
              gap: 10,
              flex: '1 1 320px',
              minWidth: 280,
            }}
          >
            {[
              { label: 'Ran', value: `${stats.ran}/${QA_CASES.length}` },
              { label: 'Pass', value: stats.pass.toString() },
              { label: 'Fail', value: stats.fail.toString() },
              { label: 'Review', value: stats.needsReview.toString() },
            ].map((stat) => (
              <div
                key={stat.label}
                className="glass-pill"
                style={{
                  padding: '12px 14px',
                }}
              >
                <p
                  className="font-mono"
                  style={{
                    fontSize: 10,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    marginBottom: 5,
                  }}
                >
                  {stat.label}
                </p>
                <p className="font-display" style={{ fontSize: 24 }}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 20,
          alignItems: 'flex-start',
        }}
      >
        <aside
          style={{
            flex: '0 1 380px',
            minWidth: 320,
            width: '100%',
          }}
        >
          <div className="glass-card" style={{ padding: 18 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                marginBottom: 14,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <p
                  className="font-mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    marginBottom: 6,
                  }}
                >
                  Prompt pack
                </p>
                <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                  One click runs the exact canned prompt against the live chat endpoint.
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              {(['All', 'NBA', 'Soccer', 'Coverage'] as QAFilter[]).map((value) => {
                const active = value === filter;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setFilter(value)}
                    className={`glass-pill ${active ? 'glass-pill-active' : ''}`}
                    style={{
                      padding: '8px 12px',
                      cursor: 'pointer',
                      color: active ? 'var(--text)' : 'var(--text-secondary)',
                      borderColor: active ? 'rgba(100, 150, 70, 0.25)' : undefined,
                      fontSize: 12,
                    }}
                  >
                    {value}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {visibleCases.map((testCase) => {
                const result = results[testCase.id] ?? defaultResult();
                const colors = statusColors(result);
                const selected = testCase.id === selectedCase.id;

                return (
                  <div
                    key={testCase.id}
                    onClick={() => setSelectedId(testCase.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedId(testCase.id);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className="glass-card"
                    style={{
                      textAlign: 'left',
                      padding: 14,
                      cursor: 'pointer',
                      border: selected ? '1px solid rgba(196, 163, 90, 0.25)' : '1px solid var(--border)',
                      background: selected ? 'rgba(255,255,255,0.04)' : undefined,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 10,
                        marginBottom: 10,
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                          <span
                            className="glass-badge"
                            style={{
                              color: testCase.sport === 'NBA' ? 'var(--blue)' : testCase.sport === 'Soccer' ? 'var(--green)' : 'var(--gold)',
                            }}
                          >
                            {testCase.sport}
                          </span>
                          <span
                            className="glass-badge"
                            style={{
                              color: colors.color,
                              borderColor: colors.borderColor,
                              background: colors.background,
                            }}
                          >
                            {statusLabel(result)}
                          </span>
                        </div>
                        <p className="font-display" style={{ fontSize: 22, lineHeight: 1.05, marginBottom: 6 }}>
                          {testCase.title}
                        </p>
                        <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                          {testCase.expected}
                        </p>
                      </div>
                    </div>

                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 14,
                        background: 'rgba(0,0,0,0.18)',
                        border: '1px solid rgba(255,255,255,0.05)',
                        marginBottom: 10,
                      }}
                    >
                      <p
                        className="font-mono"
                        style={{
                          fontSize: 11,
                          color: 'var(--text-secondary)',
                          letterSpacing: '0.08em',
                          textTransform: 'uppercase',
                          marginBottom: 5,
                        }}
                      >
                        Prompt
                      </p>
                      <p style={{ fontSize: 14, lineHeight: 1.45 }}>{testCase.prompt}</p>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', color: 'var(--text-secondary)', fontSize: 12 }}>
                        <span>{formatLatency(result.latencyMs)}</span>
                        <span>{result.response.visualizations?.length ?? 0} charts</span>
                        <span>{result.tools.length} tools</span>
                      </div>

                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          runCase(testCase);
                        }}
                        disabled={Boolean(abortControllerRef.current)}
                        className="glass-pill"
                        style={{
                          padding: '8px 12px',
                          border: 'none',
                          cursor: abortControllerRef.current ? 'not-allowed' : 'pointer',
                          opacity: abortControllerRef.current ? 0.55 : 1,
                          color: 'var(--text)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 7,
                        }}
                      >
                        <Play size={14} />
                        Run
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        <main
          style={{
            flex: '1 1 720px',
            minWidth: 320,
            width: '100%',
          }}
        >
          <div className="glass-card" style={{ padding: 20 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: 14,
                flexWrap: 'wrap',
                marginBottom: 18,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  <span
                    className="glass-badge"
                    style={{
                      color: selectedCase.sport === 'NBA' ? 'var(--blue)' : selectedCase.sport === 'Soccer' ? 'var(--green)' : 'var(--gold)',
                    }}
                  >
                    {selectedCase.sport}
                  </span>
                  <span
                    className="glass-badge"
                    style={{
                      ...statusColors(selectedResult),
                    }}
                  >
                    {statusLabel(selectedResult)}
                  </span>
                </div>
                <h2 className="font-display" style={{ fontSize: 'clamp(2rem, 3vw, 2.8rem)', lineHeight: 1 }}>
                  {selectedCase.title}
                </h2>
                <p style={{ marginTop: 8, fontSize: 15, color: 'var(--text-secondary)', lineHeight: 1.5, maxWidth: 820 }}>
                  {selectedCase.expected}
                </p>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {selectedResult.runState === 'running' ? (
                  <button
                    type="button"
                    onClick={stopRun}
                    className="glass-pill"
                    style={{
                      padding: '10px 14px',
                      color: 'var(--red)',
                      border: 'none',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Square size={14} />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => runCase(selectedCase)}
                    className="glass-pill"
                    style={{
                      padding: '10px 14px',
                      color: 'var(--text)',
                      border: 'none',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Play size={14} />
                    Run prompt
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setRating(selectedCase.id, 'pass')}
                  className="glass-pill"
                  style={{
                    padding: '10px 14px',
                    color: 'var(--green)',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <CheckCircle2 size={14} />
                  Pass
                </button>

                <button
                  type="button"
                  onClick={() => setRating(selectedCase.id, 'fail')}
                  className="glass-pill"
                  style={{
                    padding: '10px 14px',
                    color: 'var(--red)',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <XCircle size={14} />
                  Fail
                </button>

                <button
                  type="button"
                  onClick={() => setRating(selectedCase.id, 'untested')}
                  className="glass-pill"
                  style={{
                    padding: '10px 14px',
                    color: 'var(--text-secondary)',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <RotateCcw size={14} />
                  Reset verdict
                </button>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 10,
                marginBottom: 18,
              }}
            >
              {[
                { label: 'Latency', value: formatLatency(selectedResult.latencyMs) },
                { label: 'Charts', value: `${selectedResult.response.visualizations?.length ?? 0}` },
                { label: 'Sources', value: `${selectedResult.response.sources?.length ?? 0}` },
                { label: 'Tools', value: `${selectedResult.tools.length}` },
                { label: 'Last run', value: formatTimestamp(selectedResult.lastRunAt) },
              ].map((metric) => (
                <div
                  key={metric.label}
                  className="glass-pill"
                  style={{
                    padding: '12px 14px',
                    minHeight: 72,
                  }}
                >
                  <p
                    className="font-mono"
                    style={{
                      fontSize: 10,
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      color: 'var(--text-secondary)',
                      marginBottom: 6,
                    }}
                  >
                    {metric.label}
                  </p>
                  <p className="font-display" style={{ fontSize: 24, lineHeight: 1.05 }}>
                    {metric.value}
                  </p>
                </div>
              ))}
            </div>

            <div
              style={{
                display: 'grid',
                gap: 14,
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                marginBottom: 18,
              }}
            >
              <div className="glass-card" style={{ padding: 16 }}>
                <p
                  className="font-mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    marginBottom: 8,
                  }}
                >
                  Prompt
                </p>
                <p style={{ fontSize: 16, lineHeight: 1.5 }}>{selectedCase.prompt}</p>
              </div>

              <div className="glass-card" style={{ padding: 16 }}>
                <p
                  className="font-mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    marginBottom: 8,
                  }}
                >
                  Pass criteria
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {selectedCase.checks.map((check) => (
                    <div key={check} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <CircleDot size={14} style={{ color: 'var(--gold)', flexShrink: 0, marginTop: 4 }} />
                      <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        {check}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {selectedResult.warning && (
              <div
                className="glass-card"
                style={{
                  padding: '12px 14px',
                  marginBottom: 14,
                  borderColor: 'rgba(196, 163, 90, 0.18)',
                  color: 'var(--gold)',
                }}
              >
                {selectedResult.warning}
              </div>
            )}

            {selectedResult.error && (
              <div
                className="glass-card"
                style={{
                  padding: '12px 14px',
                  marginBottom: 14,
                  borderColor: 'rgba(229, 69, 69, 0.18)',
                  color: 'var(--red)',
                }}
              >
                {selectedResult.error}
              </div>
            )}

            <div
              style={{
                padding: 16,
                borderRadius: 20,
                background: 'rgba(0,0,0,0.14)',
                border: '1px solid rgba(255,255,255,0.05)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                  marginBottom: 12,
                }}
              >
                <p
                  className="font-mono"
                  style={{
                    fontSize: 11,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Streamed result
                </p>

                {selectedResult.tools.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {selectedResult.tools.map((tool, index) => (
                      <span
                        key={`${tool.name}-${index}`}
                        className="glass-badge"
                        style={{
                          color: tool.done ? 'var(--green)' : 'var(--gold)',
                          borderColor: tool.done ? 'rgba(90, 140, 90, 0.2)' : 'rgba(196, 163, 90, 0.2)',
                        }}
                      >
                        {tool.displayName}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {selectedResult.runState === 'idle' && !selectedResult.response.content ? (
                <div
                  className="glass-card"
                  style={{
                    padding: '18px 16px',
                    color: 'var(--text-secondary)',
                    fontSize: 15,
                  }}
                >
                  Pick a case on the left and run it here. The response below will use the same chat API route and visualization renderer as the main app.
                </div>
              ) : (
                <>
                  <MiliMessage message={{ role: 'user', content: selectedCase.prompt }} theme={QA_THEME} darkMode />
                  <MiliMessage message={selectedResult.response} theme={QA_THEME} darkMode isStreaming={isRunning} />
                  {isRunning ? <ToolCallIndicator tools={selectedResult.tools} theme={QA_THEME} darkMode /> : null}
                </>
              )}
            </div>

            <div style={{ marginTop: 18 }}>
              <label
                className="font-mono"
                style={{
                  display: 'block',
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  marginBottom: 8,
                }}
              >
                Tester notes
              </label>
              <textarea
                value={selectedResult.notes}
                onChange={(event) => setNotes(selectedCase.id, event.target.value)}
                placeholder="Why did this pass or fail? Note bad wording, wrong charts, latency issues, or coverage gaps."
                rows={4}
                style={{
                  width: '100%',
                  borderRadius: 18,
                  border: '1px solid var(--border)',
                  background: 'rgba(10, 18, 12, 0.45)',
                  color: 'var(--text)',
                  padding: '12px 14px',
                  resize: 'vertical',
                  fontSize: 15,
                  lineHeight: 1.5,
                  outline: 'none',
                }}
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
