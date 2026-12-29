import { useEffect, useRef, useState } from 'react';
import { fetchXPost, xPostId } from '../lib/fxTwitter';
import type { Material } from '../types';

type Attach = (material: Material, article: NonNullable<Material['article']>) => Promise<void>;

// The queue belongs to the open workspace, not the capture dialog. Only newly
// saved public post IDs enter it, and no more than two requests run at once.
export function usePostImports(owner: string, attach: Attach, notify: (message: string) => void) {
  const queue = useRef<Material[]>([]);
  const active = useRef(new Set<AbortController>());
  const errors = useRef(0);
  const [pending, setPending] = useState(0);

  function cancel() {
    queue.current = [];
    active.current.forEach(controller => controller.abort());
    active.current.clear();
    errors.current = 0;
    setPending(0);
  }
  useEffect(() => cancel, [owner]);

  function pump() {
    while (queue.current.length && active.current.size < 2) {
      const item = queue.current.shift()!;
      const id = xPostId(item.url);
      if (!id) continue;
      const controller = new AbortController();
      active.current.add(controller);
      void fetchXPost(id, undefined, controller.signal)
        .then(article => {
          if (!controller.signal.aborted) return attach(item, article);
        })
        .catch(() => { if (!controller.signal.aborted) errors.current++; })
        .finally(() => {
          if (!active.current.delete(controller)) return;
          pump();
        });
    }
    const count = queue.current.length + active.current.size;
    setPending(count);
    if (!count && errors.current) {
      notify(errors.current + ' 条未能提取，链接已保留，可在灵感中重试');
      errors.current = 0;
    }
  }
  function enqueue(items: Material[]) {
    queue.current.push(...items);
    pump();
  }
  return { enqueue, pending, cancel };
}
