import { useEffect, useRef } from 'react';
import type { DiscoverCandidate } from '../lib/discover';
import { extractCanonicalEventKey } from '../lib/subscription';

// Only count an uninterrupted, half-visible card. A modal covers the stream even
// though IntersectionObserver still considers its cards to be in the viewport.
export function useVisibleImpressions(items: DiscoverCandidate[], record: (items: DiscoverCandidate[], opts: { commitToUi: boolean }) => void) {
  const stream = useRef<HTMLElement>(null);
  const counted = useRef(new Set<string>());
  const latest = useRef({ items, record });
  latest.current = { items, record };
  const keys = JSON.stringify(items.map(item => [item.id, extractCanonicalEventKey(item)]));

  useEffect(() => {
    const root = stream.current;
    if (!root || !latest.current.items.length || !window.IntersectionObserver) return;
    const timers = new Map<Element, number>();
    const eligible = new Set<HTMLElement>();
    const visible = () => !document.hidden && !document.querySelector('dialog[open]');
    function watch(node: HTMLElement) {
      const key = node.dataset.event;
      if (!key || counted.current.has(key) || timers.has(node) || !visible()) return;
      timers.set(node, window.setTimeout(() => {
        timers.delete(node);
        if (!visible() || !eligible.has(node) || counted.current.has(key)) return;
        const item = latest.current.items.find(candidate => extractCanonicalEventKey(candidate) === key);
        if (!item) return;
        counted.current.add(key);
        latest.current.record([item], { commitToUi: false });
      }, 2000));
    }
    // The compact discovery header scrolls away. Only the fixed bar, including
    // the device's bottom inset, covers part of the visible viewport.
    const nav = root.closest('.app-shell')?.querySelector<HTMLElement>('.mobile-nav');
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          eligible.add(node);
          watch(node);
        } else {
          eligible.delete(node);
          clearTimeout(timers.get(node));
          timers.delete(node);
        }
      }
    }, { threshold: 0.5, rootMargin: '0px 0px -' + (nav?.offsetHeight ?? 0) + 'px' });
    const clear = () => {
      timers.forEach(id => window.clearTimeout(id));
      timers.clear();
    };
    const resume = () => visible() ? eligible.forEach(watch) : clear();
    const dialogs = new MutationObserver(resume);
    dialogs.observe(document.body, { attributes: true, attributeFilter: ['style'] });
    document.addEventListener('visibilitychange', resume);
    root.querySelectorAll('article[data-event]').forEach(card => observer.observe(card));
    return () => {
      clear();
      observer.disconnect();
      dialogs.disconnect();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [keys]);

  useEffect(() => () => {
    if (counted.current.size) latest.current.record([], { commitToUi: true });
  }, []);
  return stream;
}
