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

DisplayTable renders one native header row and every supplied body row.
Give each column a unique key, a label, a cell renderer and an optional
class name shared by its header and cells. Supply rowKey for reorderable
rows. The default uses position. Hosts provide formatting, overflow,
empty states, sorting and pagination.

~~~jsx
<DisplayTable aria-label="Storage" rows={disks} rowKey={disk => disk.id}
  columns={[{ key: 'size', label: 'Size', className: 'numeric',
    cell: disk => formatBytes(disk.size) }]} />
~~~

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

## Native dialogs

Import `Dialog` from `@cacao/ui/dialog` in a browser with native
`showModal()` support. Supply an accessible name, a stable initial focus
ref and a controlled open state. The host owns any portal, styling and actions.

```jsx
<Dialog open={open} aria-labelledby="question" initialFocusRef={cancel}
  pending={saving} onClose={() => setOpen(false)}>
  <h2 id="question">Save draft?</h2>
  <Button ref={cancel} disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
  <Button pending={saving} onClick={save}>Save</Button>
</Dialog>
```

Escape and native cancel request closure. Set `closeOnBackdrop` to include
a press and release outside the panel. For a full-screen shell pass the inner
panel as `contentRef`. While pending, dismissal requests are ignored. Disable
your own buttons and guard asynchronous actions in the host. Close by changing
`open` or unmounting. Avoid native form dismissal or calling `close()` directly.
Nested dialogs share the document scroll lock. Focus returns to the opener,
or to `returnFocusRef` if the opener was removed.

## Notification queues

Import `useToastQueue` from `@cacao/ui/feedback` once in the host that owns
the messages. Call `pushToast(message, kind)` to append an item. The default
kind is `error`. Render `toasts` in a persistent live region with a native
dismiss button for each item. Give each button a stable key, an accessible
name and `{...toastProps(item.id)}`. The host chooses its own wording,
announcement priority, styling and placement. Use `dismissToast(id)` to
remove a message programmatically.

Each message has an independent five-second lifetime. Pass a duration in
milliseconds to configure it. Keyboard focus and mouse hover hold the
message until both leave, then the countdown starts over. Unmounting the
queue clears pending timers.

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
