import { useLayoutEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { useReadingSwipe, type ReadingNavigation } from './ReadingSteps';

// A note can sit on top of a reader and a detail dialog. They can unmount
// together (direct drafting), in any order.
let openDialogs = 0;
let initialOverflow = '';

interface ModalProps {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  headerActions?: ReactNode;
  onStep?: ReadingNavigation['onStep'];
  bodyRef?: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  wide?: boolean;
}

export function Modal({ title, children, footer, headerActions, onStep, bodyRef, onClose, wide = false }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const swipe = useReadingSwipe(onStep);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (openDialogs++ === 0) initialOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    const adjust = () => {
      if (!viewport) return;
      dialog.style.setProperty('--viewport-height', viewport.height + 'px');
      dialog.style.setProperty('--viewport-bottom', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px');
    };
    adjust();
    viewport?.addEventListener('resize', adjust);
    viewport?.addEventListener('scroll', adjust);
    return () => {
      viewport?.removeEventListener('resize', adjust);
      viewport?.removeEventListener('scroll', adjust);
      dialog.close();
      if (--openDialogs === 0) document.body.style.overflow = initialOverflow;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal-wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); closeRef.current(); }}
      onClick={(event) => { if (event.target === event.currentTarget) closeRef.current(); }}
    >
      <div className="modal-card" {...swipe}>
        <header className="modal-head between">
          <h2 id={titleId}>{title}</h2>
          {headerActions}
          <button className="icon-button" type="button" aria-label="关闭" onClick={onClose}><X size={19} /></button>
        </header>
        <div ref={bodyRef} className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </dialog>
  );
}
