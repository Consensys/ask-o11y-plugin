import { validateLLMRequestFields } from './LLMRequestFieldsCard';

describe('validateLLMRequestFields', () => {
  it('accepts top-level and one-level nested names', () => {
    expect(
      validateLLMRequestFields([
        { name: 'user', template: '{{ .UserLogin }}' },
        { name: 'metadata.grafana_org', template: 'tcoe-orca' },
        { name: 'metadata.Run-ID', template: '{{ .RunID }}' },
      ])
    ).toEqual([undefined, undefined, undefined]);
  });

  it.each([
    ['', 'Use a lowercase name such as user or metadata.key'],
    ['User', 'Use a lowercase name such as user or metadata.key'],
    ['metadata.a.b', 'Use a lowercase name such as user or metadata.key'],
    ['model', 'model is reserved'],
    ['stream_options.x', 'stream_options is reserved'],
  ])('rejects the name %p', (name, message) => {
    expect(validateLLMRequestFields([{ name, template: 'x' }])).toEqual([message]);
  });

  it('rejects duplicates, value/object conflicts and empty templates', () => {
    expect(
      validateLLMRequestFields([
        { name: 'user', template: 'a' },
        { name: 'user', template: 'b' },
        { name: 'metadata', template: 'c' },
        { name: 'metadata.k', template: 'd' },
        { name: 'safety_identifier', template: '  ' },
      ])
    ).toEqual([
      undefined,
      'user is defined twice',
      undefined,
      'metadata is used both as a value and as an object',
      'Template is required',
    ]);
  });

  it('rejects rows beyond the limit', () => {
    const fields = Array.from({ length: 9 }, (_, i) => ({ name: `f${i}`, template: 'x' }));
    expect(validateLLMRequestFields(fields)[8]).toBe('At most 8 fields are allowed');
  });
});
