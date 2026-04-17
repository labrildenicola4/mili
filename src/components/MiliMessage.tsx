'use client';

import React from 'react';
import type { ChatMessage, MiliTheme } from '../types';
import { VisualizationGallery } from './MiliVisualization';

interface MiliMessageProps {
  message: ChatMessage;
  theme: MiliTheme;
  darkMode: boolean;
  isStreaming?: boolean;
}

function renderContent(content: string): React.ReactNode {
  if (!content) return null;
  const paragraphs = content.split(/\n{2,}/);
  return paragraphs.map((paragraph, pIdx) => {
    const lines = paragraph.split('\n');
    const isList = lines.every(line => line.match(/^[\s]*[-*]\s/) || line.trim() === '');
    if (isList && lines.length > 0) {
      return (
        <ul key={pIdx} style={{ paddingLeft: '16px', margin: '4px 0' }}>
          {lines.filter(l => l.trim()).map((line, lIdx) => (
            <li key={lIdx} style={{ marginBottom: '2px' }}>{renderInline(line.replace(/^[\s]*[-*]\s/, ''))}</li>
          ))}
        </ul>
      );
    }
    return (
      <p key={pIdx} style={{ margin: pIdx > 0 ? '8px 0 0' : '0' }}>
        {lines.map((line, lIdx) => (
          <span key={lIdx}>{lIdx > 0 && <br />}{renderInline(line)}</span>
        ))}
      </p>
    );
  });
}

function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function renderSources(message: ChatMessage, theme: MiliTheme, darkMode: boolean): React.ReactNode {
  if (message.role !== 'assistant' || !message.sources?.length) return null;

  return (
    <div style={{ marginTop: '10px', borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : theme.border}`, paddingTop: '8px' }}>
      <p
        style={{
          margin: '0 0 6px',
          fontSize: '11px',
          fontFamily: "'JetBrains Mono', monospace",
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          color: darkMode ? theme.gold : theme.textSecondary,
        }}
      >
        Sources
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {message.sources.map((source) => (
          <a
            key={source.uri}
            href={source.uri}
            target="_blank"
            rel="noreferrer"
            style={{
              fontSize: '12px',
              lineHeight: 1.4,
              color: darkMode ? theme.textSecondary : theme.text,
              textDecoration: 'none',
            }}
          >
            <strong style={{ color: darkMode ? theme.text : theme.gold }}>{source.title}</strong>
            {' '}
            <span style={{ opacity: 0.75 }}>({source.domain})</span>
          </a>
        ))}
      </div>
    </div>
  );
}

export function MiliMessage({ message, theme, darkMode, isStreaming }: MiliMessageProps) {
  const isUser = message.role === 'user';
  return (
    <div style={{
      display: 'flex',
      justifyContent: isUser ? 'flex-end' : 'flex-start',
      marginBottom: '8px',
      paddingLeft: isUser ? '40px' : '0',
      paddingRight: isUser ? '0' : '40px',
    }}>
      <div
        className={darkMode ? (isUser ? 'glass-chat-bubble-user' : 'glass-chat-bubble') : ''}
        style={{
          maxWidth: '85%',
          padding: '10px 14px',
          fontSize: '14px',
          lineHeight: '1.5',
          fontFamily: "'Cormorant Garamond', serif",
          fontWeight: 500,
          ...(darkMode ? { color: theme.text } : {
            backgroundColor: isUser ? 'rgba(74, 93, 58, 0.12)' : theme.bgSecondary,
            border: `1px solid ${isUser ? 'rgba(74, 93, 58, 0.2)' : theme.border}`,
            borderRadius: isUser ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
            color: theme.text,
          }),
        }}
      >
        {isUser ? message.content : (
          message.content ? renderContent(message.content) : (
            isStreaming ? (
              <span className="inline-flex gap-1" style={{ opacity: 0.5 }}>
                <span className="animate-pulse">.</span>
                <span className="animate-pulse" style={{ animationDelay: '0.2s' }}>.</span>
                <span className="animate-pulse" style={{ animationDelay: '0.4s' }}>.</span>
              </span>
            ) : (
              <span style={{ opacity: 0.5, fontStyle: 'italic' }}>Hmm, I couldn&apos;t generate a response. Try asking again.</span>
            )
          )
        )}
        {!isUser && message.visualizations?.length ? (
          <VisualizationGallery visualizations={message.visualizations} theme={theme} darkMode={darkMode} />
        ) : null}
        {renderSources(message, theme, darkMode)}
      </div>
    </div>
  );
}

interface ToolCallIndicatorProps {
  tools: Array<{ name: string; displayName: string; done: boolean }>;
  theme: MiliTheme;
  darkMode: boolean;
}

export function ToolCallIndicator({ tools, theme, darkMode }: ToolCallIndicatorProps) {
  const pendingTools = tools.filter(tool => !tool.done);
  if (pendingTools.length === 0) return null;
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: '8px' }}>
      <div
        className={darkMode ? 'glass-badge' : ''}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 12px',
          fontSize: '12px',
          fontFamily: "'JetBrains Mono', monospace",
          ...(darkMode ? { color: theme.gold, borderRadius: '12px' } : {
            backgroundColor: 'rgba(196, 163, 90, 0.08)',
            border: `1px solid ${theme.border}`,
            borderRadius: '12px',
            color: theme.gold,
          }),
        }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}>
          <path d="M21 12a9 9 0 11-6.219-8.56" />
        </svg>
        Fetching {pendingTools.map(t => t.displayName).join(', ')}...
      </div>
    </div>
  );
}
