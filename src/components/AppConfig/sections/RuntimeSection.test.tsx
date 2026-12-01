import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RuntimeSection } from './RuntimeSection';
import type { SectionSaveState } from './types';

const save: SectionSaveState = { dirty: true, status: 'idle', onSave: jest.fn() };

const props = {
  approvalPolicy: 'approval-gated-writes',
  maxParallelToolCalls: 4,
  agentEvalCaptureEnabled: false,
  maxTotalTokens: 64000,
  toolSearchMode: 'auto',
  toolSearchBudgetTokens: 6000,
  toolSearchAlwaysInclude: '',
  toolSearchInvalid: false,
  validationDisabled: false,
  onChange: jest.fn(),
  save,
};

it('holds the token budget and the runtime controls', () => {
  render(<RuntimeSection {...props} />);

  expect(screen.getByText('Max Total Tokens')).toBeInTheDocument();
  expect(screen.getByText('Approval policy')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Tool discovery' })).toBeInTheDocument();
});

it('does not repeat the section label as a heading', () => {
  render(<RuntimeSection {...props} />);

  expect(screen.queryByRole('heading', { name: /^runtime$/i })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Approval and execution' })).toBeInTheDocument();
});

it('reports a token change upward', () => {
  const onChange = jest.fn();
  render(<RuntimeSection {...props} onChange={onChange} />);

  fireEvent.change(screen.getByDisplayValue('64000'), { target: { value: '90000' } });

  expect(onChange).toHaveBeenCalledWith({ maxTotalTokens: 90000 });
});
