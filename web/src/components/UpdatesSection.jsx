import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowsClockwise } from '@phosphor-icons/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, relTime } from '../api.js';
import { copyText } from '../clipboard.js';
import { useApps } from '../store.jsx';
import Button from './ui/Button.jsx';
import Dialog from './ui/Dialog.jsx';
import {
  SettingRow,
  SettingsActions,
  SettingsGroup,
  SettingsNote,
  SettingsPage,
  SettingsStatus,
} from './settings/SettingsKit.jsx';

// Settings › Updates. The copy has to be exact about what leaves this
// computer, because one request a day to a third party is the only network
// call Vela makes on its own behalf — and the switch that stops it sits beside
// the sentence that describes it.
const DOWNLOADS = 'https://github.com/jhd3197/Vela/releases/latest';

// A device WebView deliberately blocks popups and off-origin navigation.
// Give the user the official address even when update checks are off.
function DesktopDownloads({ latest }) {
  const id = useId();
  const [copied, setCopied] = useState(null);
  return (
    <SettingsGroup
      title={latest ? `Vela ${latest} is available` : 'Vela Desktop downloads'}
      description="Paste this address into your browser. For installed Desktop, download Vela-Desktop-Setup.exe, close all devices and run the installer. Portable workspaces need their own matching build."
      footer={
        copied !== null && (
          <SettingsStatus tone={copied ? 'ok' : 'info'}>
            {copied ? 'Release link copied.' : 'Select and copy the address above.'}
          </SettingsStatus>
        )
      }
    >
      <SettingRow
        title="Vela releases page"
        htmlFor={id}
        control={
          <Button size="small" onClick={async () => setCopied(await copyText(DOWNLOADS))}>
            Copy release link
          </Button>
        }
      >
        <input id={id} readOnly value={DOWNLOADS} onFocus={(event) => event.target.select()} />
      </SettingRow>
    </SettingsGroup>
  );
}

// Release notes are written by the maintainer, but they are rendered as
// untrusted text all the same: images are dropped rather than fetched, and
// links open in a new tab with no referrer.
const MARKDOWN_COMPONENTS = {
  img: () => null,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
};

const CAPABILITY_NOTE = {
  installer: 'This copy was installed with the Windows installer.',
  portable: 'This is the portable Windows folder.',
  tarball: 'This copy was unpacked from a .tar.gz.',
  source: 'This is a source checkout, so `git pull` is how it updates.',
  container: 'This runs inside a container, so a new image tag is the update.',
};

// Capabilities Vela can install for you. The others get the download and an
// honest explanation instead of a button that would do nothing.
const CAN_INSTALL = new Set(['installer', 'portable', 'tarball']);

const WORKING_STATES = new Set([
  'downloading',
  'verifying',
  'backing-up',
  'applying',
  'restarting',
]);

const STEP_LABEL = {
  downloading: 'Downloading…',
  verifying: 'Checking the download…',
  'backing-up': 'Backing up first…',
  applying: 'Installing…',
  restarting: 'Vela is restarting…',
};

// While Vela restarts, its own dashboard is talking to a server that is going
// away and coming back. Polling /api/health is how the page knows it is back —
// and the version it answers with is how it knows the update worked.
function useRestartWatch(active, expected, onBack) {
  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const health = await api.health();
        if (cancelled) return;
        // Answering at all means it is up; the version says which one.
        onBack(health?.version);
      } catch {
        // Still down. That is expected for a while.
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, expected, onBack]);
}

