import React from 'react';
import { Alert, Button, Combobox, Field, Icon, Input, Switch } from '@grafana/ui';
import { SettingsCard } from '../SettingsCard';
import { SectionSaveBar } from '../SectionSaveBar';
import { ExternalMCPs } from '../ExternalMCPs';
import { testIds } from '../../testIds';
import type { MCPServerConfig } from '../../../types/plugin';
import type { MCPServerStatus } from '../../../services/mcpServerStatus';
import { BUILTIN_MCP_SERVER_ID, MCP_SERVER_TIMEOUT_SECONDS_LIMIT, MCP_TYPE_OPTIONS } from './constants';
import { normalizeHeaderKey } from './headerKeys';
import type { SectionSaveState, SettingsFormState } from './types';

type ServerStatusKind = MCPServerStatus['status'];
type MCPServerType = NonNullable<MCPServerConfig['type']>;

const STATUS_LABELS: Record<ServerStatusKind, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  unhealthy: 'Unhealthy',
  disconnected: 'Disconnected',
  connecting: 'Connecting',
};

const STATUS_BADGE_CLASSES: Record<ServerStatusKind, string> = {
  healthy: 'bg-success text-success-text',
  degraded: 'bg-warning text-warning-text',
  unhealthy: 'bg-error text-error-text',
  disconnected: 'bg-error text-error-text',
  connecting: 'bg-info text-info-text',
};

