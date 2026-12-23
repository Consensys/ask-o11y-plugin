import React from 'react';
import { Button, Field, Input, SecretInput } from '@grafana/ui';
import { SettingsCard } from '../SettingsCard';
import { testIds } from '../../testIds';
import type { LLMRequestField } from '../../../types/plugin';
import {
  LLM_REQUEST_FIELD_NAME_PATTERN,
  LLM_REQUEST_FIELD_VARIABLES,
  MAX_LLM_REQUEST_FIELDS,
  RESERVED_LLM_REQUEST_FIELDS,
} from './constants';
import type { SettingsFormState } from './types';

/**
 * Client-side checks that mirror the backend. Returns one message per row
 * (undefined when the row is valid). Template syntax and unknown variables are
 * only checked by the backend at load.
 */
export function validateLLMRequestFields(fields: LLMRequestField[]): Array<string | undefined> {
  const kinds = new Map<string, 'value' | 'object'>();
  const seen = new Set<string>();
  return fields.map((field, index) => {
    if (index >= MAX_LLM_REQUEST_FIELDS) {
      return `At most ${MAX_LLM_REQUEST_FIELDS} fields are allowed`;
    }
    const name = field.name;
    if (!LLM_REQUEST_FIELD_NAME_PATTERN.test(name)) {
      return 'Use a lowercase name such as user or metadata.key';
    }
    const [top, sub] = name.split('.', 2);
    if (RESERVED_LLM_REQUEST_FIELDS.includes(top)) {
      return `${top} is reserved`;
    }
    if (seen.has(name)) {
      return `${name} is defined twice`;
    }
    seen.add(name);
    const kind = sub === undefined ? 'value' : 'object';
    const existing = kinds.get(top);
    if (existing && existing !== kind) {
      return `${top} is used both as a value and as an object`;
    }
    kinds.set(top, kind);
    if (!field.template.trim()) {
      return 'Template is required';
    }
    return undefined;
  });
}

export interface LLMRequestFieldsCardProps {
  fields: LLMRequestField[];
  errors: Array<string | undefined>;
  salt: string;
  saltConfigured: boolean;
  onChange: (patch: Partial<SettingsFormState>) => void;
}

export function LLMRequestFieldsCard({
  fields,
  errors,
  salt,
  saltConfigured,
  onChange,
}: LLMRequestFieldsCardProps): React.ReactElement {
  const updateField = (index: number, patch: Partial<LLMRequestField>) =>
    onChange({ llmRequestFields: fields.map((field, i) => (i === index ? { ...field, ...patch } : field)) });

  return (
    <SettingsCard
      title="LLM request fields"
      description="Optional body fields sent with every LLM request, for example the user field for a gateway audit log."
      testId={testIds.appConfig.llmRequestFields.card}
    >
      <p className="text-xs text-secondary mb-2">
        Each value is a Go template with{' '}
        <a className="text-link" href="https://masterminds.github.io/sprig/" target="_blank" rel="noopener noreferrer">
          Sprig
        </a>{' '}
        functions (no environment, network, time or random functions). Variables:{' '}
        <code>{LLM_REQUEST_FIELD_VARIABLES.join(' ')}</code>, for example <code>{'{{ .UserEmail }}'}</code>.<br />
        The <code>.OrgName</code> is coming from browser (which can be faked!), or <code>Org&lt;ID&gt;</code> for
        scheduled and discovery runs. Empty values are not sent; values are cut to 256 characters.<br />
        The <code>.Salt</code> (defined in next field) can be used to hash sensitive values, for example{' '}
        <code>{'{{ printf "%s|%s" .Salt .UserLogin | sha256sum | trunc 16 }}'}</code>.
      </p>
      <p className="text-xs text-secondary mb-2">
        Prefer names with the <code>metadata.</code> prefix, such as <code>metadata.grafana_role</code>. Other top-level
        fields are passed on to the model (GPT, Claude, Azure) and may influence its behavior or output.
      </p>

      {fields.map((field, index) => (
        <div key={index} className="mb-2">
          <div className="flex items-center gap-2">
            <Input
              width={30}
              value={field.name}
              placeholder="user or metadata.key"
              aria-label={`Field name ${index + 1}`}
              onChange={(event) => updateField(index, { name: event.currentTarget.value.trim() })}
              invalid={Boolean(errors[index])}
              data-testid={testIds.appConfig.llmRequestFields.nameInput(index)}
            />
            <Input
              value={field.template}
              placeholder="{{ .UserLogin }}"
              aria-label={`Field template ${index + 1}`}
              onChange={(event) => updateField(index, { template: event.currentTarget.value })}
              data-testid={testIds.appConfig.llmRequestFields.templateInput(index)}
            />
            <Button
              variant="secondary"
              size="sm"
              icon="times"
              aria-label="Remove field"
              onClick={() => onChange({ llmRequestFields: fields.filter((_, i) => i !== index) })}
              data-testid={testIds.appConfig.llmRequestFields.removeButton(index)}
            />
          </div>
          {errors[index] && <span className="text-xs text-error mt-1 block">{errors[index]}</span>}
        </div>
      ))}

      <Button
        variant="secondary"
        size="sm"
        icon="plus"
        disabled={fields.length >= MAX_LLM_REQUEST_FIELDS}
        onClick={() => onChange({ llmRequestFields: [...fields, { name: '', template: '' }] })}
        data-testid={testIds.appConfig.llmRequestFields.addButton}
      >
        Add field
      </Button>

      <Field
        label="Salt"
        description="Secret available as .Salt, for example to send a salted hash of the login instead of the login, see previous field description. Stored encrypted."
        className="mt-4"
      >
        <SecretInput
          width={60}
          value={salt}
          isConfigured={saltConfigured}
          onReset={() => onChange({ llmRequestFieldsSalt: '', llmRequestFieldsSaltReset: true })}
          onChange={(event) => onChange({ llmRequestFieldsSalt: event.currentTarget.value })}
          data-testid={testIds.appConfig.llmRequestFields.saltInput}
        />
      </Field>
    </SettingsCard>
  );
}
