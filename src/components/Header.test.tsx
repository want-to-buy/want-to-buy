import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Header from './Header';

describe('Header', () => {
  it('renders logo, title and total ads count', () => {
    render(<Header searchQuery="" onSearchChange={() => {}} onNewAd={() => {}} totalAds={42} />);
    expect(screen.getByRole('heading', { name: 'Хочу Купить!' })).toBeInTheDocument();
    expect(screen.getByText('42 объявлений')).toBeInTheDocument();
  });

  it('renders the search input with initial value', () => {
    render(
      <Header searchQuery="iPhone" onSearchChange={() => {}} onNewAd={() => {}} totalAds={0} />,
    );
    const input = screen.getByRole('searchbox', { name: 'Поиск по объявлениям' });
    expect(input).toHaveValue('iPhone');
  });

  it('calls onSearchChange with the new value', () => {
    const onSearchChange = vi.fn();
    render(
      <Header searchQuery="" onSearchChange={onSearchChange} onNewAd={() => {}} totalAds={0} />,
    );
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'test' } });
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith('test');
  });

  it('calls onNewAd when "Разместить" button is clicked', async () => {
    const user = userEvent.setup();
    const onNewAd = vi.fn();
    render(<Header searchQuery="" onSearchChange={() => {}} onNewAd={onNewAd} totalAds={0} />);
    await user.click(screen.getByRole('button', { name: 'Разместить новое объявление' }));
    expect(onNewAd).toHaveBeenCalledTimes(1);
  });
});
