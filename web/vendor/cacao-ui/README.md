# Cacao UI

React 18 components with optional CSS. The package has no mount, global
styles, theme manager, server or WebSocket. Import Button, Switch, FormField, LoadingState,
EmptyState, Badge, Stat, Meter and KeyValue from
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

Switch is a controlled, non-submitting button. Give it an accessible name with
`aria-label` or `aria-labelledby`. Its ref points to the native button.
The host receives the next boolean via `onChange` and owns persistence.

FormField takes one input, select or textarea and places its label, hint and
error alongside it. It preserves the input ref, ID and existing description
references. Use `slots.label`, `slots.hint` or `slots.error` for class names.

```jsx
<Switch aria-label="Notifications" checked={enabled} onChange={setEnabled} />
<FormField label="Folder" hint="Use a local path" error={error}>
  <input ref={folder} name="folder" />
</FormField>
```

LoadingState announces its children in a status region. Pass an optional
decorative `indicator` with `aria-hidden`. EmptyState renders `title` as a
level-two heading, then an optional `description` and any action children.
Supply translated text and actions in the host. No component starts a request.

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

## Optional Sass layouts

Use the layout module with Dart Sass and a package importer or bundler.
The mixins only emit declarations in the selector where you include them.
No stylesheet, runtime or compiler is added to your app on import.

```scss
@use '@cacao/ui/layout.scss' as layout;

.preferences { @include layout.stack(var(--section-gap)); }
.page-header { @include layout.heading(1rem, $wrap: true); }
.save-actions { @include layout.actions(.5rem, $justify: flex-end); }
```

`stack()` makes a column and leaves the gap alone unless you supply one.
`heading` aligns the bottom edges and puts space between the title and actions.
`actions` centers items vertically and wraps in source order. The host owns
the spacing scale, minimum widths, breakpoints and container queries.