function StatusBadge({ status }: { status?: ServerStatusKind }): React.ReactElement {
  if (!status) {
    return <span className="text-xs text-secondary">Status unknown</span>;
  }

  return (
    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${STATUS_BADGE_CLASSES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

export type MCPServerErrors = Record<string, { name?: string; url?: string; timeoutSeconds?: string }>;

export interface MCPServersSectionProps {
  servers: MCPServerConfig[];
  builtIn: { enabled: boolean; available: boolean | null };
  local: { enabled: boolean; port: number; portInvalid: boolean };
  serverStatuses: Record<string, ServerStatusKind>;
  secureJsonFields: Record<string, boolean>;
  resetSecureKeys: Set<string>;
  expanded: Set<string>;
  errors: { form?: string; servers: MCPServerErrors };
  onChange: (patch: Partial<SettingsFormState>) => void;
  onAddServer: () => void;
  onUpdateServer: (id: string, updates: Partial<MCPServerConfig>) => void;
  onRemoveServer: (id: string) => void;
  onToggleAdvanced: (id: string) => void;
  onAddHeader: (serverId: string) => void;
  onUpdateHeader: (serverId: string, oldKey: string, newKey: string, value: string) => void;
  onRemoveHeader: (serverId: string, key: string) => void;
  onOpenTools: (serverId: string) => void;
  onResetSecureKey: (secureKey: string) => void;
  save: SectionSaveState;
}

export function MCPServersSection(props: MCPServersSectionProps): React.ReactElement {
  const {
    servers,
    builtIn,
    local,
    onChange,
    errors,
    save,
    expanded,
    secureJsonFields,
    resetSecureKeys,
    serverStatuses,
    onAddServer,
    onUpdateServer,
    onRemoveServer,
    onToggleAdvanced,
    onAddHeader,
    onUpdateHeader,
    onRemoveHeader,
    onOpenTools,
    onResetSecureKey,
  } = props;

  return (
    <>
      <p className="text-sm text-secondary mb-3">
              MCP (Model Context Protocol) servers provide tools the agent can call. The built-in Grafana MCP is bundled
              with the grafana-llm-app plugin; external servers extend the toolset.
            </p>

      <SettingsCard
        title="Built-in Grafana MCP"
        description="The MCP server that ships with grafana-llm-app, and the endpoint the plugin uses to reach Grafana."
      >
        {builtIn.available === false && (
              <Alert severity="warning" title="Built-in MCP unavailable" className="mb-3">
                The grafana-llm-app plugin is not installed or MCP is not enabled. To use the built-in Grafana MCP,
                install and configure grafana-llm-app.
              </Alert>
            )}

            <div
              data-testid={testIds.appConfig.mcpServerCard(BUILTIN_MCP_SERVER_ID)}
              className="p-4 mb-3 rounded border border-medium bg-secondary"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <Icon name="plug" />
                  <span className="font-medium">Grafana Built-in MCP</span>
                  <StatusBadge status={serverStatuses[BUILTIN_MCP_SERVER_ID]} />
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    value={builtIn.enabled}
                    onChange={(e) => {
                      const checked = (e.currentTarget ?? e.target)?.checked ?? false;
                      onChange({ useBuiltInMCP: checked });
                    }}
                    disabled={builtIn.available === false}
                    data-testid={testIds.appConfig.useBuiltInMCPToggle}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="wrench"
                    onClick={() => onOpenTools(BUILTIN_MCP_SERVER_ID)}
                    disabled={!builtIn.enabled || builtIn.available === false}
                    data-testid={testIds.appConfig.manageToolsButton(BUILTIN_MCP_SERVER_ID)}
                  >
                    Tools
                  </Button>
                </div>
              </div>
            </div>

            <Field
              label="Use local Grafana endpoint"
              description="Routes Ask O11y's backend calls to the same container. Enable this when the public Grafana URL is not reachable from the Grafana process."
              className="mb-3"
            >
              <Switch
                value={local.enabled}
                onChange={(event) => onChange({ useLocalGrafanaURL: event.currentTarget.checked })}
              />
            </Field>

            <Field
              label="Local Grafana port"
              description="The port Grafana listens on inside this container."
              invalid={local.portInvalid}
              error={local.portInvalid ? 'Enter a port from 1 to 65535' : undefined}
              className="mb-3"
            >
              <Input
                type="number"
                min={1}
                max={65535}
                value={local.port}
                disabled={!local.enabled}
                onChange={(event) =>
                  onChange({ localGrafanaPort: Number(event.currentTarget.value) })
                }
              />
            </Field>

            
      </SettingsCard>

      <SettingsCard
        title="External servers"
        description="Additional MCP servers whose tools the agent may call."
      >
        {errors.form && (
          <Alert severity="error" title="MCP servers not saved" className="mb-3">
            {errors.form}
          </Alert>
        )}

        {servers.map((server) => (
              <div
                key={server.id}
                data-testid={testIds.appConfig.mcpServerCard(server.id)}
                className="p-4 mb-3 rounded border border-medium bg-secondary"
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon name="plug" />
                    <span className="font-medium">{server.name || 'Unnamed Server'}</span>
                    <StatusBadge status={serverStatuses[server.id]} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      value={server.enabled}
                      onChange={(e) => onUpdateServer(server.id, { enabled: e.currentTarget.checked })}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="wrench"
                      onClick={() => onOpenTools(server.id)}
                      data-testid={testIds.appConfig.manageToolsButton(server.id)}
                    >
                      Tools
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="trash-alt"
                      onClick={() => onRemoveServer(server.id)}
                      data-testid={testIds.appConfig.mcpServerRemoveButton(server.id)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>

                <Field
                  label="Server Name"
                  invalid={!!errors.servers[server.id]?.name}
                  error={errors.servers[server.id]?.name}
                >
                  <Input
                    width={60}
                    value={server.name}
                    placeholder="My MCP Server"
                    onChange={(e) => onUpdateServer(server.id, { name: e.currentTarget.value })}
                    invalid={!!errors.servers[server.id]?.name}
                    data-testid={testIds.appConfig.mcpServerNameInput(server.id)}
                  />
                </Field>

                <Field
                  label="Server URL"
                  className="mt-2"
                  invalid={!!errors.servers[server.id]?.url}
                  error={errors.servers[server.id]?.url}
                >
                  <Input
                    width={60}
                    value={server.url}
                    placeholder="https://mcp-server.example.com"
                    onChange={(e) => onUpdateServer(server.id, { url: e.currentTarget.value })}
                    invalid={!!errors.servers[server.id]?.url}
                    data-testid={testIds.appConfig.mcpServerUrlInput(server.id)}
                  />
                </Field>

                <Field label="Type" className="mt-2">
                  <Combobox<MCPServerType>
                    value={(server.type || 'streamable-http') as MCPServerType}
                    onChange={(option) =>
                      onUpdateServer(server.id, {
                        type: option.value,
                      })
                    }
                    options={MCP_TYPE_OPTIONS}
                    width={30}
                  />
                </Field>

                <Field
                  label="Trusted MCP server"
                  description="Trust this server's MCP annotations for read-only/destructive/open-world risk signals."
                  className="mt-2"
                >
                  <Switch
                    value={server.trusted ?? false}
                    onChange={(e) => onUpdateServer(server.id, { trusted: e.currentTarget.checked })}
                  />
                </Field>

                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => onToggleAdvanced(server.id)}
                    className="flex items-center gap-1 text-sm text-link cursor-pointer bg-transparent border-none p-0"
                    data-testid={testIds.appConfig.mcpServerAdvancedToggle(server.id)}
                  >
                    <Icon name={expanded.has(server.id) ? 'angle-down' : 'angle-right'} />
                    Advanced Options
                    {server.headers && Object.keys(server.headers).length > 0 && (
                      <span className="ml-1 text-xs text-secondary">
                        ({Object.keys(server.headers).length} header
                        {Object.keys(server.headers).length !== 1 ? 's' : ''})
                      </span>
                    )}
                  </button>
                </div>

                {expanded.has(server.id) && (
                  <div className="mt-2 p-3 rounded bg-canvas border border-weak">
                    <Field
                      label="Tool call timeout (seconds)"
                      description="0 uses the default 30 s; raise it for servers whose queries run long."
                      className="mb-3"
                      invalid={!!errors.servers[server.id]?.timeoutSeconds}
                      error={errors.servers[server.id]?.timeoutSeconds}
                    >
                      <Input
                        width={20}
                        type="number"
                        min={0}
                        max={MCP_SERVER_TIMEOUT_SECONDS_LIMIT}
                        value={server.timeoutSeconds ?? 0}
                        onChange={(e) =>
                          onUpdateServer(server.id, {
                            timeoutSeconds: parseInt(e.currentTarget.value, 10) || 0,
                          })
                        }
                        invalid={!!errors.servers[server.id]?.timeoutSeconds}
                        data-testid={testIds.appConfig.mcpServerTimeoutInput(server.id)}
                      />
                    </Field>

                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-medium">Custom Headers</span>
                      <span className="text-xs text-secondary">{Object.keys(server.headers || {}).length}/10</span>
                    </div>
                    <p className="text-xs text-secondary mb-2">
                      Add custom HTTP headers to include with every request to this MCP server.
                    </p>

                    {Object.entries(server.headers || {}).map(([key, value], index) => {
                      let displayKey = key;
                      if (key.startsWith('__new_header_')) {
                        displayKey = '';
                      } else if (key.includes('__collision_')) {
                        displayKey = key.split('__collision_')[0];
                      }
                      const hasCollision = key.includes('__collision_');
                      const cleanKey = normalizeHeaderKey(key);
                      const secureKey = `mcpServerHeader.${server.id}.${cleanKey}`;
                      const isConfigured = secureJsonFields[secureKey] && !resetSecureKeys.has(secureKey) && !value;
                      return (
                        <div key={`${server.id}-header-${index}`} className="mb-2">
                          <div className="flex items-center gap-2">
                            <Input
                              width={20}
                              value={displayKey}
                              placeholder="Header key"
                              onChange={(e) => onUpdateHeader(server.id, key, e.currentTarget.value, value)}
                              data-testid={testIds.appConfig.mcpServerHeaderKeyInput(server.id, index)}
                              invalid={hasCollision}
                            />
                            {isConfigured ? (
                              <>
                                <Input
                                  width={30}
                                  value=""
                                  placeholder="Configured"
                                  disabled
                                  type="password"
                                  data-testid={testIds.appConfig.mcpServerHeaderValueInput(server.id, index)}
                                />
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon="edit"
                                  onClick={() => onResetSecureKey(secureKey)}
                                  aria-label="Reset header value"
                                />
                              </>
                            ) : (
                              <Input
                                width={30}
                                value={value}
                                placeholder="Header value"
                                type="password"
                                onChange={(e) => onUpdateHeader(server.id, key, key, e.currentTarget.value)}
                                data-testid={testIds.appConfig.mcpServerHeaderValueInput(server.id, index)}
                              />
                            )}
                            <Button
                              variant="secondary"
                              size="sm"
                              icon="times"
                              onClick={() => onRemoveHeader(server.id, key)}
                              data-testid={testIds.appConfig.mcpServerHeaderRemoveButton(server.id, index)}
                              aria-label="Remove header"
                            />
                          </div>
                          {hasCollision && <span className="text-xs text-error mt-1 block">Duplicate key name</span>}
                        </div>
                      );
                    })}

                    {Object.keys(server.headers || {}).length < 10 && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="plus"
                        onClick={() => onAddHeader(server.id)}
                        disabled={Object.keys(server.headers || {}).some(
                          (key) => key.startsWith('__new_header_') || !key.trim() || key.includes('__collision_')
                        )}
                        data-testid={testIds.appConfig.mcpServerAddHeaderButton(server.id)}
                      >
                        Add Header
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}

            <Button
              variant="secondary"
              icon="plus"
              onClick={onAddServer}
              data-testid={testIds.appConfig.addMcpServerButton}
            >
              Add MCP Server
            </Button>

            {Object.keys(errors.servers).length > 0 && (
              <Alert severity="error" title="Validation errors" className="mb-3">
                Please fix the validation errors above before saving.
              </Alert>
            )}


        {servers.length === 0 && (
          <p className="text-sm text-secondary mb-3">
            No external MCP servers yet. Add one to extend the toolset.
          </p>
        )}
        <div className="mt-4">
          <SectionSaveBar {...save} testId={testIds.appConfig.saveMcpServersButton} disabled={save.disabled || Object.keys(errors.servers).length > 0} />
        </div>

        <ExternalMCPs />
      </SettingsCard>
    </>
  );
}
