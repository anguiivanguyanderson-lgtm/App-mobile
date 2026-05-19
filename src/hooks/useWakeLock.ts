import { useCallback, useEffect, useRef, useState } from 'react';

export function useWakeLock() {
  const [isActive, setIsActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinel | null>(null);

  const request = useCallback(async () => {
    try {
      if (!('wakeLock' in navigator)) return;
      const sentinel = await navigator.wakeLock.request('screen');
      sentinelRef.current = sentinel;
      setIsActive(true);
      sentinel.addEventListener('release', () => setIsActive(false));
    } catch {
      // Wake Lock not supported or denied
    }
  }, []);

  const release = useCallback(async () => {
    try {
      await sentinelRef.current?.release();
      sentinelRef.current = null;
      setIsActive(false);
    } catch {
      // noop
    }
  }, []);

  useEffect(() => {
    // Re-acquire on tab visibility change (e.g., user switches back)
    const handler = () => {
      if (document.visibilityState === 'visible' && isActive && !sentinelRef.current) {
        request();
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [isActive, request]);

  useEffect(() => {
    return () => {
      release();
    };
  }, [release]);

  return { isActive, request, release };
}
