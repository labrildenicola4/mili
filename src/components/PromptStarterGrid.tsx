'use client';

import React from 'react';
import type { PromptStarter } from '../lib/prompt-starters';
import type { MiliTheme } from '../types';

interface PromptStarterGridProps {
  items: PromptStarter[];
  onSelect: (query: string) => void;
  darkMode?: boolean;
  theme?: MiliTheme;
  compact?: boolean;
  maxWidth?: number | string;
}

function toneStyles(tone: PromptStarter['tone']) {
  switch (tone) {
    case 'blue':
      return {
        badgeColor: '#9fbfe3',
        badgeBackground: 'rgba(90, 122, 156, 0.16)',
        badgeBorder: 'rgba(90, 122, 156, 0.28)',
      };
    case 'green':
      return {
        badgeColor: '#a9d0a2',
        badgeBackground: 'rgba(90, 140, 90, 0.16)',
        badgeBorder: 'rgba(90, 140, 90, 0.28)',
      };
    case 'red':
      return {
        badgeColor: '#f0a6a6',
        badgeBackground: 'rgba(229, 69, 69, 0.14)',
        badgeBorder: 'rgba(229, 69, 69, 0.24)',
      };
    case 'neutral':
      return {
        badgeColor: '#d8d1bc',
        badgeBackground: 'rgba(196, 163, 90, 0.12)',
        badgeBorder: 'rgba(196, 163, 90, 0.18)',
      };
    case 'gold':
    default:
      return {
        badgeColor: 'var(--gold)',
        badgeBackground: 'rgba(196, 163, 90, 0.14)',
        badgeBorder: 'rgba(196, 163, 90, 0.24)',
      };
  }
}

export function PromptStarterGrid({
  items,
  onSelect,
  darkMode = true,
  theme,
  compact = false,
  maxWidth = 720,
}: PromptStarterGridProps) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fit, minmax(${compact ? 170 : 190}px, 1fr))`,
        gap: compact ? 8 : 10,
        width: '100%',
        maxWidth,
        margin: '0 auto',
      }}
    >
      {items.map((item) => {
        const colors = toneStyles(item.tone);

        return (
          <button
            key={`${item.tag}-${item.title}`}
            type="button"
            onClick={() => onSelect(item.query)}
            className={darkMode ? 'glass-pill' : ''}
            style={{
              padding: compact ? '11px 13px' : '12px 14px',
              minHeight: compact ? 88 : 96,
              textAlign: 'left',
              cursor: 'pointer',
              fontFamily: 'inherit',
              border: darkMode ? undefined : `1px solid ${theme?.border ?? 'rgba(0,0,0,0.08)'}`,
              borderRadius: 24,
              background: darkMode
                ? 'linear-gradient(135deg, rgba(10, 18, 12, 0.7), rgba(20, 30, 18, 0.48))'
                : theme?.bgSecondary ?? 'rgba(255,255,255,0.72)',
              color: darkMode ? 'var(--text)' : theme?.text ?? '#111',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: compact ? 8 : 10,
              transition: 'transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease',
            }}
            onMouseOver={(event) => {
              event.currentTarget.style.transform = 'translateY(-1px)';
              event.currentTarget.style.borderColor = darkMode
                ? 'rgba(196, 163, 90, 0.24)'
                : theme?.accent ?? 'rgba(74, 93, 58, 0.32)';
              event.currentTarget.style.boxShadow = '0 10px 24px rgba(0, 0, 0, 0.18)';
            }}
            onMouseOut={(event) => {
              event.currentTarget.style.transform = 'translateY(0)';
              event.currentTarget.style.borderColor = '';
              event.currentTarget.style.boxShadow = '';
            }}
          >
            <span
              className="font-mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '4px 8px',
                borderRadius: 999,
                fontSize: 10,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: colors.badgeColor,
                background: colors.badgeBackground,
                border: `1px solid ${colors.badgeBorder}`,
              }}
            >
              {item.tag}
            </span>

            <div>
              <p
                className="font-display"
                style={{
                  fontSize: compact ? 16 : 17,
                  fontWeight: 600,
                  lineHeight: 1.15,
                  marginBottom: 6,
                }}
              >
                {item.title}
              </p>
              <p
                style={{
                  fontSize: compact ? 12 : 13,
                  lineHeight: 1.38,
                  color: darkMode ? 'var(--text-secondary)' : theme?.textSecondary ?? '#666',
                }}
              >
                {item.blurb}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