export default function UpdatesSection({ onPendingChange }) {
  const { pushToast } = useApps();
  const [status, setStatus] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [job, setJob] = useState(null);
  const [report, setReport] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const cancelRef = useRef(null);
  const confirmTitle = useId();

  const busy = checking || saving || starting;
  useEffect(() => {
    onPendingChange?.('updates', busy);
    return () => onPendingChange?.('updates', false);
  }, [busy, onPendingChange]);

  const refresh = useCallback(() => {
    setLoadFailed(false);
    api
      .getUpdates()
      .then(setStatus)
      .catch(() => {
        setStatus(null);
        setLoadFailed(true);
      });
    api
      .updateJob()
      .then(setJob)
      .catch(() => setJob(null));
  }, []);

  useEffect(() => {
    refresh();
    // What happened to the update that ran before this start, if any.
    api
      .updateReport()
      .then((value) => setReport(value && value.outcome ? value : null))
      .catch(() => setReport(null));
  }, [refresh]);

  // While an update runs, its progress belongs to the engine, so the page
  // asks rather than assuming what the click it made is doing.
  useEffect(() => {
    if (!WORKING_STATES.has(job?.state)) return undefined;
    const timer = setInterval(() => {
      api
        .updateJob()
        .then(setJob)
        .catch(() => {
          // Vela is going away. The restart watch takes over from here.
        });
    }, 1000);
    return () => clearInterval(timer);
  }, [job?.state]);

  // Two different things: the overlay covers the whole update, because there
  // is nothing useful to do on this page while it runs. Polling /api/health
  // starts only once Vela is actually going away — during the download the
  // server is still answering, and a poll then would reload the page in the
  // middle of it.
  const working = WORKING_STATES.has(job?.state);
  const restarting = job?.state === 'applying' || job?.state === 'restarting';
  const onBack = useCallback((version) => {
    setJob(null);
    // The server that answered is the one to reload against.
    if (version) location.reload();
  }, []);
  useRestartWatch(restarting, status?.latest, onBack);

  const check = async () => {
    setChecking(true);
    try {
      setStatus(await api.checkUpdates());
    } catch (error) {
      pushToast(error.message || 'Vela could not check for updates.');
    } finally {
      setChecking(false);
    }
  };

  const save = async (change) => {
    setSaving(true);
    try {
      await api.updateSettings({ updates: change });
      refresh();
    } catch (error) {
      pushToast(error.message || 'Could not save that preference.');
    } finally {
      setSaving(false);
    }
  };

  const install = async () => {
    setStarting(true);
    try {
      setJob(await api.applyUpdate());
      setConfirming(false);
    } catch (error) {
      pushToast(error.message || 'Vela could not install the update.');
      refresh();
    } finally {
      setStarting(false);
    }
  };

  const rollback = async () => {
    setStarting(true);
    try {
      setJob(await api.rollbackUpdate());
    } catch (error) {
      pushToast(error.message || 'Vela could not go back.');
    } finally {
      setStarting(false);
    }
  };

  const installable = CAN_INSTALL.has(status?.capability);

  return (
    <SettingsPage id="settings-updates">
      <SettingsGroup
        title="This server"
        aside={
          <Button size="small" pending={checking} disabled={!status?.check || busy} onClick={check}>
            <ArrowsClockwise size={14} aria-hidden="true" />
            Check now
          </Button>
        }
        footer={
          <>
            {/* What the last update did, said once on the first visit after it. */}
            {report && (
              <SettingsStatus tone={report.outcome === 'updated' ? 'ok' : 'error'}>
                {report.outcome === 'updated'
                  ? `Updated to ${report.to}.`
                  : report.outcome === 'failed'
                    ? `The update to ${report.to} did not finish, and Vela is still on ${report.from}. Nothing was lost — your data was backed up first.`
                    : `The last update stopped: ${report.message}`}
              </SettingsStatus>
            )}
            {loadFailed && (
              <SettingsStatus tone="error">Could not load update settings.</SettingsStatus>
            )}
            {status?.error && (
              <SettingsStatus tone="error">
                Vela could not check for updates. {status.error}
              </SettingsStatus>
            )}
            {job?.state === 'error' && <SettingsStatus tone="error">{job.message}</SettingsStatus>}
            {status && !status.error && !status.available && (
              <SettingsNote>
                {!status.check
                  ? 'Vela is not checking for new versions.'
                  : status.latest
                    ? `Vela ${status.current} is the latest release.`
                    : status.checkedAt
                      ? 'Vela could not identify the latest release.'
                      : 'Vela has not checked yet.'}
              </SettingsNote>
            )}
          </>
        }
      >
        <SettingRow title="Version" value={status?.current || '—'} mono />
        <SettingRow
          title="Latest release"
          value={status?.latest || (status && !status.checkedAt ? 'Not checked' : '—')}
          mono
        />
        <SettingRow
          title="Last checked"
          value={status?.checkedAt ? relTime(status.checkedAt) : status ? 'Never' : '—'}
        />
        {loadFailed && (
          <SettingRow
            title="Reload update settings"
            control={
              <Button size="small" onClick={refresh}>
                Try again
              </Button>
            }
          />
        )}
        {/* Rolling back is offered only where there is a previous version kept. */}
        {installable && job?.rollback && (
          <SettingRow
            title="Previous version"
            description="Vela kept the version it replaced."
            control={
              <Button disabled={busy || working} onClick={rollback}>
                Go back to the previous version
              </Button>
            }
          />
        )}
      </SettingsGroup>

      {status?.capability === 'desktop' ? (
        <DesktopDownloads latest={status.available ? status.latest : null} />
      ) : (
        status?.available && (
          <SettingsGroup title={`Vela ${status.latest} is available`}>
            <SettingRow
              title="Update"
              description={`You are running ${status.current}. ${CAPABILITY_NOTE[status.capability] || ''}`}
              control={
                installable ? (
                  <Button
                    variant="primary"
                    disabled={busy || restarting}
                    onClick={() => setConfirming(true)}
                  >
                    Update now
                  </Button>
                ) : (
                  <a className="btn btn-primary" href={DOWNLOADS} target="_blank" rel="noreferrer">
                    {status.asset ? `Download ${status.asset.name}` : 'Open the releases page'}
                  </a>
                )
              }
            />
          </SettingsGroup>
        )
      )}

      {status?.available && status.notes && (
        <SettingsGroup title="Release notes">
          <div className="update-notes">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
              {status.notes}
            </ReactMarkdown>
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup title="Automatic updates">
        {/* The switch, next to the sentence that says exactly what it stops. */}
        <SettingRow
          title="Check for new versions"
          description="Once a day, Vela asks GitHub which release is newest — one anonymous request to github.com. It sends no identifier, no version report and nothing about your apps or your data. Turn this off and Vela makes no request at all; you can still check by hand from the releases page."
          toggle={{
            checked: Boolean(status?.check),
            disabled: busy || !status,
            onChange: () => save({ check: !status.check }),
          }}
        />
        {/* Installing without being asked is a bigger step than noticing, so it
            is its own choice and it is off until someone makes it. */}
        {status?.check && installable && (
          <SettingRow
            title="When an update is available"
            titleId="update-mode-label"
            description={`Installing automatically happens at ${String(status.hour).padStart(2, '0')}:00, and only when nothing is running: no open app, no automation, and no failing health check. Otherwise Vela waits and tries the next day.`}
            control={
              <div className="seg" role="group" aria-labelledby="update-mode-label">
                {[
                  ['notify', 'Tell me'],
                  ['auto', 'Install automatically'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={status.mode === value}
                    disabled={busy}
                    className={`seg-opt${status.mode === value ? ' seg-opt-active' : ''}`}
                    onClick={() => save({ mode: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
          />
        )}
      </SettingsGroup>

      {/* Installing replaces Vela with another copy of Vela, so it says what
          will happen before it starts. */}
      <Dialog
        open={confirming}
        aria-labelledby={confirmTitle}
        onClose={() => setConfirming(false)}
        pending={starting}
        initialFocusRef={cancelRef}
      >
        <h2 id={confirmTitle}>Install Vela {status?.latest}?</h2>
        <SettingsNote>
          Vela will download the release, check it against its published checksum, back itself up,
          then close and reopen as the new version. Save your work first. This page reconnects when
          Vela restarts.
        </SettingsNote>
        <SettingsActions>
          <Button ref={cancelRef} disabled={starting} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button variant="primary" pending={starting} onClick={install}>
            Install it
          </Button>
        </SettingsActions>
      </Dialog>

      {/* The restart overlay. Not a dialog to dismiss: there is nothing to do
          but wait, and the page reloads itself when Vela answers again. */}
      {working && (
        <div className="update-overlay" role="status" aria-live="assertive">
          <div className="update-overlay-card">
            <div className="spinner" aria-hidden="true" />
            <h2>{STEP_LABEL[job.state] || 'Updating…'}</h2>
            {typeof job.percent === 'number' && job.state === 'downloading' && (
              <div
                className="update-progress"
                role="progressbar"
                aria-valuenow={job.percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${job.percent}%` }} />
              </div>
            )}
            <SettingsNote>
              Vela is closing and reopening as {status?.latest}. This page reconnects on its own.
            </SettingsNote>
          </div>
        </div>
      )}
    </SettingsPage>
  );
}
