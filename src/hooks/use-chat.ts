'use client';

import { useState, useCallback, useRef } from 'react';
import type { ChatMessage, StreamChunk } from '../types';

interface UseChatOptions {
  apiEndpoint: string;  // e.g. '/api/mili/chat'
}

interface UseChatReturn {
  messages: ChatMessage[];
  isStreaming: boolean;
  activeTools: Array<{ name: string; displayName: string }>;
  error: string | null;
  sendMessage: (text: string) => Promise<void>;
  clearMessages: () => void;
}

export function useChat({ apiEndpoint }: UseChatOptions): UseChatReturn {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeTools, setActiveTools] = useState<Array<{ name: string; displayName: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim() || isStreaming) return;

    setError(null);

    const userMsg: ChatMessage = { role: 'user', content: text.trim() };
    const updatedMessages = [...messages, userMsg];
    setMessages(updatedMessages);

    const assistantMsg: ChatMessage = { role: 'assistant', content: '' };
    setMessages([...updatedMessages, assistantMsg]);
    setIsStreaming(true);
    setActiveTools([]);

    abortControllerRef.current = new AbortController();

    try {
      const response = await fetch(apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text.trim(),
          history: messages,
        }),
        signal: abortControllerRef.current.signal,
      });

      if (!response.ok) {
        const errorData = await response.json();
        if (response.status === 429) {
          setError(errorData.message || 'Daily question limit reached. Upgrade to Pro for unlimited access.');
          setMessages(updatedMessages);
          setIsStreaming(false);
          return;
        }
        if (response.status === 401) {
          setError('Please sign in to use Mili.');
          setMessages(updatedMessages);
          setIsStreaming(false);
          return;
        }
        throw new Error(errorData.error || 'Something went wrong');
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const event of events) {
          if (!event.startsWith('data: ')) continue;
          try {
            const data: StreamChunk = JSON.parse(event.slice(6));
            switch (data.type) {
              case 'text':
                setMessages(prev => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  if (last && last.role === 'assistant') {
                    updated[updated.length - 1] = { ...last, content: last.content + data.content };
                  }
                  return updated;
                });
                break;
              case 'tool_call':
                setActiveTools(prev => [...prev, { name: data.name, displayName: data.displayName }]);
                break;
              case 'tool_result':
                setActiveTools(prev => prev.filter(t => t.name !== data.name));
                break;
              case 'done':
                setIsStreaming(false);
                setActiveTools([]);
                break;
              case 'error':
                setError(data.message);
                setIsStreaming(false);
                setActiveTools([]);
                break;
              case 'rate_limited':
                setError(`You've used ${data.count}/${data.limit} free questions today.`);
                setMessages(updatedMessages);
                setIsStreaming(false);
                break;
            }
          } catch { /* skip malformed events */ }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setMessages(updatedMessages);
      } else {
        setError('Failed to get a response. Please try again.');
        setMessages(updatedMessages);
      }
    } finally {
      setIsStreaming(false);
      setActiveTools([]);
      abortControllerRef.current = null;
    }
  }, [messages, isStreaming, apiEndpoint]);

  const clearMessages = useCallback(() => {
    if (abortControllerRef.current) abortControllerRef.current.abort();
    setMessages([]);
    setActiveTools([]);
    setIsStreaming(false);
    setError(null);
  }, []);

  return { messages, isStreaming, activeTools, error, sendMessage, clearMessages };
}
