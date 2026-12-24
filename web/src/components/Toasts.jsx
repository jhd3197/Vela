import { useRef } from 'react';

export default function Toasts({ toasts, toastProps }) {
  const origin = useRef(null);
  return (
    <div
      className="toast-stack"
      role="status"
      aria-label="Notifications"
      aria-atomic="false"
      aria-relevant="additions"
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          origin.current = event.relatedTarget;
      }}
    >
      {toasts.map(({ id, kind, message }) => {
        const props = toastProps(id);
        return (
          <button
            key={id}
            className={`toast toast-${kind}`}
            {...props}
            onClick={(event) => {
              const item = event.currentTarget;
              const next = item.nextElementSibling || item.previousElementSibling || origin.current;
              props.onClick(event);
              if (item === document.activeElement) next?.focus();
            }}
          >
            <span className="sr-only">Dismiss notification </span>
            {message}
          </button>
        );
      })}
    </div>
  );
}
