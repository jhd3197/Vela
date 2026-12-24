import type {
  ButtonHTMLAttributes, ForwardRefExoticComponent, HTMLAttributes, ReactElement, ReactNode, RefAttributes,
} from 'react';
export const Button: ForwardRefExoticComponent<
  ButtonHTMLAttributes<HTMLButtonElement> & RefAttributes<HTMLButtonElement> & { pending?: boolean }
>;
export const Switch: ForwardRefExoticComponent<
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'onClick' | 'type' | 'role' | 'aria-checked'>
  & RefAttributes<HTMLButtonElement> & { checked: boolean; onChange?: (checked: boolean) => void }
>;
export function FormField(props: {
  label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactElement;
  slots?: { label?: string; hint?: string; error?: string };
}): ReactElement;
export function LoadingState(props: Omit<HTMLAttributes<HTMLDivElement>, 'role'> & {
  indicator?: ReactNode; children: ReactNode;
}): ReactElement;
export function EmptyState(props: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  title: ReactNode; description?: ReactNode;
}): ReactElement;
export function Badge(props: HTMLAttributes<HTMLSpanElement> & {
  dot?: boolean; dotClassName?: string;
}): ReactElement;
export function DisplayTable<Row>(props: Omit<HTMLAttributes<HTMLTableElement>, 'children'> & {
  columns: readonly {
    key: string | number; label: ReactNode; className?: string;
    cell: (row: Row, index: number) => ReactNode;
  }[];
  rows: readonly Row[];
  rowKey?: (row: Row, index: number) => string | number;
}): ReactElement;

export function KeyValue(props: Omit<HTMLAttributes<HTMLDListElement>, 'children'> & {
  rows?: readonly { id?: string | number; label: ReactNode; value: ReactNode; tone?: string }[];
  slots?: { row?: string; label?: string; value?: string };
}): ReactElement;
export function Stat(props: HTMLAttributes<HTMLDivElement> & {
  value: ReactNode; label?: ReactNode; unit?: ReactNode; delta?: ReactNode; caption?: ReactNode;
  slots?: { tag?: 'div' | 'span'; label?: string; value?: string; unit?: string;
    delta?: string; caption?: string; deltaProps?: HTMLAttributes<HTMLElement> & Record<string, unknown> };
}): ReactElement;
export function Meter(props: HTMLAttributes<HTMLDivElement> & {
  percent: number; header?: ReactNode; footer?: ReactNode; label?: string;
  semantics?: boolean; roundValue?: boolean; unbounded?: boolean;
  slots?: {track?: string; fill?: string | null; fillTag?: 'div' | 'span'};
}): ReactElement;
