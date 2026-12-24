import { useCallback, useEffect, useRef, useState } from 'react';

// Keep lifetime with the queue so route changes cannot reset every timer.
// Focus and hover can overlap. Resume only once both have left the button.
export function useToastQueue(duration = 5000) {
  const [toasts, setToasts] = useState([]);
  const sequence = useRef(0);
  const timers = useRef(new Map());

  const dismissToast = useCallback(id => {
    clearTimeout(timers.current.get(id)?.timer);
    timers.current.delete(id);
    setToasts(items => items.filter(item => item.id !== id));
  }, []);

  const pushToast = useCallback((message, kind = 'error') => {
    const id = ++sequence.current;
    setToasts(items => [...items, { id, message, kind }]);
  }, []);

  useEffect(() => {
    const entries = timers.current;
    return () => {
      for (const entry of entries.values()) clearTimeout(entry.timer);
      entries.clear();
    };
  }, []);

  const schedule = useCallback((id, entry) => {
    clearTimeout(entry.timer);
    if (!entry.focus && !entry.hover) {
      entry.timer = setTimeout(() => dismissToast(id), duration);
    }
  }, [duration, dismissToast]);

  useEffect(() => {
    for (const { id } of toasts) {
      if (!timers.current.has(id)) {
        const entry = {};
        timers.current.set(id, entry);
        schedule(id, entry);
      }
    }
  }, [toasts, schedule]);

  const toastProps = useCallback(id => {
    const hold = (reason, value) => {
      const entry = timers.current.get(id);
      if (!entry) return;
      entry[reason] = value;
      schedule(id, entry);
    };
    return {
      type: 'button',
      onClick: () => dismissToast(id),
      onFocus: () => hold('focus', true),
      onBlur: () => hold('focus', false),
      onMouseEnter: () => hold('hover', true),
      onMouseLeave: () => hold('hover', false),
    };
  }, [dismissToast, schedule]);

  return { toasts, pushToast, dismissToast, toastProps };
}
