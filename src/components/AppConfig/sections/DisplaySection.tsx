import React from 'react';
import { Field, RadioButtonGroup, Switch } from '@grafana/ui';
import { SettingsCard } from '../SettingsCard';
import { SectionSaveBar } from '../SectionSaveBar';
import { testIds } from '../../testIds';
import type { SectionSaveState, SettingsFormState } from './types';

export interface DisplaySectionProps {
  kioskModeEnabled: boolean;
  chatPanelPosition: 'left' | 'right';
  onChange: (patch: Partial<SettingsFormState>) => void;
  save: SectionSaveState;
}

/**
 * The Display section: how embedded Grafana pages and the chat column are laid
 * out. One card, so the tab label is the only heading.
 */
export function DisplaySection({
  kioskModeEnabled,
  chatPanelPosition,
  onChange,
  save,
}: DisplaySectionProps): React.ReactElement {
  return (
    <SettingsCard description="How an embedded Grafana page and the chat column are laid out. These apply to every user in the org.">
      <Field
        label="Kiosk Mode"
        description="When enabled, embedded Grafana pages hide navigation bars for a cleaner view"
        data-testid={testIds.appConfig.kioskModeField}
      >
        <Switch
          value={kioskModeEnabled}
          onChange={(event) => onChange({ kioskModeEnabled: event.currentTarget.checked })}
          data-testid={testIds.appConfig.kioskModeToggle}
        />
      </Field>

      <Field
        label="Chat Panel Position"
        description="Choose where the chat panel appears when displaying Grafana pages"
        className="mt-2"
        data-testid={testIds.appConfig.chatPanelPositionField}
      >
        <RadioButtonGroup
          value={chatPanelPosition}
          options={[
            { label: 'Left', value: 'left' as const },
            { label: 'Right', value: 'right' as const },
          ]}
          onChange={(value) => onChange({ chatPanelPosition: value })}
        />
      </Field>

      <div className="mt-4">
        <SectionSaveBar {...save} testId={testIds.appConfig.submit} />
      </div>
    </SettingsCard>
  );
}
