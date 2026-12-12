import React, { useState } from 'react';
import {
  defaultSettings,
  getSettings,
  applySettings,
} from '@/services/preferences';

import { useRepos } from '../../upload-extract/RepoProvider/RepoProvider';
import './Settings.scss';

export default function Settings() {
  const { repos } = useRepos();
  const destinationLocked = repos.some(
    (repo) =>
      repo.archive ||
      repo.token ||
      ['pending', 'uploading', 'scanning'].includes(repo.status),
  );

  const [draft, setDraft] = useState(getSettings);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  function update(patch: Partial<typeof draft>) {
    setDraft({ ...draft, ...patch });
    setDirty(true);
    setSaved(false);
    setError('');
  }
  return (
    <form
      className="settings-content"
      onSubmit={(event) => {
        event.preventDefault();
        try {
          if (
            destinationLocked &&
            draft.apiBaseUrl !== getSettings().apiBaseUrl
          ) {
            setError(
              'Finish any scans and clear private sources in the workspace before changing servers.',
            );
            return;
          }
          applySettings(draft);
          setDirty(false);
          setSaved(true);
        } catch {
          setError('Use a valid HTTP or HTTPS server URL.');
        }
      }}
    >
      <section className="work-card setting-group">
        <h2>API connection</h2>
        <div className="setting-item">
          <label htmlFor="api-base-url">API base URL</label>
          <input
            id="api-base-url"
            type="url"
            placeholder={window.location.origin}
            value={draft.apiBaseUrl}
            onChange={(event) =>
              update({ apiBaseUrl: event.target.value, apiKey: '' })
            }
          />
          <small>
            Leave blank to use this site’s API. Only enter a server you trust
            with your source code.
          </small>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="setting-item">
          <label htmlFor="api-key">API key</label>
          <input
            id="api-key"
            autoComplete="off"
            type="password"
            value={draft.apiKey}
            onChange={(event) => update({ apiKey: event.target.value })}
          />
          <small>
            The key stays in memory until you reload or close this page.
          </small>
        </div>
      </section>
      <section className="work-card setting-group">
        <h2>Review preferences</h2>
        <div className="setting-item">
          <label htmlFor="confidence-threshold">
            Highlight confidence below{' '}
            <output>{Math.round(draft.confidenceThreshold * 100)}%</output>
          </label>
          <input
            id="confidence-threshold"
            type="range"
            min="0.1"
            max="1"
            step="0.1"
            value={draft.confidenceThreshold}
            onChange={(event) =>
              update({ confidenceThreshold: Number(event.target.value) })
            }
          />
        </div>
        <div className="setting-item">
          <label>
            <input
              id="auto-refresh"
              type="checkbox"
              checked={draft.autoRefreshMetrics}
              onChange={(event) =>
                update({ autoRefreshMetrics: event.target.checked })
              }
            />
            Auto-refresh review metrics
          </label>
        </div>
      </section>
      <div className="settings-actions">
        {saved && <span role="status">Settings applied</span>}
        <button type="button" onClick={() => update(defaultSettings)}>
          Reset to defaults
        </button>
        <button type="submit" className="btn-save-settings" disabled={!dirty}>
          Save settings
        </button>
      </div>
    </form>
  );
}
