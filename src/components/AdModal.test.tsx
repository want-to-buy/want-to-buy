import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdModal from './AdModal';
import { AuthProvider } from '../context/AuthContext';
import type { Ad } from '../types';
import type { ReactElement } from 'react';

function makeAd(overrides: Partial<Ad> = {}): Ad {
  return {
    id: 'modal-1',
    title: 'Modal title',
    description: 'Modal description',
    category: 'electronics',
    budget: '5000 руб.',
    contact: 'tg: @contact',
    location: 'Санкт-Петербург',
    urgency: 'high',
    createdAt: new Date('2024-01-01T12:00:00Z').toISOString(),
    isFulfilled: false,
    ...overrides,
  };
}

function renderWithAuth(ui: ReactElement) {
  return render(<AuthProvider>{ui}</AuthProvider>);
}

describe('AdModal', () => {
  it('renders dialog with all data and proper ARIA attributes', () => {
    renderWithAuth(<AdModal ad={makeAd()} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby');
    expect(screen.getByText('Modal title')).toBeInTheDocument();
    expect(screen.getByText('Modal description')).toBeInTheDocument();
    expect(screen.getByText('5000 руб.')).toBeInTheDocument();
    expect(screen.getByText('Санкт-Петербург')).toBeInTheDocument();
    expect(screen.getAllByText('tg: @contact').length).toBeGreaterThan(0);
  });

  it('closes when Escape is pressed', () => {
    const onClose = vi.fn();
    renderWithAuth(<AdModal ad={makeAd()} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when backdrop is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithAuth(<AdModal ad={makeAd()} onClose={onClose} />);
    // Backdrop is the outermost div, dialog is the inner child
    const dialog = screen.getByRole('dialog');
    await user.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when dialog content is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithAuth(<AdModal ad={makeAd()} onClose={onClose} />);
    await user.click(screen.getByText('Modal description'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes when X button is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithAuth(<AdModal ad={makeAd()} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Закрыть окно' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows "Успешно найдено!" when fulfilled', () => {
    renderWithAuth(<AdModal ad={makeAd({ isFulfilled: true })} onClose={() => {}} />);
    expect(screen.getByText('Успешно найдено!')).toBeInTheDocument();
  });

  it('does not show call-to-action when fulfilled', () => {
    renderWithAuth(<AdModal ad={makeAd({ isFulfilled: true })} onClose={() => {}} />);
    expect(screen.queryByText(/Знаете, где это можно найти/)).not.toBeInTheDocument();
  });

  it('shows call-to-action when not fulfilled', () => {
    renderWithAuth(<AdModal ad={makeAd({ isFulfilled: false })} onClose={() => {}} />);
    expect(screen.getByText(/Знаете, где это можно найти/)).toBeInTheDocument();
  });
});
