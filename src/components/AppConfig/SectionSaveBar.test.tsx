import React from 'react';
import { render, screen } from '@testing-library/react';
import { SectionSaveBar } from './SectionSaveBar';

const base = { status: 'idle' as const, onSave: jest.fn() };

it('disables Save until the section is dirty', () => {
  const { rerender } = render(<SectionSaveBar {...base} dirty={false} />);
  expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  rerender(<SectionSaveBar {...base} dirty={true} />);
  expect(screen.getByRole('button', { name: /save/i })).toBeEnabled();
});

it('shows the confirmation after a save and the error after a failure', () => {
  const { rerender } = render(<SectionSaveBar {...base} dirty={false} status="saved" />);
  expect(screen.getByText(/saved/i)).toBeInTheDocument();
  rerender(<SectionSaveBar {...base} dirty={true} status="error" error="Forbidden" />);
  expect(screen.getByText('Forbidden')).toBeInTheDocument();
});
