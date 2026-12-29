import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import type { Draft, PublishHold } from '../types';

export interface PublishReview {
  draft: Draft;
  intentId: string;
  initialHold: PublishHold | null;
}

// Visibility tells us the user switched away, never that X published the post.
// Keep this handoff in the current tab and discard it on navigation or account change.
export function usePublishReturn(context: string, onReturn: (review: PublishReview) => void) {
  const pending = useRef<{ review: Promise<PublishReview | null>; away: boolean } | null>(null);
  const resume = useEffectEvent(onReturn);
  const remember = useCallback((review?: Promise<PublishReview | null>) => {
    pending.current = review ? { review, away: false } : null;
  }, []);

  useEffect(() => {
    const leave = () => { if (pending.current) pending.current.away = true; };
    const enter = async () => {
      const trip = pending.current;
      if (!trip?.away || document.hidden) return;
      const review = await trip.review;
      if (pending.current !== trip || document.hidden) return;
      pending.current = null;
      if (review && !document.querySelector('dialog[open]')) resume(review);
    };
    const visibility = () => { if (document.hidden) leave(); else void enter(); };
    // If the link opened in the background or was blocked, another interaction
    // in this tab cancels the prompt before a later unrelated app switch.
    const cancel = () => { pending.current = null; };
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('pointerdown', cancel);
    document.addEventListener('keydown', cancel);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', enter);
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('pointerdown', cancel);
      document.removeEventListener('keydown', cancel);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', enter);
    };
  }, [context]);
  return remember;
}
