import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { ConfirmContext } from '../hooks/useConfirm.js';
import { useAsyncAction } from '../hooks/useAsyncAction.js';
import Button from './ui/Button.jsx';
import Dialog from './ui/Dialog.jsx';

// The one confirmation dialog for the whole dashboard.
//
// It is built on `ui/Dialog`, which already owns focus containment, returning
// focus to whatever opened it, Escape, and refusing to dismiss while pending —
// so this only has to decide what the dialog says and what the answer means.
// Cancel takes the initial focus: it is the safe half of the question.
export default function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const asking = useRef(false);
  const confirm = useCallback((options = {}) => {
    // Two callers in a single render must not replace an unanswered prompt
    // and leave its promise unresolved.
    if (asking.current) return Promise.resolve(false);
    asking.current = true;
    return new Promise((resolve) => {
      setRequest({
        title: 'Are you sure?',
        message: '',
        confirmText: 'Confirm',
        cancelText: 'Cancel',
        variant: 'danger',
        ...options,
        settle(answer) {
          asking.current = false;
          setRequest(null);
          resolve(answer);
        },
      });
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && <Confirmation request={request} />}
    </ConfirmContext.Provider>
  );
}

// Give each prompt its own action guard, error and focus lifetime.
function Confirmation({ request }) {
  const { pending, error, run } = useAsyncAction();
  const cancelRef = useRef(null);
  const titleId = useId();
  useLayoutEffect(() => {
    // While busy both buttons were disabled, so focus may be on the page.
    if (error) cancelRef.current?.focus({ preventScroll: true });
  }, [error]);

  const accept = async () => {
    if (!request.onConfirm) {
      request.settle(true);
      return;
    }
    const result = await run(async () => {
      try {
        await request.onConfirm();
      } catch (failure) {
        throw failure || new Error('That did not work. Try again.');
      }
    });
    if (result) request.settle(true);
  };

  return (
    <Dialog
      open
      pending={pending}
      initialFocusRef={cancelRef}
      aria-labelledby={titleId}
      onClose={() => request.settle(false)}
    >
      <h2 id={titleId}>{request.title}</h2>
      {request.message && <p>{request.message}</p>}
      {error && (
        <p className="inline-error" role="alert">
          {error.message || 'That did not work. Try again.'}
        </p>
      )}
      <div className="form-actions">
        <Button ref={cancelRef} onClick={() => request.settle(false)} disabled={pending}>
          {request.cancelText}
        </Button>
        <Button variant={request.variant} pending={pending} onClick={accept}>
          {pending ? request.pendingText || 'Working…' : request.confirmText}
        </Button>
      </div>
    </Dialog>
  );
}
