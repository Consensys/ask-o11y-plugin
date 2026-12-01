import React from 'react';
import { Alert, Badge, Button, Combobox, Field, Icon, Input, Spinner, Switch } from '@grafana/ui';
import { ServiceGraphScene } from '../../ServiceGraph/ServiceGraphScene';
import { SettingsCard } from '../SettingsCard';
import { SectionSaveBar } from '../SectionSaveBar';
import { testIds } from '../../testIds';
import type { AgentTopologyResponse } from '../../../services/agentTopologyClient';
import {
  DEFAULT_GRAPHITI_EPISODE_TTL_DAYS,
  DEFAULT_SERVICE_GRAPH_MAX_EDGES,
  DEFAULT_SERVICE_GRAPH_MAX_NODES,
  DEFAULT_SESSION_TTL_DAYS,
  GRAPHITI_SCAN_INTERVAL_OPTIONS,
  SERVICE_GRAPH_MAX_EDGES_LIMIT,
  SERVICE_GRAPH_MAX_NODES_LIMIT,
  TTL_DAYS_LIMIT,
} from './constants';
import type { SectionSaveState, SettingsFormState } from './types';

type ServiceGraphValues = Pick<
  SettingsFormState,
  | 'graphitiScanInterval'
  | 'graphitiConnected'
  | 'graphitiDiscovering'
  | 'graphitiToolCount'
  | 'graphitiError'
  | 'serviceGraphMaxNodes'
  | 'serviceGraphMaxEdges'
  | 'graphitiAutoSaveSessionsEnabled'
  | 'sessionTTLDays'
  | 'graphitiEpisodeTTLDays'
>;

export interface ServiceGraphSectionProps {
  values: ServiceGraphValues;
  topology: AgentTopologyResponse | null;
  topologyLoading: boolean;
  topologyError: string | null;
  disabled: boolean;
  onInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onPatch: (patch: Partial<SettingsFormState>) => void;
  onRefresh: () => void;
  onBuild: () => void;
  save: SectionSaveState;
}

