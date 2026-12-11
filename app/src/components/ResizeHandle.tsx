import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { PANE_DEFAULT, PANE_LIMITS, useStore, type Pane } from '../store';

const LABEL: Record<Pane, string> = { chat: 'Resize the chat', detail: 'Resize the details' };
const KEY_STEP = 24;

/** The draggable edge between a side pane and the graph. Drag it, or focus it and use the arrow keys. */
export function ResizeHandle({ pane }: { pane: Pane }) {
  const width = useStore((s) => (pane === 'chat' ? s.chatWidth : s.detailWidth));
  const setPaneWidth = useStore((s) => s.setPaneWidth);
  const drag = useRef<{ x: number; width: number } | null>(null);
  // The chat grows as its edge moves right; the details pane grows as its edge moves left.
  const direction = pane === 'chat' ? 1 : -1;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width };
    document.body.classList.add('resizing');
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setPaneWidth(pane, drag.current.width + (e.clientX - drag.current.x) * direction);
  };
  const stop = () => {
    drag.current = null;
    document.body.classList.remove('resizing');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: KEY_STEP * direction, ArrowLeft: -KEY_STEP * direction }[e.key];
    if (step) {
      e.preventDefault();
      setPaneWidth(pane, width + step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPaneWidth(pane, PANE_DEFAULT[pane]);
    }
  };

  return (
    <div
      className={`resize-handle resize-handle-${pane}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={LABEL[pane]}
      aria-valuenow={Math.round(width)}
      aria-valuemin={PANE_LIMITS[pane][0]}
      aria-valuemax={PANE_LIMITS[pane][1]}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => setPaneWidth(pane, PANE_DEFAULT[pane])}
      onKeyDown={onKeyDown}
    />
  );
}
