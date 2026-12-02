import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReasoningEffortSelect } from './ReasoningEffortSelect';

jest.mock('@grafana/ui', () => ({
  Select: ({ options, value, onChange, 'aria-label': ariaLabel, disabled }: any) => (
    <select
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange({ value: event.target.value })}
    >
      {options.map((option: any) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

describe('ReasoningEffortSelect', () => {
  it('offers Default, Low, Medium and High', () => {
    render(<ReasoningEffortSelect value="default" onChange={jest.fn()} />);

    const select = screen.getByLabelText('Reasoning effort');
    expect(select).toHaveValue('default');
    expect(Array.from(select.querySelectorAll('option')).map((option) => option.textContent)).toEqual([
      'Default',
      'Low',
      'Medium',
      'High',
    ]);
  });

  it('reports the picked effort', () => {
    const onChange = jest.fn();
    render(<ReasoningEffortSelect value="default" onChange={onChange} />);

    fireEvent.change(screen.getByLabelText('Reasoning effort'), { target: { value: 'high' } });

    expect(onChange).toHaveBeenCalledWith('high');
  });
});
