import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UnsavedNotice } from '@/components/settings/form-kit';

describe('UnsavedNotice', () => {
  it('shows nothing until a field in its form is edited, then says so', () => {
    render(
      <form>
        <label htmlFor="n">Name</label>
        <input id="n" />
        <UnsavedNotice state={{ message: '', ok: false }} />
      </form>
    );
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } });
    expect(screen.getByRole('status')).toHaveTextContent('You have unsaved changes.');
  });

  it('goes away only when a save succeeds, and stays after a failed save or a form reset', () => {
    const idle = { message: '', ok: false };
    const view = render(
      <form>
        <input aria-label="Inside" />
        <UnsavedNotice state={idle} />
      </form>
    );
    fireEvent.input(screen.getByLabelText('Inside'), { target: { value: 'a' } });
    expect(screen.getByRole('status')).toBeInTheDocument();
    // React resets a form's own fields after every action; that is not a save.
    fireEvent.reset(screen.getByLabelText('Inside').closest('form') as HTMLFormElement);
    expect(screen.getByRole('status')).toBeInTheDocument();
    const rerender = (state: { message: string; ok: boolean }) =>
      view.rerender(
        <form>
          <input aria-label="Inside" />
          <UnsavedNotice state={state} />
        </form>
      );
    rerender({ message: 'Check the fields.', ok: false });
    expect(screen.getByRole('status')).toBeInTheDocument();
    rerender({ message: 'Saved.', ok: true });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('ignores edits outside its form', () => {
    render(
      <>
        <input aria-label="Elsewhere" />
        <form>
          <input aria-label="Inside" />
          <UnsavedNotice state={{ message: '', ok: false }} />
        </form>
      </>
    );
    fireEvent.input(screen.getByLabelText('Elsewhere'), { target: { value: 'a' } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('asks the browser to confirm leaving the page while something is unsaved', () => {
    render(
      <form>
        <input aria-label="Inside" />
        <UnsavedNotice state={{ message: '', ok: false }} />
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
