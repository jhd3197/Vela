import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { copyText } from '../clipboard.js';
import { isIOS } from '../pwa.js';
import { isIOSSafari } from '../phone-setup.js';

// Give a website its own Home Screen entry. The destination is the website's
// address, so its manifest, account, and storage remain separate from Vela's.
export default function WebsitePhoneHandoff({ name, url }) {
  const [copied, setCopied] = useState('');
  const iphone = isIOS();

  async function copyLink() {
    setCopied(
      (await copyText(url))
        ? 'Link copied. Open it on your phone.'
        : 'Select and copy the address, then open it on your phone.',
    );
  }

  return (
    <section className="drawer-section website-phone-handoff">
      <h3 className="drawer-section-title">Get {name} on your phone</h3>
      <p>Open this website on your phone to add its own icon to your Home Screen.</p>
      {!iphone && (
        <div className="website-phone-qr">
          <QRCodeSVG
            value={url}
            size={144}
            marginSize={3}
            title={`Scan to open ${name} on your phone`}
          />
          <span>Scan with your phone’s camera</span>
        </div>
      )}
      <label className="phone-link-label" htmlFor="website-phone-link">
        Website address
      </label>
      <input
        id="website-phone-link"
        className="phone-link"
        readOnly
        value={url}
        onFocus={(event) => event.target.select()}
      />
      <div className="actions">
        <button className="btn" type="button" onClick={copyLink}>
          Copy link
        </button>
        <a className="btn btn-primary" href={url} target="_blank" rel="noopener noreferrer">
          Open website
        </a>
      </div>
      {copied && <p role="status">{copied}</p>}
      {iphone ? (
        <p>
          {isIOSSafari()
            ? 'In Safari, open Share, choose Add to Home Screen, leave Open as Web App on, then tap Add.'
            : 'Open the copied address in Safari. There, open Share, choose Add to Home Screen, leave Open as Web App on, then tap Add.'}
        </p>
      ) : (
        <p>
          On iPhone, use Safari’s Share menu → Add to Home Screen. On Android, use your browser’s
          Install app or Add to Home Screen option.
        </p>
      )}
      <p>
        {name} signs in and stores data on its own website. Its Home Screen icon is separate from
        Vela.
      </p>
    </section>
  );
}
