import React from 'react';
import { render, screen } from '@testing-library/react';
import { SettingsCard } from './SettingsCard';

it('renders no heading when the title is omitted', () => {
  render(
    <SettingsCard description="Layout only.">
      <span>body</span>
    </SettingsCard>
  );
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.getByText('Layout only.')).toBeInTheDocument();
});

it('renders one heading when a title is given', () => {
  render(<SettingsCard title="Tool discovery">body</SettingsCard>);
  expect(screen.getByRole('heading', { name: 'Tool discovery' })).toBeInTheDocument();
});
