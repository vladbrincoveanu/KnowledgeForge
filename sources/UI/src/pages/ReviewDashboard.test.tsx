/* @vitest-environment jsdom */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { reviewService } from '../services/reviewService';
import { ReviewDashboard } from './ReviewDashboard';

vi.mock('../services/reviewService', () => ({
  reviewService: { listPending: vi.fn(), bulkApprove: vi.fn() },
}));
afterEach(cleanup);

it('applies bulk approval to the run on display when viewing latest', async () => {
  vi.mocked(reviewService.listPending)
    .mockResolvedValueOnce({
      total: 1,
      items: [
        {
          id: 'item-1',
          extraction_run_id: 'checkout-41',
          field: 'Owner',
          candidate_values: ['Payments'],
          llm_suggestion: 'Payments',
          confidence: 0.91,
          evidence: [],
          status: 'pending',
          reviewer_note: null,
          created_at: '',
          updated_at: '',
        },
      ],
    })
    .mockResolvedValueOnce({ items: [], total: 0 });
  render(<ReviewDashboard />);
  await screen.findByText('Owner');
  fireEvent.click(screen.getByRole('button', { name: /Bulk approve/ }));
  await screen.findByText('No pending items in this run.');
  expect(reviewService.bulkApprove).toHaveBeenCalledWith('checkout-41');
});
