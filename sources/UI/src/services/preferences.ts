import { configureAPI } from './api';

const base = import.meta.env.VITE_API_URL || '';
export const defaultSettings = {
  apiBaseUrl: base.includes('api:') || base.includes('://api') ? '' : base,
  apiKey: import.meta.env.VITE_API_KEY || 'test-api-key-12345',
  confidenceThreshold: 0.7,
  autoRefreshMetrics: true,
};

// Session-only so neither keys nor a custom destination persist to the next visit.
let settings = defaultSettings;
export function getSettings() {
  return settings;
}
export function applySettings(value: typeof settings) {
  const base = value.apiBaseUrl.trim().replace(/\/+$/, '');
  if (base && base !== defaultSettings.apiBaseUrl) {
    const url = new URL(base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error('Invalid API endpoint');
  }
  const next = { ...value, apiBaseUrl: base };
  if (
    next.apiBaseUrl !== settings.apiBaseUrl ||
    next.apiKey !== settings.apiKey
  )
    configureAPI(base, next.apiKey);
  settings = next;
}
