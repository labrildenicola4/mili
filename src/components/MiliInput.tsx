'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Send } from 'lucide-react';
import type { MiliTheme } from '../types';

interface MiliInputProps {
  onSend: (message: string) => void;
  theme: MiliTheme;
  darkMode: boolean;
  disabled?: boolean;
  placeholder?: string;
}

export function MiliInput({ onSend, theme, darkMode, disabled = false, placeholder = 'Ask Mili...' }: MiliInputProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (inputRef.current && !disabled) inputRef.current.focus();
  }, [disabled]);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
      inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 120) + 'px';
    }
  }, [text]);

  const handleSubmit = () => {
    if (!text.trim() || disabled) return;
    onSend(text.trim());
    setText('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(); }
  };

  return (
    <div style={{
      padding: '8px 12px',
      paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))',
      flexShrink: 0,
    }}>
      <div
        className={darkMode ? 'glass-chat-input' : ''}
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: '8px',
          padding: '8px 12px',
          ...(darkMode ? {} : {
            backgroundColor: theme.bgSecondary,
            border: `1px solid ${theme.border}`,
            borderRadius: '24px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
          }),
        }}
      >
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          rows={1}
          style={{
            flex: 1,
            resize: 'none',
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: theme.text,
            fontSize: '15px',
            fontFamily: "'Cormorant Garamond', serif",
            fontWeight: 500,
            lineHeight: '1.4',
            padding: '4px 0',
            maxHeight: '120px',
            WebkitUserSelect: 'text',
            userSelect: 'text' as const,
          }}
        />
        <button
          onClick={handleSubmit}
          disabled={!text.trim() || disabled}
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '32px',
            height: '32px',
            borderRadius: '50%',
            border: 'none',
            cursor: text.trim() && !disabled ? 'pointer' : 'default',
            backgroundColor: text.trim() && !disabled ? theme.accent : darkMode ? 'rgba(74, 93, 58, 0.3)' : theme.bgTertiary,
            color: text.trim() && !disabled ? '#fff' : theme.textSecondary,
            transition: 'background-color 0.2s, color 0.2s',
          }}
          aria-label="Send message"
        >
          <Send size={16} />
        </button>
      </div>
    </div>
  );
}
