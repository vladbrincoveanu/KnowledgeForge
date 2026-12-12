import React, { useEffect, useRef, useState } from 'react';
import { ListChecks, RotateCw } from 'lucide-react';
import { reviewService, type ReviewItem } from '../services/reviewService';

import { getSettings } from '../services/preferences';

export function ReviewDashboard() {
  const { confidenceThreshold, autoRefreshMetrics } = getSettings();
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [run, setRun] = useState('latest');
  const [input, setInput] = useState('latest');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<{ id: string; value: string } | null>(null);
  // The pending endpoint understands "latest". Mutations require the actual run.
  const displayedRun = items[0]?.extraction_run_id;
  const request = useRef(0);

  async function load(id: string) {
    const current = ++request.current;
    setBusy(true);
    setError('');
    try {
      const data = await reviewService.listPending(id);
      if (!Array.isArray(data?.items)) throw new Error();
      if (current !== request.current) return;
      setRun(id);
      setTotal(data.total);
      setItems(data.items);
      setEdit(null);
    } catch {
      if (current === request.current) {
        setError(
          'Could not load this review queue. Check the run ID and your API connection.',
        );
        setItems([]);
        setTotal(0);
      }
    } finally {
      if (current === request.current) setBusy(false);
    }
  }
  useEffect(() => {
    // Each load supersedes the last one, including Strict Mode's first request.
    void load('latest');
  }, []);
  useEffect(() => {
    if (!autoRefreshMetrics || busy || error || edit || run !== input) return;
    let active = true;
    const refresh = window.setInterval(async () => {
      const current = request.current;
      try {
        const data = await reviewService.listPending(run);
        if (
          active &&
          current === request.current &&
          Array.isArray(data?.items)
        ) {
          setItems(data.items);
          setTotal(data.total);
        }
      } catch {
        /* Keep the last confirmed items until the next refresh. */
      }
    }, 30000);
    return () => {
      window.clearInterval(refresh);
      active = false;
    };
  }, [autoRefreshMetrics, busy, error, edit, input, run]);
  async function change(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      await load(run);
    } catch {
      setError(
        'Could not save your review. Check your connection and try again.',
      );
      setBusy(false);
    }
  }
  return (
    <section className="work-card work-review">
      <form
        className="review-actions"
        onSubmit={(e) => {
          e.preventDefault();
          void load(input.trim());
        }}
      >
        <label>
          Run ID
          <input
            required
            placeholder="Extraction run ID"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <button disabled={busy || !input.trim()}>
          <RotateCw size={16} />
          Load
        </button>
        <button
          type="button"
          className="positive"
          disabled={busy || !displayedRun || input.trim() !== run}
          onClick={() =>
            displayedRun &&
            change(() => reviewService.bulkApprove(displayedRun))
          }
        >
          <ListChecks size={17} />
          Bulk approve ≥ 0.85
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {busy ? (
        <p role="status">Updating queue…</p>
      ) : !total ? (
        !error && <p>No pending items in this run.</p>
      ) : (
        <>
          <p>
            {total} pending {total === 1 ? 'item' : 'items'} in {displayedRun}
          </p>
          <div className="review-table">
            <table>
              <thead>
                <tr>
                  {[
                    'Field',
                    'Confidence',
                    'Candidates',
                    'AI suggestion',
                    'Evidence',
                    'Actions',
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.field}</td>
                    <td>
                      {item.confidence < confidenceThreshold ? (
                        <mark>{item.confidence.toFixed(2)}</mark>
                      ) : (
                        item.confidence.toFixed(2)
                      )}
                    </td>
                    <td>
                      {item.candidate_values.map((v) => (
                        <div key={v}>{v}</div>
                      ))}
                    </td>
                    <td>{item.llm_suggestion ?? '—'}</td>
                    <td>
                      {item.evidence.slice(0, 2).map((e, i) => (
                        <div key={i}>
                          <code>{e.source}</code> {e.snippet?.slice(0, 60)}
                        </div>
                      ))}
                    </td>
                    <td>
                      <div className="review-controls">
                        {edit?.id === item.id ? (
                          <>
                            <input
                              aria-label="Correct value"
                              placeholder="Correct value"
                              value={edit.value}
                              onChange={(e) =>
                                setEdit({ id: item.id, value: e.target.value })
                              }
                            />
                            <button
                              disabled={!edit.value.trim()}
                              className="positive"
                              onClick={() =>
                                change(() =>
                                  reviewService.override(item.id, edit.value),
                                )
                              }
                            >
                              Save
                            </button>
                            <button onClick={() => setEdit(null)}>
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="positive"
                              onClick={() =>
                                change(() => reviewService.approve(item.id))
                              }
                            >
                              Approve
                            </button>
                            <button
                              onClick={() =>
                                change(() => reviewService.reject(item.id))
                              }
                            >
                              Reject
                            </button>
                            <button
                              onClick={() =>
                                setEdit({ id: item.id, value: '' })
                              }
                            >
                              Override
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
