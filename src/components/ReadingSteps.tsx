import { useRef, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface ReadingNavigation {
  index: number;
  count: number;
  onStep: (direction: -1 | 1) => void;
  disabled?: boolean;
}

export function ReadingSteps({ index, count, onStep, disabled }: ReadingNavigation) {
  if (index < 0 || count < 2) return null;
  return <div className="reading-steps">
    <button type="button" className="icon-button" aria-label="上一篇" disabled={disabled || index === 0}
      onClick={() => onStep(-1)}><ChevronLeft size={18} /></button>
    <span aria-live="polite">{index + 1}/{count}</span>
    <button type="button" className="icon-button" aria-label="下一篇" disabled={disabled || index === count - 1}
      onClick={() => onStep(1)}><ChevronRight size={18} /></button>
  </div>;
}

export function useReadingSwipe(onStep?: ReadingNavigation['onStep']) {
  const start = useRef<{ x: number; y: number } | null>(null);
  if (!onStep) return {};
  return {
    onTouchCancel() { start.current = null; },
    onTouchStart(event: TouchEvent) {
      start.current = null;
      if (event.touches.length !== 1 || (event.target as Element).closest('input,textarea,select,button,a,pre,summary,iframe')) return;
      const point = event.touches[0];
      if (point.clientX < 20 || point.clientX > window.innerWidth - 20) return;
      start.current = { x: point.clientX, y: point.clientY };
    },
    onTouchEnd(event: TouchEvent) {
      const from = start.current;
      start.current = null;
      if (!from || event.changedTouches.length !== 1 || window.getSelection()?.toString()) return;
      const dx = event.changedTouches[0].clientX - from.x;
      const dy = event.changedTouches[0].clientY - from.y;
      if (Math.abs(dx) > 66 && Math.abs(dx) > Math.abs(dy) * 2) onStep(dx < 0 ? 1 : -1);
    },
  };
}
