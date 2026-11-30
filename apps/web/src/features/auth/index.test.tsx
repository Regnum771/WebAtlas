import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const sessionValue = { status: 'anonymous', currentUser: null, login: vi.fn(), logout: vi.fn() };
vi.mock('../../entities/session/model/session.store', () => ({ useSession: () => sessionValue }));
let mockSso: { loginPath: string; endSessionUrl: string } | null = null;
let mockPassword: boolean | undefined;
vi.mock('../../entities/session/model/useAuthConfig', () => ({ useAuthConfig: () => ({ sso: mockSso, password: mockPassword }) }));
const startSsoLogin = vi.fn();
vi.mock('../../entities/session/api/session.api', () => ({ startSsoLogin: (...a: unknown[]) => startSsoLogin(...a) }));

import AuthWidget from './index';
import { ApiError } from '../../shared/api/apiClient';

async function openAndType(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
  await user.type(screen.getByLabelText('Email'), 'a@b.vn');
  await user.type(screen.getByLabelText('Mật khẩu'), 'bi-mat-1');
  await user.click(screen.getByRole('button', { name: 'Hiện' }));
  expect(screen.getByLabelText('Mật khẩu')).toHaveAttribute('type', 'text');
}

/** After reopening: the email is kept, the password is gone and hidden again. */
async function expectCleanReopen(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
  expect(screen.getByLabelText('Email')).toHaveValue('a@b.vn');
  expect(screen.getByLabelText('Mật khẩu')).toHaveValue('');
  expect(screen.getByLabelText('Mật khẩu')).toHaveAttribute('type', 'password');
  expect(screen.getByRole('button', { name: 'Hiện' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByRole('alert')).toBeNull();
}

describe('AuthWidget', () => {
  it('opens the sign-in dialog from the Đăng nhập button', async () => {
    render(<AuthWidget />);
    await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(screen.getByRole('dialog', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  it('shows the field errors, focuses the email and sends nothing when submitted empty', async () => {
    sessionValue.login.mockClear();
    render(<AuthWidget />);
    await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đăng nhập' }));
    expect(screen.getByText('Nhập email.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(sessionValue.login).not.toHaveBeenCalled();
  });

  it('Escape clears the password and hides it again, keeping the email', async () => {
    const user = userEvent.setup();
    render(<AuthWidget />);
    await openAndType(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await expectCleanReopen(user);
  });

  it('closing from the backdrop clears the password and the form error', async () => {
    sessionValue.login.mockReset().mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'bad'));
    const user = userEvent.setup();
    render(<AuthWidget />);
    await openAndType(user);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email hoặc mật khẩu không đúng');
    await user.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
    await expectCleanReopen(user);
  });

  it('a successful sign-in clears the password and hides it again', async () => {
    sessionValue.login.mockReset().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<AuthWidget />);
    await openAndType(user);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đăng nhập' }));
    expect(sessionValue.login).toHaveBeenCalledWith({ email: 'a@b.vn', password: 'bi-mat-1' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectCleanReopen(user);
  });

  it('offers no single sign-on when the API has none configured', async () => {
    mockSso = null;
    render(<AuthWidget />);
    await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(screen.queryByRole('button', { name: 'Đăng nhập một lần' })).toBeNull();
  });

  it('leads with single sign-on, returning to the current page, and keeps the password form', async () => {
    mockSso = { loginPath: '/api/auth/oidc/login', endSessionUrl: 'http://kc/logout' };
    window.history.replaceState(null, '', '/du-lieu?q=ho');
    try {
      render(<AuthWidget />);
      await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
      await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập một lần' }));
      expect(startSsoLogin).toHaveBeenCalledWith('/api/auth/oidc/login', '/du-lieu?q=ho');
      expect(screen.getByLabelText('Email')).toBeInTheDocument();
    } finally {
      mockSso = null;
      window.history.replaceState(null, '', '/');
    }
  });

  it('offers single sign-on alone when the API turns the password sign-in off', async () => {
    mockSso = { loginPath: '/api/auth/oidc/login', endSessionUrl: 'http://kc/logout' };
    mockPassword = false;
    try {
      render(<AuthWidget />);
      await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
      expect(screen.getByRole('button', { name: 'Đăng nhập một lần' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Email')).toBeNull();
      expect(screen.queryByLabelText('Mật khẩu')).toBeNull();
      expect(screen.queryByText('Hoặc dùng tài khoản WebATLAS')).toBeNull();
    } finally {
      mockSso = null;
      mockPassword = undefined;
    }
  });

  it('says sign-in is unavailable when neither method is offered', async () => {
    mockPassword = false;
    try {
      render(<AuthWidget />);
      await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Chưa thể đăng nhập');
      expect(screen.queryByLabelText('Email')).toBeNull();
    } finally {
      mockPassword = undefined;
    }
  });
});
