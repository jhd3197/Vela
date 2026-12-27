import { useState } from 'react';
import { X } from '@phosphor-icons/react';
import { api } from '../api.js';
import { useApps } from '../store.jsx';
import AppIcon from './AppIcon.jsx';
import Drawer from './ui/Drawer.jsx';
import WebsitePhoneHandoff from './WebsitePhoneHandoff.jsx';

export default function WebsiteListingDrawer({ website, onClose }) {
  const { apps, refreshApps } = useApps();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const connected = apps?.find((app) => app.kind === 'connected-web' && app.url === website.url);

  async function connect() {
    setPending(true);
    setError('');
    try {
      await api.addWebApp({ name: website.name, url: website.url, color: website.color });
      await refreshApps();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Drawer open onClose={onClose} pending={pending} aria-label={`${website.name} details`}>
      <div className="drawer-header">
        <div className="drawer-title-row">
          <AppIcon app={website} size={52} />
          <div>
            <h2 className="drawer-name">{website.name}</h2>
            <p className="drawer-meta">Hosted website · {website.category}</p>
          </div>
        </div>
        <button
          className="drawer-close"
          onClick={onClose}
          disabled={pending}
          aria-label="Close details"
        >
          <X size={20} />
        </button>
      </div>
      <div className="drawer-body">
        <section className="drawer-section">
          <p className="drawer-description">{website.description}</p>
          <dl className="drawer-facts">
            <dt>By</dt>
            <dd>{website.author}</dd>
            <dt>Address</dt>
            <dd className="connected-app-address">{website.url}</dd>
            <dt>Account and data</dt>
            <dd>Kept by the website, separately from Vela.</dd>
          </dl>
        </section>
        <WebsitePhoneHandoff name={website.name} url={website.url} />
      </div>
      <div className="drawer-footer">
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          {connected ? (
            <span role="status">Added to Vela</span>
          ) : (
            <button className="btn btn-primary" onClick={connect} disabled={pending}>
              {pending ? 'Adding…' : 'Add to Vela'}
            </button>
          )}
        </div>
        <p>Adding to Vela saves a dashboard shortcut. It does not install or host the website.</p>
      </div>
    </Drawer>
  );
}
