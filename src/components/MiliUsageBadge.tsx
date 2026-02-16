'use client';

import React from 'react';
import type { ChatUsage, MiliTheme } from '../types';

interface MiliUsageBadgeProps {
  usage: ChatUsage | null;
  isLoading: boolean;
  theme: MiliTheme;
  darkMode: boolean;
}

export function MiliUsageBadge({ usage, isLoading, theme, darkMode }: MiliUsageBadgeProps) {
  if (isLoading || !usage) return null;
  const isPro = usage.tier === 'pro';

  return (
    <span
      className={darkMode ? 'glass-badge' : ''}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        borderRadius: '9999px',
        padding: '2px 10px',
        fontSize: '12px',
        fontWeight: 500,
        ...(darkMode ? { color: isPro ? '#c4a35a' : theme.textSecondary } : {
          backgroundColor: isPro ? 'rgba(196, 163, 90, 0.12)' : theme.bgTertiary,
          color: isPro ? '#8a6d25' : theme.textSecondary,
          border: `1px solid ${theme.border}`,
        }),
      }}
    >
      {isPro ? (
        <>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="none">
            <polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" />
          </svg>
          Pro
        </>
      ) : (
        `${usage.count}/${usage.limit}`
      )}
    </span>
  );
}
