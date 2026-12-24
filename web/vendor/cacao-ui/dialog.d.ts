import type { DialogHTMLAttributes, ReactElement, RefObject } from 'react';

export type DialogProps = Omit<DialogHTMLAttributes<HTMLDialogElement>,
  'open' | 'onClose' | 'onKeyDown' | 'onCancel' | 'onPointerDown' | 'onPointerCancel' | 'onClick'
> & {
  open: boolean;
  onClose: () => void;
  pending?: boolean;
  closeOnBackdrop?: boolean;
  initialFocusRef?: RefObject<HTMLElement>;
  returnFocusRef?: RefObject<HTMLElement>;
  contentRef?: RefObject<HTMLElement>;
};

export function Dialog(props: DialogProps): ReactElement;
