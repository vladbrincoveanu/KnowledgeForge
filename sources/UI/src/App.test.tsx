/* @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from './App';
import CheckoutDemo from './@components/architecture-map/CodeArchitectureViewer/CheckoutDemo';

const { wsServiceMock } = vi.hoisted(() => ({
  wsServiceMock: {
    connect: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}));
vi.mock('./services/api', () => ({ wsService: wsServiceMock }));
vi.mock(
  './@components/architecture-map/CodeArchitectureViewer/CodeArchitectureViewer',
  () => ({ default: () => <div>Mock architecture viewer</div> }),
);

describe('App routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.pushState({}, '', '/');
  });
  afterEach(cleanup);

  it('shows the product at the root and opens the actual workspace and source', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your software architecture, mapped.',
    );
    expect(
      screen.getAllByRole('link', { name: 'Map my codebase' })[0],
    ).toHaveAttribute('href', '/workspace');
    expect(
      screen.getByRole('link', { name: /KnowledgeForge on GitHub/ }),
    ).toHaveAttribute(
      'href',
      'https://github.com/vladbrincoveanu/KnowledgeForge',
    );
    expect(wsServiceMock.connect).not.toHaveBeenCalled();
  });
  it('keeps the graph and inspector on the same level and follows dependencies', () => {
    render(<App />);
    const inspector = screen.getByRole('group', {
      name: 'Checkout architecture',
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Code' })[0]);
    expect(inspector).toHaveTextContent('ChargeService');
    fireEvent.click(screen.getByLabelText('Inspect Ledger'));
    expect(inspector).toHaveTextContent('Persists a single transaction');
    fireEvent.click(
      within(inspector)
        .getAllByRole('button', { name: 'ChargeService' })
        .at(-1)!,
    );
    expect(inspector).toHaveTextContent('Coordinates payment authorization');
    fireEvent.click(
      within(inspector).getByRole('button', { name: 'Business' }),
    );
    expect(screen.getByLabelText('Inspect Customer')).toBeInTheDocument();
  });
  it('identifies the demo, lets the user inspect it and retries a connection', () => {
    const retry = vi.fn();
    render(<CheckoutDemo retry={retry} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'This demo uses a checkout system',
    );
    fireEvent.click(screen.getByLabelText('Inspect Database'));
    expect(
      screen.getByRole('group', { name: 'Checkout architecture' }),
    ).toHaveTextContent('Stores the order ID');
    fireEvent.click(screen.getByRole('button', { name: 'Retry connection' }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it('prevents a queued access token from being sent to a different server', async () => {
    window.history.pushState({}, '', '/workspace');
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Repository URL'), {
      target: { value: 'https://github.com/acme/shop' },
    });
    fireEvent.change(screen.getByLabelText(/Access token/), {
      target: { value: 'example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    fireEvent.change(await screen.findByLabelText('API base URL'), {
      target: { value: 'https://api.example.org' },
    });
    expect(screen.getByLabelText('API key')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'clear private sources',
    );
  });
  it('opens the architecture viewer directly', async () => {
    window.history.pushState({}, '', '/code-architecture');
    render(<App />);
    expect(
      await screen.findByText('Mock architecture viewer'),
    ).toBeInTheDocument();
    expect(wsServiceMock.connect).toHaveBeenCalledTimes(1);
  });
  it('keeps the queue when navigating within the workspace', async () => {
    window.history.pushState({}, '', '/workspace');
    render(<App />);
    const url = await screen.findByLabelText('Repository URL');
    fireEvent.change(url, {
      target: { value: 'https://github.com/acme/shop' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByLabelText('API key')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Workspace' }));
    expect(
      await screen.findByText('https://github.com/acme/shop'),
    ).toBeInTheDocument();
  });
});
