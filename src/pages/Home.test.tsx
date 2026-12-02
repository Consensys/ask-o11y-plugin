import React from 'react';
import { render, screen } from '@testing-library/react';
import Home from './Home';
import { encodeContext, WorkspaceContext } from '../services/contextPayload';

const locationMock = { pathname: '/a/consensys-asko11y-app/', search: '', hash: '' };

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  useLocation: () => locationMock,
}));

jest.mock('@grafana/ui', () => ({
  Alert: ({ title, children }: { title?: string; children?: React.ReactNode }) => (
    <div role="alert">
      {title}
      {children}
    </div>
  ),
  Button: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
  Spinner: () => <div data-testid="spinner" />,
}));

jest.mock('../hooks/useAlertInvestigation', () => ({
  useAlertInvestigation: () => ({ isInvestigationMode: false, error: null }),
}));

jest.mock('../hooks/useSessionUrl', () => ({
  useSessionUrl: () => ({
    sessionIdFromUrl: null,
    updateUrlWithSession: jest.fn(),
    clearUrlSession: jest.fn(),
    isValidated: true,
  }),
}));

jest.mock('../components/Chat', () => ({
  Chat: ({ contextPrefix }: { contextPrefix?: string }) => (
    <div data-testid="chat" data-context-prefix={contextPrefix ?? ''} />
  ),
}));

function setSearch(search: string) {
  locationMock.search = search;
}

const panelContext: WorkspaceContext = {
  source: 'panel',
  dashboardUid: 'service-overview',
  panelId: 3,
  title: 'Service overview',
  timeRange: { from: 'now-6h', to: 'now' },
};

describe('Home context handoff', () => {
  afterEach(() => setSearch(''));

  it('shows chips and prefixes the first message for a valid payload', () => {
    setSearch(`?context=${encodeContext(panelContext)}`);

    render(<Home pluginSettings={{} as never} />);

    expect(screen.getByText('Service overview')).toBeInTheDocument();
    expect(screen.getByText('Panel 3')).toBeInTheDocument();

    const chat = screen.getByTestId('chat');
    const prefix = chat.getAttribute('data-context-prefix') ?? '';
    expect(prefix).toContain('Service overview');
    expect(prefix).toContain('Panel 3');
    expect(prefix).toContain('now-6h');
  });

  it('warns once and opens a usable chat for a malformed payload', () => {
    setSearch('?context=not-a-payload');

    render(<Home pluginSettings={{} as never} />);

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByTestId('chat')).toBeInTheDocument();
    expect(screen.getByTestId('chat')).toHaveAttribute('data-context-prefix', '');
  });
});
