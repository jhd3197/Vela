# Cacao UI

React 18 components with optional CSS. The package has no mount, global
styles, theme manager, server or WebSocket. Import Button, Badge, Stat, Meter and KeyValue from
`@cacao/ui`. Supply your own classes and slots or explicitly import
`@cacao/ui/styles.css` and override the variables in `@cacao/ui/tokens` in a
local theme scope. Import Icon from `@cacao/ui/icons` with a trusted map of
local glyphs. Hosts own value formatting, action handlers and accessibility labels.

Button forwards its ref to a native button and defaults to `type="button"`.
Set `type="submit"` for a form action. Set `pending` while waiting for a response
to disable the button and expose `aria-busy`. The host supplies the class name,
label and handler, guards against duplicate actions and clears pending on
success or error. Use a link for navigation.

```jsx
<Button type="submit" className="save" pending={saving}>Save</Button>
```

KeyValue renders a description list. Pass formatted labels and values, an optional
stable row ID and an optional tone applied to the value. Rows are uncapped.
The host decides what to show for empty data. By default each `dt` and `dd`
is a direct child of the list. Give `slots.row` a class name to wrap each pair
in a `div`. The component adds no CSS.

```jsx
<KeyValue
  className="capacity"
  slots={{ row: 'pair', label: 'name', value: 'reading' }}
  rows={[{ id: 'free', label: 'Free', value: '12 GB' }]}
/>
```
