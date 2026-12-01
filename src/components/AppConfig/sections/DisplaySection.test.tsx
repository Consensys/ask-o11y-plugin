import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DisplaySection } from './DisplaySection';
import type { SectionSaveState } from './types';

const save: SectionSaveState = { dirty: true, status: 'idle', onSave: jest.fn() };

it('renders the display controls with no section heading', () => {
  render(
    <DisplaySection kioskModeEnabled chatPanelPosition="right" onChange={jest.fn()} save={save} />
  );

  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.getByText('Kiosk Mode')).toBeInTheDocument();
  expect(screen.getByText('Chat Panel Position')).toBeInTheDocument();
});

it('reports a kiosk change upward', () => {
  const onChange = jest.fn();
  render(<DisplaySection kioskModeEnabled chatPanelPosition="right" onChange={onChange} save={save} />);

  fireEvent.click(screen.getByRole('switch'));

  expect(onChange).toHaveBeenCalledWith({ kioskModeEnabled: false });
});
