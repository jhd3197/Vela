import { createElement as h, forwardRef, Fragment } from 'react';

// The host owns the action and its lifetime. A pending action is also disabled.
export const Button = /* @__PURE__ */ forwardRef(function Button(
  { type = 'button', disabled = false, pending = false, ...props }, ref,
) {
  return h('button', { ...props, ref, type, disabled: disabled || pending,
    'aria-busy': pending || props['aria-busy'] });
});

// Hosts using their own CSS supply the existing classes instead of combining skins.
export function Badge({ dot = false, dotClassName = 'cacao-dot', children, ...root }) {
  return h('span', { className: 'cacao-badge', ...root },
    dot ? h('span', { className: dotClassName, 'aria-hidden': true }) : null,
    children);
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
