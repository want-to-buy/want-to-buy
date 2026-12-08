import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders header, sample ads and footer', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Хочу Купить!' })).toBeInTheDocument();
    expect(screen.getByText('6 объявлений')).toBeInTheDocument();
    expect(screen.getByText('Ищу MacBook Pro M2')).toBeInTheDocument();
    expect(screen.getByText('Велосипед горный')).toBeInTheDocument();
    expect(screen.getByText('Котята шотландской породы')).toBeInTheDocument();
    expect(screen.getByText('1-комнатная квартира в аренду')).toBeInTheDocument();
    expect(screen.getByText('Репетитор по математике ЕГЭ')).toBeInTheDocument();
    expect(screen.getByText('Коллекция книг Стивена Кинга')).toBeInTheDocument();
    expect(screen.getByText('Хочу Купить — доска объявлений покупателей')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Дисклеймер' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Конфиденциальность' })).toBeInTheDocument();
  });

  it('filters ads by search query and shows match counter', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole('searchbox'), 'MacBook');

    await waitFor(() => {
      expect(screen.getByText('Ищу MacBook Pro M2')).toBeInTheDocument();
      expect(screen.queryByText('Велосипед горный')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Найдено: 1 из 6 объявлений/)).toBeInTheDocument();
  });

  it('filters ads by category', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /Книги/ }));

    await waitFor(() => {
      expect(screen.getByText('Коллекция книг Стивена Кинга')).toBeInTheDocument();
      expect(screen.queryByText('Ищу MacBook Pro M2')).not.toBeInTheDocument();
      expect(screen.queryByText('Велосипед горный')).not.toBeInTheDocument();
    });
  });

  it('shows EmptyState when filter matches nothing', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole('searchbox'), 'zzz-no-such-ad-xyz');

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Объявлений не найдено')).toBeInTheDocument();
    expect(screen.getByText(/Найдено: 0 из 6 объявлений/)).toBeInTheDocument();
  });

  it('creates a new ad via form and puts it first', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Разместить новое объявление' }));
    await user.type(screen.getByLabelText(/Что хотите купить/), 'My New Ad Title');
    await user.type(screen.getByLabelText(/Опишите подробнее/), 'Some unique description');
    await user.click(screen.getByRole('button', { name: /Опубликовать объявление/ }));

    expect(screen.getByText('My New Ad Title')).toBeInTheDocument();
    expect(screen.getByText('7 объявлений')).toBeInTheDocument();

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings[0].textContent).toBe('My New Ad Title');
  });

  it('toggles fulfilled status', async () => {
    const user = userEvent.setup();
    render(<App />);

    const toggleButtons = screen.getAllByRole('button', { name: 'Отметить как найденное' });
    expect(toggleButtons.length).toBe(6);

    await user.click(toggleButtons[0]);

    expect(screen.getAllByText('Найдено')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Отметить как активное' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Отметить как найденное' })).toHaveLength(5);
  });

  it('deletes an ad and updates count', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByText('Ищу MacBook Pro M2')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Удалить объявление' })[0]);

    await waitFor(() => {
      expect(screen.queryByText('Ищу MacBook Pro M2')).not.toBeInTheDocument();
    });
    expect(screen.getByText('5 объявлений')).toBeInTheDocument();
  });

  it('hides fulfilled ads when "Показать найденные" is unchecked', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getAllByRole('button', { name: 'Отметить как найденное' })[0]);
    expect(screen.getAllByText('Найдено')).toHaveLength(1);

    await user.click(screen.getByRole('checkbox'));

    await waitFor(() => {
      expect(screen.queryByText('Найдено')).not.toBeInTheDocument();
    });
    // The fulfilled ad's card is gone from the grid
    expect(screen.queryByText('Ищу MacBook Pro M2')).not.toBeInTheDocument();
    // Header still shows total (state not mutated by filter)
    expect(screen.getByText('6 объявлений')).toBeInTheDocument();
  });

  it('sorts by urgency when selected', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Сортировка объявлений' }),
      'urgency',
    );

    await waitFor(() => {
      const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      // high-urgency ads go first: "Котята..." and "1-комнатная квартира..."
      expect(titles[0]).toMatch(/Котята|квартира/);
      expect(titles[1]).toMatch(/Котята|квартира/);
    });
  });
});
