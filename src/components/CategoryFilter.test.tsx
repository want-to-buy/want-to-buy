import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import CategoryFilter from './CategoryFilter';
import type { Ad } from '../types';

function makeAd(overrides: Partial<Ad> = {}): Ad {
  return {
    id: 'id',
    title: 'Title',
    description: 'Desc',
    category: 'electronics',
    budget: '0',
    contact: 'c',
    location: 'l',
    urgency: 'low',
    createdAt: new Date().toISOString(),
    isFulfilled: false,
    ...overrides,
  };
}

describe('CategoryFilter', () => {
  it('renders all category buttons plus "all"', () => {
    const ads: Ad[] = [makeAd({ category: 'electronics' })];
    render(<CategoryFilter selected="all" onSelect={() => {}} ads={ads} />);
    expect(screen.getByRole('button', { name: /Все/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Электроника/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Транспорт/ })).toBeInTheDocument();
  });

  it('shows correct count for each category', () => {
    const ads: Ad[] = [
      makeAd({ id: '1', category: 'electronics' }),
      makeAd({ id: '2', category: 'electronics' }),
      makeAd({ id: '3', category: 'books' }),
    ];
    render(<CategoryFilter selected="all" onSelect={() => {}} ads={ads} />);
    expect(screen.getByRole('button', { name: /Все/ }).textContent).toContain('3');
    expect(screen.getByRole('button', { name: /Электроника/ }).textContent).toContain('2');
    expect(screen.getByRole('button', { name: /Книги/ }).textContent).toContain('1');
  });

  it('calls onSelect with the clicked category key', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<CategoryFilter selected="all" onSelect={onSelect} ads={[]} />);
    await user.click(screen.getByRole('button', { name: /Книги/ }));
    expect(onSelect).toHaveBeenCalledWith('books');
  });
});
