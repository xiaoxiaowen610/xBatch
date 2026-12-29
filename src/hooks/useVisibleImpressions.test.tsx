import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SEED_DISCOVER_CANDIDATES } from '../lib/discover';
import { extractCanonicalEventKey } from '../lib/subscription';
import { useVisibleImpressions } from './useVisibleImpressions';

const items = SEED_DISCOVER_CANDIDATES.slice(0, 2);
let intersect: (node: Element, ratio: number) => void;

function Feed({ record }: { record: Parameters<typeof useVisibleImpressions>[1] }) {
  const ref = useVisibleImpressions(items, record);
  return <section ref={ref}>{items.map(item =>
    <article key={item.id} data-event={extractCanonicalEventKey(item)}>{item.title}</article>
  )}</section>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
      intersect = (target, ratio) => callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio }]);
    }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.style.overflow = '';
  document.querySelector('dialog')?.remove();
});

it('达到一半且连续停留两秒才算曝光，同一条不会重复计数，屏外卡片不计', () => {
  const record = vi.fn();
  render(<Feed record={record} />);
  const [first, second] = screen.getAllByRole('article');
  intersect(first, 0.5);
  intersect(second, 0);
  vi.advanceTimersByTime(1999);
  intersect(first, 0.49);
  vi.advanceTimersByTime(3000);
  expect(record).not.toHaveBeenCalled();
  intersect(first, 0.5);
  vi.advanceTimersByTime(2000);
  intersect(first, 0);
  intersect(first, 1);
  vi.advanceTimersByTime(2100);
  expect(record).toHaveBeenCalledTimes(1);
  expect(record).toHaveBeenCalledWith([items[0]], { commitToUi: false });
});

it('对话框或后台遮挡都会中断计时，重新可见后才开始累计', async () => {
  const record = vi.fn();
  render(<Feed record={record} />);
  intersect(screen.getAllByRole('article')[0], 1);
  vi.advanceTimersByTime(1700);
  const dialog = document.createElement('dialog');
  document.body.append(dialog);
  dialog.showModal();
  document.body.style.overflow = 'hidden';
  await Promise.resolve();
  vi.advanceTimersByTime(2100);
  dialog.close();
  document.body.style.overflow = '';
  await Promise.resolve();
  vi.advanceTimersByTime(1700);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(2100);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(1999);
  expect(record).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(record).toHaveBeenCalledTimes(1);
});