export function ServiceGraphSection(props: ServiceGraphSectionProps): React.ReactElement {
  const { values, topology, topologyLoading, topologyError, disabled, onInputChange, onPatch, onRefresh, onBuild, save } = props;
  const topologyServiceCount = topology?.nodes.filter((node) => node.type === 'service').length ?? 0;
  const topologyHasTypedNodes = topology ? topologyServiceCount !== topology.nodes.length : false;

  return (
    <>
      <p className="text-sm text-secondary mb-3">
              Graphiti-backed service topology is used as RCA context. The graph below is trimmed by backend-enforced
              limits before rendering in Grafana.
            </p>

      <SettingsCard
        title="Scan and limits"
        description="How the Scout agent refreshes the graph, and the size of the graph the page renders."
      >
        <Field
              label="Auto-scan interval"
              description="How often the Scout agent discovers services via MCP tools and updates the knowledge graph. Each scan covers the corresponding time window."
            >
              <Combobox<string>
                width={20}
                value={values.graphitiScanInterval}
                onChange={(option) => onPatch({ graphitiScanInterval: option.value })}
                options={GRAPHITI_SCAN_INTERVAL_OPTIONS}
              />
            </Field>

            <Field label="Graphiti connection status">
              {values.graphitiConnected === null ? (
                <span className="text-secondary text-sm">
                  <Icon name="fa fa-spinner" /> Checking…
                </span>
              ) : values.graphitiConnected ? (
                <span className="text-success text-sm">
                  <Icon name="check-circle" /> Connected
                </span>
              ) : (
                <span className="text-error text-sm">
                  <Icon name="exclamation-triangle" /> Unreachable — ensure the graphiti MCP server is provisioned and
                  running
                </span>
              )}
            </Field>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field
                label="Max graph nodes"
                description={`Backend-enforced node limit. Default ${DEFAULT_SERVICE_GRAPH_MAX_NODES}, maximum ${SERVICE_GRAPH_MAX_NODES_LIMIT}.`}
                invalid={values.serviceGraphMaxNodes < 1 || values.serviceGraphMaxNodes > SERVICE_GRAPH_MAX_NODES_LIMIT}
                error={`Enter a value from 1 to ${SERVICE_GRAPH_MAX_NODES_LIMIT}`}
              >
                <Input
                  width={20}
                  name="serviceGraphMaxNodes"
                  type="number"
                  min={1}
                  max={SERVICE_GRAPH_MAX_NODES_LIMIT}
                  value={values.serviceGraphMaxNodes}
                  onChange={onInputChange}
                  invalid={values.serviceGraphMaxNodes < 1 || values.serviceGraphMaxNodes > SERVICE_GRAPH_MAX_NODES_LIMIT}
                  data-testid={testIds.appConfig.serviceGraphMaxNodes}
                />
              </Field>

              <Field
                label="Max graph edges"
                description={`Backend-enforced edge limit. Default ${DEFAULT_SERVICE_GRAPH_MAX_EDGES}, maximum ${SERVICE_GRAPH_MAX_EDGES_LIMIT}.`}
                invalid={values.serviceGraphMaxEdges < 1 || values.serviceGraphMaxEdges > SERVICE_GRAPH_MAX_EDGES_LIMIT}
                error={`Enter a value from 1 to ${SERVICE_GRAPH_MAX_EDGES_LIMIT}`}
              >
                <Input
                  width={20}
                  name="serviceGraphMaxEdges"
                  type="number"
                  min={1}
                  max={SERVICE_GRAPH_MAX_EDGES_LIMIT}
                  value={values.serviceGraphMaxEdges}
                  onChange={onInputChange}
                  invalid={values.serviceGraphMaxEdges < 1 || values.serviceGraphMaxEdges > SERVICE_GRAPH_MAX_EDGES_LIMIT}
                  data-testid={testIds.appConfig.serviceGraphMaxEdges}
                />
              </Field>
            </div>

            
        <div className="mt-4">
              {topology && (
                <div
                  className="mb-3 flex flex-wrap items-center gap-2"
                  data-testid={testIds.appConfig.serviceGraphSummary}
                >
                  <Badge text={topology.source} color="blue" />
                  <span className="text-sm text-secondary">{topologyServiceCount} services</span>
                  {topologyHasTypedNodes && (
                    <span className="text-sm text-secondary">{topology.nodes.length} nodes</span>
                  )}
                  <span className="text-sm text-secondary">{topology.edges.length} links</span>
                </div>
              )}

              {topologyError && (
                <Alert title="Could not load service graph" severity="error" className="mb-3">
                  {topologyError}
                </Alert>
              )}

              {topology?.warnings?.map((warning) => (
                <Alert key={warning} title="Topology warning" severity="warning" className="mb-3">
                  {warning}
                </Alert>
              ))}

              {topologyLoading && (
                <div className="flex items-center justify-center gap-2 p-6 border border-weak rounded">
                  <Spinner />
                  <span className="text-sm text-secondary">Loading topology from Graphiti memory...</span>
                </div>
              )}

              {!topologyLoading && topology && <ServiceGraphScene topology={topology} height={460} />}
            </div>

      </SettingsCard>

      <SettingsCard
        title="Knowledge graph retention"
        description="What feeds the knowledge graph and how long its records are kept."
      >
        <Field
              label="Auto-save sessions to knowledge graph"
              description="Off by default. When enabled, every completed session's messages feed into Graphiti automatically instead of requiring the manual 'Feed to Knowledge Graph' action."
              className="mt-2"
            >
              <Switch
                value={values.graphitiAutoSaveSessionsEnabled}
                onChange={(e) => onPatch({ graphitiAutoSaveSessionsEnabled: e.currentTarget.checked })}
                data-testid={testIds.appConfig.graphitiAutoSaveToggle}
              />
            </Field>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
              <Field
                label="Session retention (days)"
                description={`How long chat sessions are kept before being deleted. Default ${DEFAULT_SESSION_TTL_DAYS}.`}
                invalid={values.sessionTTLDays < 1 || values.sessionTTLDays > TTL_DAYS_LIMIT}
                error={`Enter a value from 1 to ${TTL_DAYS_LIMIT}`}
              >
                <Input
                  width={20}
                  name="sessionTTLDays"
                  type="number"
                  min={1}
                  max={TTL_DAYS_LIMIT}
                  value={values.sessionTTLDays}
                  onChange={onInputChange}
                  invalid={values.sessionTTLDays < 1 || values.sessionTTLDays > TTL_DAYS_LIMIT}
                  data-testid={testIds.appConfig.sessionTTLDays}
                />
              </Field>

              <Field
                label="Knowledge graph retention (days)"
                description={`How long Graphiti episodes are kept before being pruned. Default ${DEFAULT_GRAPHITI_EPISODE_TTL_DAYS}.`}
                invalid={values.graphitiEpisodeTTLDays < 1 || values.graphitiEpisodeTTLDays > TTL_DAYS_LIMIT}
                error={`Enter a value from 1 to ${TTL_DAYS_LIMIT}`}
              >
                <Input
                  width={20}
                  name="graphitiEpisodeTTLDays"
                  type="number"
                  min={1}
                  max={TTL_DAYS_LIMIT}
                  value={values.graphitiEpisodeTTLDays}
                  onChange={onInputChange}
                  invalid={values.graphitiEpisodeTTLDays < 1 || values.graphitiEpisodeTTLDays > TTL_DAYS_LIMIT}
                  data-testid={testIds.appConfig.graphitiEpisodeTTLDays}
                />
              </Field>
            </div>

            
        <div className="mt-4">
          <SectionSaveBar {...save} testId={testIds.appConfig.saveServiceGraphSettingsButton} disabled={save.disabled || disabled} />
        </div>
      </SettingsCard>

      <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                onClick={onRefresh}
                variant="secondary"
                disabled={topologyLoading || disabled}
                icon="sync"
                data-testid={testIds.appConfig.refreshServiceGraphButton}
              >
                Refresh graph
              </Button>
                      <Button
                onClick={onBuild}
                variant="secondary"
                disabled={values.graphitiDiscovering || !values.graphitiConnected}
                icon={values.graphitiDiscovering ? 'fa fa-spinner' : 'database'}
              >
                {values.graphitiDiscovering
                  ? `Building… (${values.graphitiToolCount} tool calls)`
                  : 'Build Knowledge Graph'}
              </Button>
      </div>
                  {values.graphitiError && <div className="mt-2 text-error text-sm">{values.graphitiError}</div>}
            {!values.graphitiDiscovering && !values.graphitiError && values.graphitiToolCount > 0 && (
              <div className="mt-2 text-success text-sm">
                <Icon name="check" /> Build complete — {values.graphitiToolCount} tool calls processed
              </div>
            )}
    </>
  );
}
