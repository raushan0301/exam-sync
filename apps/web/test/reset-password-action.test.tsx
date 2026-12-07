import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';
import { ResetPasswordAction } from '@/components/admin/ResetPasswordAction';

describe('ResetPasswordAction', () => {
  it('asks first, then resets and tells the admin which password to hand over — never a password itself', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    let calls = 0;
    server.use(
      http.post(`${API_BASE_URL}/students/s-1/reset-password`, () => {
        calls += 1;
        return HttpResponse.json({ reset: true });
      }),
    );
    renderWithProviders(<ResetPasswordAction path="/students/s-1/reset-password" name="Asha Rao" firstPasswordRule="roll number, underscore, name" />);

    await userEvent.click(screen.getByRole('button', { name: /reset password/i }));
    expect(screen.getByText(/signed out on every device/i)).toBeInTheDocument();
    expect(calls).toBe(0); // nothing happens until confirmed

    const dialogButtons = screen.getAllByRole('button', { name: /^reset password$/i });
    await userEvent.click(dialogButtons[dialogButtons.length - 1]);

    await waitFor(() => expect(calls).toBe(1));
    expect(await screen.findByText(/Tell Asha Rao to sign in with the first password/)).toBeInTheDocument();
  });

  it('shows the API\'s reason when the reset is refused', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    server.use(
      http.post(`${API_BASE_URL}/faculty/f-1/reset-password`, () =>
        HttpResponse.json({ message: 'This account is deactivated. Reactivate it before resetting its password.' }, { status: 409 }),
      ),
    );
    renderWithProviders(<ResetPasswordAction path="/faculty/f-1/reset-password" name="Dr. Rao" firstPasswordRule="employee code, underscore, name" />);

    await userEvent.click(screen.getByRole('button', { name: /reset password/i }));
    const dialogButtons = screen.getAllByRole('button', { name: /^reset password$/i });
    await userEvent.click(dialogButtons[dialogButtons.length - 1]);

    expect(await screen.findByText(/Reactivate it before resetting/)).toBeInTheDocument();
  });
});
