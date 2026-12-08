import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdCard from './AdCard';
import type { Ad } from '../types';

function makeAd(overrides: Partial<Ad> = {}): Ad {
  return {
    id: 'card-1',
    title: 'Sample title',
    description: 'Sample description',
    category: 'electronics',
    budget: '1000 руб.',
    contact: 'tg: @user',
    location: 'Москва',
    urgency: 'medium',
    createdAt: new Date('2024-01-01T12:00:00Z').toISOString(),
    isFulfilled: false,
    ...overrides,
  };
}

describe('AdCard', () => {
  it('renders title, description, budget, location and category', () => {
    render(
      <AdCard ad={makeAd()} onView={() => {}} onToggleFulfilled={() => {}} onDelete={() => {}} />,
    );
    expect(screen.getByText('Sample title')).toBeInTheDocument();
    expect(screen.getByText('Sample description')).toBeInTheDocument();
    expect(screen.getByText('1000 руб.')).toBeInTheDocument();
    expect(screen.getByText('Москва')).toBeInTheDocument();
    expect(screen.getByText(/Электроника/)).toBeInTheDocument();
  });

  it('shows "Найдено" badge when ad is fulfilled', () => {
    render(
      <AdCard
        ad={makeAd({ isFulfilled: true })}
        onView={() => {}}
        onToggleFulfilled={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText('Найдено')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Отметить как найденное' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Отметить как активное' })).toBeInTheDocument();
  });

  it('calls onView when title is clicked', async () => {
    const user = userEvent.setup();
    const onView = vi.fn();
    const ad = makeAd();
    render(<AdCard ad={ad} onView={onView} onToggleFulfilled={() => {}} onDelete={() => {}} />);
    await user.click(screen.getByText('Sample title'));
    expect(onView).toHaveBeenCalledWith(ad);
  });

  it('calls onView when "Подробнее" button is clicked', async () => {
    const user = userEvent.setup();
    const onView = vi.fn();
    const ad = makeAd();
    render(<AdCard ad={ad} onView={onView} onToggleFulfilled={() => {}} onDelete={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Подробнее/ }));
    expect(onView).toHaveBeenCalledWith(ad);
  });

  it('calls onToggleFulfilled with ad id', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const ad = makeAd({ id: 'toggle-me' });
    render(<AdCard ad={ad} onView={() => {}} onToggleFulfilled={onToggle} onDelete={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Отметить как найденное' }));
    expect(onToggle).toHaveBeenCalledWith('toggle-me');
  });

  it('calls onDelete with ad id', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const ad = makeAd({ id: 'delete-me' });
    render(<AdCard ad={ad} onView={() => {}} onToggleFulfilled={() => {}} onDelete={onDelete} />);
    await user.click(screen.getByRole('button', { name: 'Удалить объявление' }));
    expect(onDelete).toHaveBeenCalledWith('delete-me');
  });
});
