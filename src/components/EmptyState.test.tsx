import { render, screen } from '@testing-library/react';
import EmptyState from './EmptyState';

describe('EmptyState', () => {
  it('renders with role=status for screen readers', () => {
    render(<EmptyState />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('renders heading and helper text', () => {
    render(<EmptyState />);
    expect(screen.getByRole('heading', { name: 'Объявлений не найдено' })).toBeInTheDocument();
    expect(screen.getByText(/Попробуйте изменить параметры поиска/)).toBeInTheDocument();
  });
});
