import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MCPServersSection, MCPServersSectionProps } from './MCPServersSection';
import type { SectionSaveState } from './types';

jest.mock('../ExternalMCPs', () => ({
  ExternalMCPs: () => <div data-testid="external-mcps" />,
}));

const save: SectionSaveState = { dirty: true, status: 'idle', onSave: jest.fn() };

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ measureText: () => ({ width: 100 }) }),
  });
});

const props: MCPServersSectionProps = {
  servers: [],
  builtIn: { enabled: false, available: true },
  local: { enabled: false, port: 3000, portInvalid: false },
  serverStatuses: {},
  secureJsonFields: {},
  resetSecureKeys: new Set<string>(),
  expanded: new Set<string>(),
  errors: { servers: {} },
  onChange: jest.fn(),
  onAddServer: jest.fn(),
  onUpdateServer: jest.fn(),
  onRemoveServer: jest.fn(),
  onToggleAdvanced: jest.fn(),
  onAddHeader: jest.fn(),
  onUpdateHeader: jest.fn(),
  onRemoveHeader: jest.fn(),
  onOpenTools: jest.fn(),
  onResetSecureKey: jest.fn(),
  save,
};

it('renders one card per concern and does not repeat the section label', () => {
  render(<MCPServersSection {...props} />);

  expect(screen.queryByRole('heading', { name: /^mcp servers$/i })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /built-in grafana mcp/i })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /external servers/i })).toBeInTheDocument();
});

it('explains the empty state and offers the action', () => {
  render(<MCPServersSection {...props} servers={[]} />);

  expect(screen.getByText(/no external mcp servers yet/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /add mcp server/i })).toBeInTheDocument();
});

it('hides the empty state once a server exists', () => {
  render(
    <MCPServersSection
      {...props}
      servers={[{ id: 'srv-1', name: 'Srv', url: 'https://mcp.example.com', enabled: true }]}
    />
  );

  expect(screen.queryByText(/no external mcp servers yet/i)).not.toBeInTheDocument();
});

it('reports an add request upward', () => {
  const onAddServer = jest.fn();
  render(<MCPServersSection {...props} onAddServer={onAddServer} />);

  fireEvent.click(screen.getByTestId('data-testid ac-add-mcp-server'));

  expect(onAddServer).toHaveBeenCalledTimes(1);
});
