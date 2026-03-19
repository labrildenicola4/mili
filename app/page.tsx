'use client';

import { useState, useRef, useEffect, useCallback } from 'react';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface ToolCall {
  name: string;
  displayName: string;
  done: boolean;
}

const SUGGESTED = [
  { label: 'Simulate the NBA', query: "Simulate the rest of the NBA season — who wins the title?" },
  { label: 'Best value bets tonight', query: "What are tonight's NBA odds and where do you see value based on Elo vs the line?" },
  { label: 'Who\'s fraudulent?', query: "Which top 10 teams have the weakest strength of schedule? Who's a fraud?" },
  { label: 'Injury impact', query: "What are the biggest injuries right now across the NBA and NFL and how do they shift the odds?" },
  { label: 'Head to head breakdown', query: "Give me a full head-to-head breakdown of the Knicks vs Celtics — stats, splits, Elo, and who has the edge" },
  { label: 'Premier League race', query: "Break down the Premier League title race — who has the hardest remaining schedule?" },
  { label: 'Daily briefing', query: "Give me the full daily sports briefing across every sport" },
];

const DEBATE_STARTERS = [
  { label: 'MJ vs LeBron', query: "MJ is the undisputed GOAT and it's not even close. LeBron stans are delusional." },
  { label: 'Load management', query: "Load management is soft. Kobe played through broken fingers. This generation couldn't survive the 90s." },
  { label: 'Haaland vs Mbappé', query: "Haaland is already better than Mbappé and the gap is only growing. Mbappé is overrated." },
  { label: 'Regular season is dead', query: "The NBA regular season is completely meaningless. 82 games and nobody tries until April." },
  { label: 'Moneyball killed baseball', query: "Analytics killed baseball. Nobody steals, nobody bunts, just three true outcomes. It used to be beautiful." },
  { label: 'Small market curse', query: "Small market teams can never win championships in the modern NBA. It's rigged for LA and New York." },
];

