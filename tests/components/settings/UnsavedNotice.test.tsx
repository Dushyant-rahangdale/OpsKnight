import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UnsavedNotice } from '@/components/settings/form-kit';

describe('UnsavedNotice', () => {
  it('shows nothing until a field in its form is edited, then says so', () => {
    render(
      <form>
        <label htmlFor="n">Name</label>
        <input id="n" />
        <UnsavedNotice />
      </form>
    );
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } });
    expect(screen.getByRole('status')).toHaveTextContent('You have unsaved changes.');
  });

  it('goes away when the form is reset, and ignores edits outside its form', () => {
    render(
      <>
        <input aria-label="Elsewhere" />
        <form>
          <input aria-label="Inside" />
          <UnsavedNotice />
        </form>
      </>
    );
    fireEvent.input(screen.getByLabelText('Elsewhere'), { target: { value: 'a' } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    fireEvent.input(screen.getByLabelText('Inside'), { target: { value: 'a' } });
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.reset(screen.getByLabelText('Inside').closest('form') as HTMLFormElement);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('asks the browser to confirm leaving the page while something is unsaved', () => {
    render(
      <form>
        <input aria-label="Inside" />
        <UnsavedNotice />
      </form>
    );
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.input(screen.getByLabelText('Inside'), { target: { value: 'a' } });
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});
