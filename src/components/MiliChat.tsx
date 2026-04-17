'use client';

import React, { useEffect, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import { useChat } from '../hooks/use-chat';
import { useSubscription } from '../hooks/use-subscription';
import { MiliMessage, ToolCallIndicator } from './MiliMessage';
import { MiliInput } from './MiliInput';
import { MiliUsageBadge } from './MiliUsageBadge';
import { MiliLogo } from './MiliLogo';
import type { MiliTheme } from '../types';

interface MiliChatProps {
  theme: MiliTheme;
  darkMode: boolean;
  apiEndpoint?: string;
  usageEndpoint?: string;
  onUpgradeClick?: () => void;
  isAuthenticated?: boolean;
}

const SUGGESTIONS = [
  "What are today's NBA scores?",
  'Show me the Premier League table',
  'Who leads the NFL in passing yards?',
  "What's the AP Top 25 basketball ranking?",
];

/**
 * MiliChat — the main chat page component.
 * Embed this in your app's /mili route.
 */
export function MiliChat({
  theme,
  darkMode,
  apiEndpoint = '/api/mili/chat',
  usageEndpoint = '/api/mili/usage',
  onUpgradeClick,
  isAuthenticated = true,
}: MiliChatProps) {
  const { messages, isStreaming, activeTools, error, sendMessage, clearMessages } = useChat({ apiEndpoint });
  const { usage, isLoading: usageLoading, refetch: refetchUsage } = useSubscription({ usageEndpoint });
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeTools]);

  // Refetch usage after each response
  useEffect(() => {
    if (!isStreaming && messages.length > 0) {
      refetchUsage();
    }
  }, [isStreaming, messages.length, refetchUsage]);

  const isRateLimited = error?.includes('limit') || error?.includes('Upgrade');

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
      }}
    >
      {/* Header */}
      <div
        className={darkMode ? 'glass-header' : ''}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 16px',
          paddingTop: 'calc(12px + env(safe-area-inset-top, 0px))',
          flexShrink: 0,
          ...(darkMode ? {} : {
            backgroundColor: theme.bgSecondary,
            borderBottom: `1px solid ${theme.border}`,
          }),
        }}
        >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <MiliLogo size={28} />
          <span
            style={{
              fontSize: '17px',
              fontFamily: "'Playfair Display', serif",
              fontWeight: 600,
              color: theme.text,
            }}
          >
            Ask Mili
          </span>
          <MiliUsageBadge usage={usage} isLoading={usageLoading} theme={theme} darkMode={darkMode} />
        </div>

        {messages.length > 0 && (
          <button
            onClick={clearMessages}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              color: theme.textSecondary,
            }}
            aria-label="Clear chat"
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>

      {/* Messages Area */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px',
          WebkitOverflowScrolling: 'touch' as const,
          minHeight: 0,
        }}
      >
        {messages.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '48px' }}>
            <div style={{ marginBottom: '16px' }}>
              <MiliLogo size={116} variant="hero" />
            </div>
            <p style={{
              fontSize: '18px',
              fontFamily: "'Playfair Display', serif",
              fontWeight: 600,
              color: theme.text,
              marginBottom: '4px',
            }}>
              Ask me anything about sports
            </p>
            <p style={{
              fontSize: '14px',
              fontFamily: "'Cormorant Garamond', serif",
              color: theme.textSecondary,
              marginBottom: '24px',
              textAlign: 'center',
            }}>
              Live scores, stats, standings, player info — across NBA, NFL, MLB, college sports & soccer
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center', maxWidth: '360px' }}>
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => sendMessage(suggestion)}
                  className={darkMode ? 'glass-pill' : ''}
                  style={{
                    padding: '8px 14px',
                    fontSize: '13px',
                    fontFamily: "'Cormorant Garamond', serif",
                    fontWeight: 500,
                    border: 'none',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    ...(darkMode ? { color: theme.textSecondary } : {
                      backgroundColor: theme.bgSecondary,
                      border: `1px solid ${theme.border}`,
                      borderRadius: '20px',
                      color: theme.textSecondary,
                    }),
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg, idx) => (
              <MiliMessage
                key={idx}
                message={msg}
                theme={theme}
                darkMode={darkMode}
                isStreaming={isStreaming && idx === messages.length - 1}
              />
            ))}
            <ToolCallIndicator tools={activeTools} theme={theme} darkMode={darkMode} />
          </>
        )}

        {error && (
          <div style={{
            margin: '8px 0',
            padding: '10px 14px',
            borderRadius: '12px',
            backgroundColor: darkMode ? 'rgba(229, 69, 69, 0.1)' : 'rgba(168, 48, 48, 0.06)',
            border: `1px solid ${darkMode ? 'rgba(229, 69, 69, 0.2)' : 'rgba(168, 48, 48, 0.15)'}`,
            fontSize: '13px',
            fontFamily: "'Cormorant Garamond', serif",
            color: darkMode ? '#e54545' : '#a83030',
          }}>
            {error}
            {isRateLimited && onUpgradeClick && (
              <button
                onClick={onUpgradeClick}
                style={{
                  display: 'block',
                  marginTop: '6px',
                  fontWeight: 600,
                  color: theme.gold,
                  cursor: 'pointer',
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  fontSize: '13px',
                  fontFamily: "'Cormorant Garamond', serif",
                }}
              >
                Upgrade to Pro for unlimited questions
              </button>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <MiliInput
        onSend={sendMessage}
        theme={theme}
        darkMode={darkMode}
        disabled={isStreaming || (isRateLimited && usage?.tier === 'free')}
        placeholder={isRateLimited ? 'Daily limit reached — upgrade to Pro' : 'Ask Mili about scores, stats, standings...'}
      />
    </div>
  );
}
