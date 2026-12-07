import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import AdForm from './AdForm';

describe('AdForm', () => {
  it('does not call onSubmit when required fields are empty', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(<AdForm onSubmit={onSubmit} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: /Опубликовать объявление/ }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('calls onSubmit with trimmed data when title and description are filled', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(<AdForm onSubmit={onSubmit} onClose={onClose} />);
    await user.type(
      screen.getByPlaceholderText(/Например: iPhone 15 Pro/),
      '  New iPhone  ',
    );
    await user.type(
      screen.getByPlaceholderText(/Расскажите, что именно вы ищете/),
      '  Need new phone  ',
    );
    await user.click(screen.getByRole('button', { name: /Опубликовать объявление/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.title).toBe('New iPhone');
    expect(submitted.description).toBe('Need new phone');
    expect(submitted.category).toBe('other');
    expect(submitted.urgency).toBe('medium');
  });
});