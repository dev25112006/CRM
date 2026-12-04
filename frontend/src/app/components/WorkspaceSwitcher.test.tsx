import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crmApiFetch } from '../../lib/api-client';
import WorkspaceSwitcher from './WorkspaceSwitcher';

vi.mock('../../lib/api-client', () => ({ crmApiFetch: vi.fn() }));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('WorkspaceSwitcher', () => {
  it('shows the signed-in workspace owner instead of a preview organization label', async () => {
    vi.mocked(crmApiFetch).mockResolvedValue(jsonResponse({
      user: { name: 'Aditya Sharma', email: 'aditya@example.test' },
      organizations: [{ id: 'org-1', name: 'Studio North', role: 'owner' }],
    }));

    render(<WorkspaceSwitcher />);

    expect(await screen.findByRole('button', { name: /Aditya Sharma/ })).toBeInTheDocument();
  });

  it('keeps cached workspace identity and does not call a signed-in user logged out on API failure', async () => {
    sessionStorage.setItem('myr.user', JSON.stringify({ name: 'Aditya Sharma', email: 'aditya@example.test' }));
    sessionStorage.setItem('myr.organization', JSON.stringify({ id: 'org-1', name: 'Studio North', role: 'owner' }));
    vi.mocked(crmApiFetch).mockResolvedValue(new Response('Internal Server Error', { status: 500 }));

    render(<WorkspaceSwitcher />);
    expect(await screen.findByRole('button', { name: /Aditya Sharma/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Aditya Sharma/ }));
    expect(await screen.findByText(/Your sign-in is unchanged/)).toBeInTheDocument();
    expect(screen.queryByText('Sign in to see your workspaces.')).not.toBeInTheDocument();
  });
});
