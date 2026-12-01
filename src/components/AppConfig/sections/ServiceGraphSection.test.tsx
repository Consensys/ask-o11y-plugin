import React from 'react';
import { render, screen } from '@testing-library/react';
import { ServiceGraphSection, ServiceGraphSectionProps } from './ServiceGraphSection';
import type { SectionSaveState } from './types';

jest.mock('../../ServiceGraph/ServiceGraphScene', () => ({
  ServiceGraphScene: () => <div data-testid="service-graph-scene" />,
}));

const save: SectionSaveState = { dirty: true, status: 'idle', onSave: jest.fn() };

const props: ServiceGraphSectionProps = {
  values: {
    graphitiScanInterval: 'off',
    graphitiConnected: true,
    graphitiDiscovering: false,
    graphitiToolCount: 0,
    graphitiError: null,
    serviceGraphMaxNodes: 100,
    serviceGraphMaxEdges: 200,
    graphitiAutoSaveSessionsEnabled: false,
    sessionTTLDays: 90,
    graphitiEpisodeTTLDays: 30,
  },
  topology: null,
  topologyLoading: false,
  topologyError: null,
  disabled: false,
  onInputChange: jest.fn(),
  onPatch: jest.fn(),
  onRefresh: jest.fn(),
  onBuild: jest.fn(),
  save,
};

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ measureText: () => ({ width: 100 }) }),
  });
});

it('renders the scan card, the retention card and the connection status', () => {
  render(<ServiceGraphSection {...props} />);

  expect(screen.queryByRole('heading', { name: /^service graph$/i })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Scan and limits' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Knowledge graph retention' })).toBeInTheDocument();
  expect(screen.getByText(/graphiti connection status/i)).toBeInTheDocument();
});

it('keeps the three actions reachable', () => {
  render(<ServiceGraphSection {...props} />);

  expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /refresh/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /build knowledge graph/i })).toBeInTheDocument();
});
