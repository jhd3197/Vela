/*
Adapted from Vela Dialog.
MIT License

Copyright (c) 2025 Vela Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { createElement as h, useLayoutEffect, useRef } from 'react';

// Scroll locking belongs to the owner document. Several dialogs can be
// mounted by independent roots, and the first one may close before the last.
const locks = new WeakMap();
function lockScroll(doc) {
  let lock = locks.get(doc);
  if (!lock) {
    lock = { count: 0, overflow: doc.documentElement.style.overflow };
    locks.set(doc, lock);
    doc.documentElement.style.overflow = 'hidden';
  }
  lock.count++;
  return () => {
    if (--lock.count === 0) {
      doc.documentElement.style.overflow = lock.overflow;
      locks.delete(doc);
    }
  };
}

// A client-side native modal. Portal placement and the choice to update
// open after a close request both belong to the host.
export function Dialog({
  open, onClose, pending = false, closeOnBackdrop = false,
  initialFocusRef, returnFocusRef, contentRef, children, ...props
}) {
  const ref = useRef(null);
  const outsidePress = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    const dialog = ref.current;
    const doc = dialog.ownerDocument;
    const opener = doc.activeElement;
    const fallback = returnFocusRef?.current;
    outsidePress.current = false;
    dialog.showModal();
    const unlock = lockScroll(doc);
    initialFocusRef?.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      unlock();
      const target = opener?.isConnected ? opener : fallback;
      if (target?.isConnected) target.focus?.({ preventScroll: true });
    };
  }, [open, initialFocusRef, returnFocusRef]);

  function requestClose(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!pending) onClose();
  }
  function outside(event) {
    const panel = contentRef?.current || ref.current;
    const { left, right, top, bottom } = panel.getBoundingClientRect();
    return event.clientX < left || event.clientX > right ||
      event.clientY < top || event.clientY > bottom;
  }

  return h('dialog', {
    ...props, ref, 'aria-modal': true, 'aria-busy': pending || undefined,
    closedby: pending ? 'none' : 'closerequest',
    onKeyDown(event) {
      // Consume Escape even while pending, before native close processing.
      if (event.key === 'Escape') requestClose(event);
    },
    onCancel: requestClose,
    onPointerDown(event) {
      event.stopPropagation();
      outsidePress.current = closeOnBackdrop && outside(event);
    },
    onPointerCancel() { outsidePress.current = false; },
    onClick(event) {
      event.stopPropagation();
      const startedOutside = outsidePress.current;
      outsidePress.current = false;
      if (closeOnBackdrop && startedOutside && outside(event) && !pending) onClose();
    },
  }, children);
}
