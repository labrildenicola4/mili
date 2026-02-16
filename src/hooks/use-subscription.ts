'use client';

import { useState, useEffect, useCallback } from 'react';
import type { ChatUsage } from '../types';

interface UseSubscriptionOptions {
  usageEndpoint: string;  // e.g. '/api/mili/usage'
}

interface UseSubscriptionReturn {
  usage: ChatUsage | null;
  isLoading: boolean;
  refetch: () => Promise<void>;
}

export function useSubscription({ usageEndpoint }: UseSubscriptionOptions): UseSubscriptionReturn {
  const [usage, setUsage] = useState<ChatUsage | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchUsage = useCallback(async () => {
    try {
      const response = await fetch(usageEndpoint);
      if (response.ok) {
        const data = await response.json();
        setUsage(data);
      } else if (response.status === 401) {
        setUsage(null);
      }
    } catch {
      // Silently fail
    } finally {
      setIsLoading(false);
    }
  }, [usageEndpoint]);

  useEffect(() => {
    fetchUsage();
  }, [fetchUsage]);

  return { usage, isLoading, refetch: fetchUsage };
}
