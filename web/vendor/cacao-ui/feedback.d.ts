import type { ButtonHTMLAttributes, ReactNode } from 'react';

export interface Toast {
  id: number;
  message: ReactNode;
  kind: string;
}

export declare function useToastQueue(duration?: number): {
  toasts: Toast[];
  pushToast: (message: ReactNode, kind?: string) => void;
  dismissToast: (id: number) => void;
  toastProps: (id: number) => ButtonHTMLAttributes<HTMLButtonElement>;
};
