import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import React, { ReactNode } from 'react';
import App from './App';
import { AuthProvider } from './context/AuthContext';

vi.mock('framer-motion', () => ({
  motion: {
    div: ({
      children,
      layout: _layout,
      initial: _initial,
      animate: _animate,
      exit: _exit,
      transition: _transition,
      ...props
    }: React.ComponentProps<'div'> & {
      children?: ReactNode;
      layout?: unknown;
      initial?: unknown;
      animate?: unknown;
      exit?: unknown;
      transition?: unknown;
    }) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useReducedMotion: () => true,
}));

// ВАЖНО: Задаем четкие даты, чтобы MacBook всегда был первым (самым новым),
// а Книги — последними. Иначе сортировка по миллисекундам путает порядок.
const SAMPLE_ADS = [
  {
    id: '1',
    title: 'Ищу MacBook Pro M2',
    description: 'desc1',
    location: 'loc1',
    category: 'electronics',
    budget: 'b1',
    contact: 'c1',
    urgency: 'medium',
    isFulfilled: false,
    createdAt: '2026-01-06T00:00:00Z',
  },
  {
    id: '2',
    title: 'Велосипед горный',
    description: 'desc2',
    location: 'loc2',
    category: 'sports',
    budget: 'b2',
    contact: 'c2',
    urgency: 'low',
    isFulfilled: false,
    createdAt: '2026-01-05T00:00:00Z',
  },
  {
    id: '3',
    title: 'Котята шотландской породы',
    description: 'desc3',
    location: 'loc3',
    category: 'pets',
    budget: 'b3',
    contact: 'c3',
    urgency: 'high',
    isFulfilled: false,
    createdAt: '2026-01-04T00:00:00Z',
  },
  {
    id: '4',
    title: '1-комнатная квартира в аренду',
    description: 'desc4',
    location: 'loc4',
    category: 'realty',
    budget: 'b4',
    contact: 'c4',
    urgency: 'high',
    isFulfilled: false,
    createdAt: '2026-01-03T00:00:00Z',
  },
  {
    id: '5',
    title: 'Репетитор по математике ЕГЭ',
    description: 'desc5',
    location: 'loc5',
    category: 'services',
    budget: 'b5',
    contact: 'c5',
    urgency: 'medium',
    isFulfilled: false,
    createdAt: '2026-01-02T00:00:00Z',
  },
  {
    id: '6',
    title: 'Коллекция книг Стивена Кинга',
    description: 'desc6',
    location: 'loc6',
    category: 'books',
    budget: 'b6',
    contact: 'c6',
    urgency: 'low',
    isFulfilled: false,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

function renderApp() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>,
  );
}

describe('App', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/auth/me')
        return Promise.resolve(
          Response.json({
            user: { id: '1', email: 'test@example.invalid', name: 'Test', role: 'CUSTOMER' },
          }),
        );
      if (url === '/api/notifications/1') return Promise.resolve(Response.json([]));
      if (url === '/api/ads' && (!options || options.method === 'GET')) {
        return Promise.resolve({ ok: true, json: async () => SAMPLE_ADS } as Response);
      }
      if (url === '/api/ads' && options?.method === 'POST') {
        const newAd = {
          ...JSON.parse(options.body as string),
          id: 'new-id',
          createdAt: new Date().toISOString(),
          isFulfilled: false,
        };
        return Promise.resolve({ ok: true, json: async () => newAd } as Response);
      }
      if (url.includes('/toggle')) {
        return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
      }
      if (options?.method === 'DELETE') {
        return Promise.resolve({ ok: true, status: 204 } as Response);
      }
      return Promise.reject(new Error('Unknown URL: ' + url));
    });
  });

  it('renders header, sample ads and footer', async () => {
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Хочу Купить!' })).toBeInTheDocument();

    expect(await screen.findByText('6 объявлений')).toBeInTheDocument();
    expect(await screen.findByText('Ищу MacBook Pro M2')).toBeInTheDocument();
    expect(screen.getByText('Велосипед горный')).toBeInTheDocument();
    expect(screen.getByText('Хочу Купить — доска объявлений покупателей')).toBeInTheDocument();
  });

  it('filters ads by search query and shows match counter', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    await user.type(screen.getByRole('searchbox'), 'MacBook');

    await waitFor(() => {
      expect(screen.getByText('Ищу MacBook Pro M2')).toBeInTheDocument();
      expect(screen.queryByText('Велосипед горный')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Найдено: 1 из 6 объявлений/)).toBeInTheDocument();
  });

  it('filters ads by category', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    await user.click(screen.getByRole('button', { name: /Книги/ }));

    await waitFor(() => {
      expect(screen.getByText('Коллекция книг Стивена Кинга')).toBeInTheDocument();
      expect(screen.queryByText('Ищу MacBook Pro M2')).not.toBeInTheDocument();
    });
  });

  it('shows EmptyState when filter matches nothing', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    await user.type(screen.getByRole('searchbox'), 'zzz-no-such-ad-xyz');

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Объявлений не найдено')).toBeInTheDocument();
    expect(screen.getByText(/Найдено: 0 из 6 объявлений/)).toBeInTheDocument();
  });

  it('creates a new ad via form and puts it first', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    await user.click(screen.getByRole('button', { name: 'Разместить новое объявление' }));
    await user.type(screen.getByLabelText(/Что хотите купить/), 'My New Ad Title');
    await user.type(screen.getByLabelText(/Опишите подробнее/), 'Some unique description');
    await user.click(screen.getByRole('button', { name: /Опубликовать объявление/ }));

    expect(await screen.findByText('7 объявлений')).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings[0].textContent).toBe('My New Ad Title');
  });

  it('toggles fulfilled status', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    const toggleButtons = screen.getAllByRole('button', { name: 'Отметить как найденное' });
    expect(toggleButtons.length).toBe(6);

    await user.click(toggleButtons[0]);

    await waitFor(() => {
      expect(screen.getAllByText('Найдено')).toHaveLength(1);
    });
  });

  it('deletes an ad and updates count', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    // Удаляем первую карточку (MacBook)
    await user.click(screen.getAllByRole('button', { name: 'Удалить объявление' })[0]);

    await waitFor(() => {
      expect(screen.queryByText('Ищу MacBook Pro M2')).not.toBeInTheDocument();
    });
    expect(screen.getByText('5 объявлений')).toBeInTheDocument();
  });

  it('hides fulfilled ads when "Показать найденные" is unchecked', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    await user.click(screen.getAllByRole('button', { name: 'Отметить как найденное' })[0]);
    expect(await screen.findByText('Найдено')).toBeInTheDocument();

    // Используем user.click для чекбокса (fireEvent может не триггерить onChange в контролируемых компонентах)
    await user.click(screen.getByRole('checkbox'));

    await waitFor(() => {
      expect(screen.queryByText('Ищу MacBook Pro M2')).not.toBeInTheDocument();
    });
  });

  it('sorts by urgency when selected', async () => {
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Ищу MacBook Pro M2');

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Сортировка объявлений' }),
      'urgency',
    );

    await waitFor(() => {
      const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      expect(titles[0]).toMatch(/Котята|квартира/);
      expect(titles[1]).toMatch(/Котята|квартира/);
    });
  });
});