export default function MiliTestApp() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeTools, setActiveTools] = useState<ToolCall[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [debateMode, setDebateMode] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, activeTools, scrollToBottom]);

  // Auto-focus input on load
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function sendMessage(text?: string) {
    const msg = text || input.trim();
    if (!msg || isStreaming) return;

    setInput('');
    setError(null);
    setActiveTools([]);

    const userMessage: Message = { role: 'user', content: msg };
    const updated = [...messages, userMessage];
    setMessages(updated);
    setIsStreaming(true);

    // Reset textarea height
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msg,
          history: updated.slice(-20),
          mode: debateMode ? 'debate' : undefined,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }));
        setError(err.message || err.error || `Error ${res.status}`);
        setIsStreaming(false);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setError('No response stream');
        setIsStreaming(false);
        return;
      }

      const decoder = new TextDecoder();
      let assistantContent = '';
      let buffer = '';

      setMessages(prev => [...prev, { role: 'assistant', content: '' }]);

      let streamDone = false;
      while (!streamDone) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6));

            if (data.type === 'done') {
              streamDone = true;
              break;
            }

            if (data.type === 'text') {
              assistantContent += data.content;
              setMessages(prev => {
                const u = [...prev];
                u[u.length - 1] = { role: 'assistant', content: assistantContent };
                return u;
              });
            }

            if (data.type === 'tool_call') {
              setActiveTools(prev => [...prev, {
                name: data.name,
                displayName: data.displayName,
                done: false,
              }]);
            }

            if (data.type === 'tool_result') {
              setActiveTools(prev =>
                prev.map(t => t.name === data.name && !t.done ? { ...t, done: true } : t)
              );
            }

            if (data.type === 'warning') {
              setError(data.message);
            }

            if (data.type === 'error') {
              setError(data.message);
            }
          } catch {
            // skip malformed
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setIsStreaming(false);
      setActiveTools([]);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  const queryCount = messages.filter(m => m.role === 'user').length;

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100vh',
      maxWidth: 900,
      margin: '0 auto',
    }}>
      {/* ====== Header ====== */}
      <header className="glass-header" style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        padding: '16px 20px',
        display: 'flex',
        alignItems: 'center',
        gap: 14,
      }}>
        {/* Logo */}
        <div style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          background: `linear-gradient(135deg, var(--accent), var(--gold))`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 0 12px rgba(196, 163, 90, 0.2)',
          flexShrink: 0,
        }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>
          </svg>
        </div>

        <div style={{ flex: 1 }}>
          <h1 className="font-display" style={{
            fontSize: 22,
            fontWeight: 600,
            letterSpacing: '0.02em',
            lineHeight: 1.2,
          }}>
            Mili
          </h1>
          <p className="font-mono" style={{
            fontSize: 10,
            color: 'var(--text-secondary)',
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            marginTop: 2,
          }}>
            Sports Intelligence Engine
          </p>
        </div>

        {/* Stats badge */}
        <div className="glass-badge" style={{ color: 'var(--text-secondary)' }}>
          {queryCount > 0 ? `${queryCount} queries` : '48 tools'}
        </div>
      </header>

      {/* ====== Messages Area ====== */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '20px 16px',
        }}
      >
        {/* Empty state */}
        {messages.length === 0 && (
          <div className="page-enter" style={{ textAlign: 'center', paddingTop: '12vh' }}>
            {/* Hero sparkle icon */}
            <div style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              background: 'linear-gradient(135deg, var(--accent), var(--gold))',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 20,
              boxShadow: '0 0 30px rgba(196, 163, 90, 0.15)',
            }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>
              </svg>
            </div>

            <h2 className="font-display" style={{
              fontSize: 28,
              fontWeight: 600,
              marginBottom: 10,
              letterSpacing: '0.01em',
            }}>
              Ask Mili anything
            </h2>
            <p style={{
              color: 'var(--text-secondary)',
              fontSize: 16,
              marginBottom: 36,
              maxWidth: 420,
              margin: '0 auto 36px',
              lineHeight: 1.5,
            }}>
              Scores, stats, odds, tactics, predictions, comparisons, and trends across every major sport.
            </p>

            {/* Mode buttons */}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 28 }}>
              {/* March Madness */}
              <a
                href="/bracket"
                className="glass-card"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '12px 20px',
                  textDecoration: 'none',
                  cursor: 'pointer',
                  borderColor: 'rgba(196, 163, 90, 0.25)',
                  background: 'linear-gradient(135deg, rgba(196, 163, 90, 0.06), rgba(100, 160, 70, 0.04))',
                  transition: 'all 0.3s ease',
                }}
                onMouseOver={e => {
                  e.currentTarget.style.borderColor = 'rgba(196, 163, 90, 0.4)';
                  e.currentTarget.style.transform = 'scale(1.02)';
                }}
                onMouseOut={e => {
                  e.currentTarget.style.borderColor = 'rgba(196, 163, 90, 0.25)';
                  e.currentTarget.style.transform = 'scale(1)';
                }}
              >
                <span style={{ fontSize: 18 }}>&#127942;</span>
                <div style={{ textAlign: 'left' }}>
                  <p className="font-display" style={{ fontSize: 14, fontWeight: 600, color: 'var(--gold)' }}>
                    March Madness
                  </p>
                  <p className="font-mono" style={{ fontSize: 8, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                    Interactive bracket
                  </p>
                </div>
              </a>

              {/* Debate Mode toggle */}
              <button
                onClick={() => setDebateMode(!debateMode)}
                className="glass-card"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '12px 20px',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  borderColor: debateMode ? 'rgba(229, 69, 69, 0.35)' : 'rgba(196, 163, 90, 0.25)',
                  background: debateMode
                    ? 'linear-gradient(135deg, rgba(229, 69, 69, 0.08), rgba(196, 163, 90, 0.04))'
                    : 'linear-gradient(135deg, rgba(196, 163, 90, 0.06), rgba(100, 160, 70, 0.04))',
                  transition: 'all 0.3s ease',
                }}
                onMouseOver={e => {
                  e.currentTarget.style.borderColor = debateMode ? 'rgba(229, 69, 69, 0.5)' : 'rgba(196, 163, 90, 0.4)';
                  e.currentTarget.style.transform = 'scale(1.02)';
                }}
                onMouseOut={e => {
                  e.currentTarget.style.borderColor = debateMode ? 'rgba(229, 69, 69, 0.35)' : 'rgba(196, 163, 90, 0.25)';
                  e.currentTarget.style.transform = 'scale(1)';
                }}
              >
                <span style={{ fontSize: 18 }}>&#128293;</span>
                <div style={{ textAlign: 'left' }}>
                  <p className="font-display" style={{ fontSize: 14, fontWeight: 600, color: debateMode ? 'var(--red)' : 'var(--gold)' }}>
                    {debateMode ? 'Debate: ON' : 'Debate Mode'}
                  </p>
                  <p className="font-mono" style={{ fontSize: 8, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                    Hot takes &amp; wild arguments
                  </p>
                </div>
              </button>
            </div>

            {/* Suggested query pills */}
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              justifyContent: 'center',
              maxWidth: 560,
              margin: '0 auto',
            }}>
              {(debateMode ? DEBATE_STARTERS : SUGGESTED).map(s => (
                <button
                  key={s.label}
                  onClick={() => sendMessage(s.query)}
                  className="glass-pill"
                  style={{
                    padding: '8px 16px',
                    fontSize: 13,
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                  onMouseOver={e => {
                    e.currentTarget.style.borderColor = 'rgba(100, 150, 70, 0.3)';
                    e.currentTarget.style.color = 'var(--text)';
                  }}
                  onMouseOut={e => {
                    e.currentTarget.style.borderColor = '';
                    e.currentTarget.style.color = 'var(--text-secondary)';
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Message list */}
        {messages.map((msg, i) => (
          <div
            key={i}
            className="fade-in"
            style={{
              marginBottom: 14,
              display: 'flex',
              justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start',
            }}
          >
            <div
              className={msg.role === 'user' ? 'glass-chat-bubble-user' : 'glass-chat-bubble'}
              style={{
                maxWidth: msg.role === 'user' ? '75%' : '92%',
                padding: '12px 18px',
                fontSize: 15,
                lineHeight: 1.65,
                wordBreak: 'break-word',
              }}
            >
              {msg.role === 'assistant' ? (
                <MarkdownContent content={msg.content} />
              ) : (
                <span style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</span>
              )}
              {/* Streaming cursor */}
              {msg.role === 'assistant' && i === messages.length - 1 && isStreaming && (
                <span
                  className="cursor-blink"
                  style={{
                    display: 'inline-block',
                    width: 2,
                    height: 16,
                    background: 'var(--gold)',
                    marginLeft: 3,
                    verticalAlign: 'text-bottom',
                    borderRadius: 1,
                  }}
                />
              )}
            </div>
          </div>
        ))}

        {/* Active tool calls */}
        {activeTools.length > 0 && (
          <div style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            marginBottom: 14,
            paddingLeft: 4,
          }}>
            {activeTools.map((tool, i) => (
              <span
                key={`${tool.name}-${i}`}
                className="glass-badge tool-pill-enter"
                style={{
                  color: tool.done ? 'var(--green)' : 'var(--gold)',
                  borderColor: tool.done
                    ? 'rgba(90, 140, 90, 0.25)'
                    : 'rgba(196, 163, 90, 0.2)',
                  transition: 'all 0.3s ease',
                }}
              >
                <span style={{ marginRight: 5, fontSize: 8, verticalAlign: 'middle' }}>
                  {tool.done ? '\u25CF' : '\u25CB'}
                </span>
                {tool.displayName}
              </span>
            ))}
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="glass-card fade-in" style={{
            padding: '12px 16px',
            marginBottom: 14,
            fontSize: 13,
            color: 'var(--red)',
            borderColor: 'rgba(229, 69, 69, 0.2)',
          }}>
            {error}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* ====== Input Bar ====== */}
      <div style={{
        padding: '12px 16px 20px',
        position: 'relative',
        zIndex: 10,
      }}>
        <div className="glass-input" style={{
          display: 'flex',
          gap: 10,
          padding: '10px 14px',
          alignItems: 'flex-end',
        }}>
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about scores, stats, odds, trends..."
            rows={1}
            disabled={isStreaming}
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--text)',
              fontSize: 15,
              resize: 'none',
              lineHeight: 1.5,
              maxHeight: 120,
              fontFamily: "'Cormorant Garamond', Georgia, serif",
            }}
            onInput={e => {
              const t = e.target as HTMLTextAreaElement;
              t.style.height = 'auto';
              t.style.height = Math.min(t.scrollHeight, 120) + 'px';
            }}
          />
          <button
            onClick={() => sendMessage()}
            disabled={isStreaming || !input.trim()}
            style={{
              width: 36,
              height: 36,
              borderRadius: 12,
              border: 'none',
              background: input.trim() && !isStreaming
                ? 'linear-gradient(135deg, var(--accent), var(--gold))'
                : 'rgba(255,255,255,0.05)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: input.trim() && !isStreaming ? 'pointer' : 'not-allowed',
              opacity: input.trim() && !isStreaming ? 1 : 0.3,
              transition: 'all 0.2s ease',
              flexShrink: 0,
            }}
          >
            {isStreaming ? (
              <LoadingDots />
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            )}
          </button>
        </div>
        <p className="font-mono" style={{
          fontSize: 9,
          color: 'var(--text-secondary)',
          textAlign: 'center',
          marginTop: 10,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          opacity: 0.6,
        }}>
          Mili can make mistakes &middot; Analysis is informational, not advice
        </p>
      </div>
    </div>
  );
}

