import { Children, cloneElement, createElement as h, forwardRef, Fragment, useId } from 'react';

// The host owns the action and its lifetime. A pending action is also disabled.
export const Button = /* @__PURE__ */ forwardRef(function Button(
  { type = 'button', disabled = false, pending = false, ...props }, ref,
) {
  return h('button', { ...props, ref, type, disabled: disabled || pending,
    'aria-busy': pending || props['aria-busy'] });
});

// A controlled switch. The host owns its name, value and persistence.
export const Switch = /* @__PURE__ */ forwardRef(function Switch(
  { checked, onChange, ...props }, ref,
) {
  return h('button', { ...props, ref, type: 'button', role: 'switch',
    'aria-checked': Boolean(checked), onClick: () => onChange?.(!checked) });
});

// Keep the label, control and messages as siblings in the host's layout.
export function FormField({ label, hint, error, children, slots = {} }) {
  const generatedId = useId();
  const control = Children.only(children);
  const id = control.props.id || generatedId;
  const describedBy = [
    control.props['aria-describedby'], hint && id + '-hint', error && id + '-error',
  ].filter(Boolean).join(' ') || undefined;
  return h(Fragment, null,
    h('label', { htmlFor: id, className: slots.label }, label),
    cloneElement(control, { id, 'aria-describedby': describedBy,
      'aria-invalid': error ? true : control.props['aria-invalid'] }),
    hint ? h('p', { id: id + '-hint', className: slots.hint }, hint) : null,
    error ? h('p', { id: id + '-error', className: slots.error, role: 'alert' }, error) : null);
}

export function LoadingState({ indicator, children, ...root }) {
  return h('div', { ...root, role: 'status' }, indicator, h('p', null, children));
}

export function EmptyState({ title, description, children, ...root }) {
  return h('div', root, h('h2', null, title),
    description ? h('p', null, description) : null, children);
}

// Hosts using their own CSS supply the existing classes instead of combining skins.
export function Badge({ dot = false, dotClassName = 'cacao-dot', children, ...root }) {
  return h('span', { className: 'cacao-badge', ...root },
    dot ? h('span', { className: dotClassName, 'aria-hidden': true }) : null,
    children);
}

// Render native table structure. Hosts own formatting, sorting and pagination.
export function DisplayTable({ columns, rows, rowKey, ...root }) {
  return h('table', root,
    h('thead', null, h('tr', null, columns.map(({ key, className, label }) =>
      h('th', { key, className }, label)))),
    h('tbody', null, rows.map((row, index) =>
      h('tr', { key: rowKey ? rowKey(row, index) : index },
        columns.map(({ key, className, cell }) =>
          h('td', { key, className }, cell(row, index)))))));
}

// Each pair stays adjacent. A host can opt into a grouping div for a grid.
export function KeyValue({ rows = [], slots = {}, ...root }) {
  return h('dl', root, rows.map(({ id, label, value, tone }, index) => {
    const key = id ?? index;
    return h(slots.row ? 'div' : Fragment, slots.row ? { key, className: slots.row } : { key },
      h('dt', { className: slots.label }, label),
      h('dd', { className: slots.value, 'data-tone': tone }, value));
  }));
}

export function Stat({ label, value, unit, delta, caption, slots = {}, ...root }) {
  const Tag = slots.tag || 'span';
  return h('div', { className: 'cacao-stat', ...root },
    label == null ? null : h('div', { className: slots.label || 'cacao-label' }, label),
    h(Tag, { className: slots.value || 'cacao-value' }, value,
      unit == null ? null : h('span', { className: slots.unit || 'cacao-unit' }, unit)),
    delta == null ? null : h(Tag, { className: slots.delta || 'cacao-delta', ...slots.deltaProps }, delta),
    caption == null ? null : h(Tag, { className: slots.caption || 'cacao-caption' }, caption));
}

// In unbounded mode preserve legacy Cacao CSS widths. Never emit nonfinite CSS.
export function Meter({ percent, header, footer, label, slots = {}, unbounded = false,
  semantics = true, roundValue = false, ...root }) {
  const n = Number(percent);
  const value = Number.isFinite(n) ? (unbounded ? n : Math.max(0, Math.min(n, 100))) : 0;
  const aria = semantics ? {
    role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100,
    'aria-valuenow': roundValue ? Math.round(value) : value,
  } : {};
  return h('div', { className: 'cacao-meter', ...root }, header,
    h('div', { className: slots.track || 'cacao-track', ...aria },
      h(slots.fillTag || 'span', { className: slots.fill === null ? undefined : slots.fill || 'cacao-fill',
        style: { width: value + '%' } })), footer);
}
