import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SkillsTab } from './SkillsTab';
import { listSkillsWithContent, type SkillInfo } from '../../services/skillsClient';

jest.mock('../../services/skillsClient', () => ({
  listSkillsWithContent: jest.fn(),
}));

const mockedList = listSkillsWithContent as jest.MockedFunction<typeof listSkillsWithContent>;

function skill(overrides: Partial<SkillInfo>): SkillInfo {
  return {
    name: 'investigating-alerts',
    description: 'Investigate alerts',
    source: 'bundled',
    customized: false,
    enabled: true,
    hidden: false,
    hasUserPrompt: false,
    raw: '# skill',
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
});

it('shows the saved enabled state, not the snapshot loaded at mount', async () => {
  mockedList.mockResolvedValue([skill({ name: 'investigating-alerts', enabled: true })]);

  render(
    <SkillsTab
      savedEntries={{ 'investigating-alerts': { enabled: false } }}
      onSaveEntries={jest.fn().mockResolvedValue(undefined)}
    />
  );

  const toggle = await screen.findByLabelText('Enable investigating-alerts');
  expect(toggle).not.toBeChecked();
});

it('reloads the list after a save so added skills appear without a page reload', async () => {
  mockedList
    .mockResolvedValueOnce([skill({ name: 'investigating-alerts' })])
    .mockResolvedValueOnce([skill({ name: 'investigating-alerts' }), skill({ name: 'custom-skill', source: 'custom' })]);

  const onSaveEntries = jest.fn().mockResolvedValue(undefined);
  render(<SkillsTab savedEntries={{}} onSaveEntries={onSaveEntries} />);

  fireEvent.click(await screen.findByLabelText('Enable investigating-alerts'));

  await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('custom-skill')).toBeInTheDocument();
});