/* ============================================================
   Loading dots animation
   ============================================================ */
function LoadingDots() {
  return (
    <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
      {[0, 1, 2].map(i => (
        <span
          key={i}
          style={{
            width: 4,
            height: 4,
            borderRadius: '50%',
            background: 'var(--gold)',
            animation: `dotPulse 1.2s ease-in-out ${i * 0.15}s infinite`,
          }}
        />
      ))}
      <style>{`
        @keyframes dotPulse {
          0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); }
          40% { opacity: 1; transform: scale(1.2); }
        }
      `}</style>
    </div>
  );
}

/* ============================================================
   Markdown Renderer — matches BK typography
   ============================================================ */
function MarkdownContent({ content }: { content: string }) {
  if (!content) return null;

  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('### ')) {
      elements.push(
        <h4 key={i} className="font-display" style={{
          fontSize: 15,
          fontWeight: 600,
          marginTop: 14,
          marginBottom: 5,
          color: 'var(--gold)',
          letterSpacing: '0.02em',
        }}>
          {formatInline(line.slice(4))}
        </h4>
      );
    } else if (line.startsWith('## ')) {
      elements.push(
        <h3 key={i} className="font-display" style={{
          fontSize: 17,
          fontWeight: 600,
          marginTop: 16,
          marginBottom: 6,
          color: 'var(--gold)',
          letterSpacing: '0.01em',
        }}>
          {formatInline(line.slice(3))}
        </h3>
      );
    } else if (line.startsWith('# ')) {
      elements.push(
        <h2 key={i} className="font-display" style={{
          fontSize: 20,
          fontWeight: 600,
          marginTop: 18,
          marginBottom: 8,
        }}>
          {formatInline(line.slice(2))}
        </h2>
      );
    } else if (line.match(/^[-*] /)) {
      elements.push(
        <div key={i} style={{
          display: 'flex',
          gap: 10,
          marginBottom: 3,
          paddingLeft: 2,
        }}>
          <span style={{ color: 'var(--gold)', fontSize: 10, marginTop: 6, flexShrink: 0 }}>{'\u25CF'}</span>
          <span>{formatInline(line.slice(2))}</span>
        </div>
      );
    } else if (line.match(/^\d+\.\s/)) {
      const match = line.match(/^(\d+)\.\s(.*)$/);
      if (match) {
        elements.push(
          <div key={i} style={{
            display: 'flex',
            gap: 10,
            marginBottom: 3,
            paddingLeft: 2,
          }}>
            <span className="font-mono" style={{
              color: 'var(--gold)',
              fontSize: 12,
              minWidth: 18,
              textAlign: 'right',
              flexShrink: 0,
              marginTop: 2,
            }}>
              {match[1]}.
            </span>
            <span>{formatInline(match[2])}</span>
          </div>
        );
      }
    } else if (line.trim() === '') {
      elements.push(<div key={i} style={{ height: 8 }} />);
    } else {
      elements.push(
        <p key={i} style={{ marginBottom: 3 }}>{formatInline(line)}</p>
      );
    }
  }

  return <>{elements}</>;
}

function formatInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} style={{ fontWeight: 600, color: 'var(--text)' }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    // Inline code
    const codeParts = part.split(/(`[^`]+`)/g);
    if (codeParts.length > 1) {
      return codeParts.map((cp, j) => {
        if (cp.startsWith('`') && cp.endsWith('`')) {
          return (
            <code
              key={`${i}-${j}`}
              className="font-mono"
              style={{
                background: 'var(--glass-bg-deep)',
                padding: '1px 6px',
                borderRadius: 5,
                fontSize: 12,
                color: 'var(--gold)',
              }}
            >
              {cp.slice(1, -1)}
            </code>
          );
        }
        return cp;
      });
    }
    return part;
  });
}
