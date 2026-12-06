import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { crmApiFetch } from '../../lib/api-client';
import AuthForm from './AuthForm';

vi.mock('../../lib/api-client', () => ({ crmApiFetch: vi.fn() }));

afterEach(cleanup);

describe('AuthForm', () => {
  it('requires the signup OTP before activating a workspace owner account', async () => {
    const apiFetch = vi.mocked(crmApiFetch);
    apiFetch
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ message: 'Verification code sent.' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ message: 'Account verified.' }),
      } as Response);

    render(<AuthForm mode="signup" />);
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Maya Chen' } });
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Northwind' } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'maya@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.submit(screen.getByRole('button', { name: /Create account/ }).closest('form')!);

    const otpInput = await screen.findByLabelText('Verification code');
    expect(apiFetch).toHaveBeenNthCalledWith(1, '/auth/signup', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        accountType: 'workspace',
        name: 'Maya Chen',
        organizationName: 'Northwind',
        email: 'maya@example.com',
        password: 'password123',
      }),
    }));

    fireEvent.change(otpInput, { target: { value: '123456' } });
    fireEvent.submit(screen.getByRole('button', { name: /Verify account/ }).closest('form')!);

    expect(await screen.findByText('Account verified.')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenNthCalledWith(2, '/auth/signup/verify', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ email: 'maya@example.com', otp: '123456' }),
    }));
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeInTheDocument();
  });

  it('shows OTP entry and resend when initial email delivery fails after signup', async () => {
    vi.mocked(crmApiFetch).mockResolvedValueOnce({
      ok: false,
      text: async () => JSON.stringify({
        error: {
          code: 'signup_otp_delivery_failed',
          message: 'We could not deliver the verification email. Request a new code and try again.',
        },
      }),
    } as Response);

    render(<AuthForm mode="signup" />);
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Maya Chen' } });
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Northwind' } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'maya@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.submit(screen.getByRole('button', { name: /Create account/ }).closest('form')!);

    expect(await screen.findByLabelText('Verification code')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend verification code' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('We could not deliver the verification email.');
  });

  it('server renders the sign-in fields for a faster first paint', async () => {
    const serverHtml = renderToString(<AuthForm mode="signin" />);
    expect(serverHtml).toContain('name="email"');
    expect(serverHtml).toContain('name="password"');
    expect(serverHtml).toContain('type="password"');

    render(<AuthForm mode="signin" />);
    expect(screen.getByRole('textbox', { name: 'Work email' })).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('keeps the interactive password control in the redesigned sign-in', async () => {
    render(<AuthForm mode="signin" />);
    expect(await screen.findByRole('heading', { name: 'Sign in to your workspace' })).toBeInTheDocument();
    const password = screen.getByLabelText('Password') as HTMLInputElement;
    expect(password.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password.type).toBe('text');
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
  });

  it('lets the user choose an active device to sign out and retry login', async () => {
    const apiFetch = vi.mocked(crmApiFetch);
    apiFetch
      .mockResolvedValueOnce({
        ok: false,
        text: async () => JSON.stringify({
          error: {
            code: 'device_limit_reached',
            message: 'This plan allows 2 active devices. Sign out one to continue.',
            details: {
              devices: [{
                sessionId: '11111111-1111-4111-8111-111111111111',
                deviceLabel: 'Chrome on Windows',
                lastSeenAt: '2026-12-01T10:00:00.000Z',
              }],
            },
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        text: async () => JSON.stringify({ error: { code: 'not_found', message: 'That device session is no longer active.' } }),
      } as Response);

    render(<AuthForm mode="signin" />);
    fireEvent.change(await screen.findByLabelText('Work email'), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.submit(screen.getByRole('button', { name: /Sign in to LeadPilot/ }).closest('form')!);

    const signOutButton = await screen.findByRole('button', { name: /Sign out Chrome on Windows/ });
    expect(screen.getByRole('alert')).toHaveTextContent('Sign out one to continue.');
    fireEvent.click(signOutButton);

    await waitFor(() => expect(apiFetch).toHaveBeenNthCalledWith(2, '/auth/login', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@example.com',
        password: 'password123',
        rememberMe: false,
        revokeDeviceSessionId: '11111111-1111-4111-8111-111111111111',
      }),
    })));
  });
});
