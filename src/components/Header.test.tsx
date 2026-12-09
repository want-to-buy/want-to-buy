import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, describe, it, expect } from 'vitest';
import Header from './Header';
import { AuthProvider } from '../context/AuthContext';

const renderHeader = (props: Partial<React.ComponentProps<typeof Header>> = {}) => {
  const defaultProps = {
    searchQuery: '',
    onSearchChange: () => {},
    onNewAd: () => {},
    totalAds: 0,
    onAuthClick: () => {},
    onProfileClick: () => {},
    onAdminClick: () => {},
    onNotificationsClick: () => {},
    unreadCount: 0,
  };

  return render(
    <AuthProvider>
      <Header {...defaultProps} {...props} />
    </AuthProvider>,
  );
};

describe('Header', () => {
  it('renders logo, title and total ads count', () => {
    renderHeader({ totalAds: 42 });
    expect(screen.getByRole('heading', { name: 'Хочу Купить!' })).toBeInTheDocument();
    expect(screen.getByText('42 объявлений')).toBeInTheDocument();
  });

  it('renders the search input with initial value', () => {
    renderHeader({ searchQuery: 'iPhone' });
    const input = screen.getByRole('searchbox', { name: 'Поиск по объявлениям' });
    expect(input).toHaveValue('iPhone');
  });

  it('calls onSearchChange with the new value', () => {
    const onSearchChange = vi.fn();
    renderHeader({ onSearchChange });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'test' } });
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith('test');
  });

  it('calls onNewAd when "Разместить" button is clicked', async () => {
    const user = userEvent.setup();
    const onNewAd = vi.fn();
    renderHeader({ onNewAd });
    await user.click(screen.getByRole('button', { name: 'Разместить новое объявление' }));
    expect(onNewAd).toHaveBeenCalledTimes(1);
  });

  it('renders "Войти" button when user is not logged in', () => {
    renderHeader();
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument();
  });
});
