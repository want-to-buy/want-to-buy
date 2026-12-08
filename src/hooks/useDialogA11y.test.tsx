import { render, fireEvent, act, screen } from '@testing-library/react';
import { useState, useRef } from 'react';
import { useDialogA11y } from './useDialogA11y';

function Dialog({ onClose }: { onClose: () => void }) {
  const ref = useDialogA11y(onClose);
  return (
    <div ref={ref} role="dialog" data-testid="dialog" tabIndex={-1}>
      <button data-testid="first">First</button>
      <button data-testid="middle">Middle</button>
      <button data-testid="last">Last</button>
    </div>
  );
}

function EmptyDialog({ onClose }: { onClose: () => void }) {
  const ref = useDialogA11y(onClose);
  return <div ref={ref} role="dialog" data-testid="empty-dialog" tabIndex={-1} />;
}

function Wrapper() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={triggerRef} data-testid="trigger" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      {open && <Dialog onClose={() => setOpen(false)} />}
    </>
  );
}

describe('useDialogA11y', () => {
  it('focuses the first focusable element on mount', () => {
    const { getByTestId } = render(<Dialog onClose={() => {}} />);
    expect(document.activeElement).toBe(getByTestId('first'));
  });

  it('focuses the container itself when there are no focusable elements', () => {
    const { getByTestId } = render(<EmptyDialog onClose={() => {}} />);
    expect(document.activeElement).toBe(getByTestId('empty-dialog'));
  });

  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn();
    render(<Dialog onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('traps focus: Tab on last element moves to first', () => {
    const { getByTestId } = render(<Dialog onClose={() => {}} />);
    const first = getByTestId('first');
    const last = getByTestId('last');
    act(() => last.focus());
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  it('traps focus: Shift+Tab on first element moves to last', () => {
    const { getByTestId } = render(<Dialog onClose={() => {}} />);
    const first = getByTestId('first');
    const last = getByTestId('last');
    act(() => first.focus());
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('does not trap Tab when focus is in the middle', () => {
    const { getByTestId } = render(<Dialog onClose={() => {}} />);
    const middle = getByTestId('middle');
    act(() => middle.focus());
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(middle);
  });

  it('does not throw Tab handling when there are no focusable elements', () => {
    render(<EmptyDialog onClose={() => {}} />);
    expect(() => fireEvent.keyDown(document, { key: 'Tab' })).not.toThrow();
    expect(() => fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })).not.toThrow();
  });

  it('returns focus to previously focused element when dialog closes', () => {
    render(<Wrapper />);
    const trigger = screen.getByTestId('trigger');
    act(() => trigger.focus());
    expect(document.activeElement).toBe(trigger);

    act(() => trigger.click());
    expect(document.activeElement).toBe(screen.getByTestId('first'));

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(document.activeElement).toBe(trigger);
  });
});
