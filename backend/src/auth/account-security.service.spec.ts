jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { ConfigService } from '@nestjs/config';
import { ForbiddenException } from '@nestjs/common';
import { AccountSecurityService } from './account-security.service';

describe('Account security', () => {
  const config = { get: (key: string) => ({ CORS_ORIGINS: 'https://assakina-school.com', KEYCLOAK_CLIENT_ID: 'oumou-salamat-app' }[key]) } as unknown as ConfigService;
  it('sends a short-lived password action only to an exact enabled account', async () => {
    const service = new AccountSecurityService(config);
    const request = jest.spyOn(service as any, 'request').mockResolvedValueOnce([{ id: 'u1', enabled: true, email: 'awa@example.com' }]).mockResolvedValue(undefined);
    await service.forgotPassword('awa@example.com', 'test-ip');
    expect(request).toHaveBeenLastCalledWith('/users/u1/execute-actions-email?lifespan=900&client_id=oumou-salamat-app&redirect_uri=https%3A%2F%2Fassakina-school.com%2Flogin', ['UPDATE_PASSWORD']);
  });
  it('returns the same message for unknown and disabled accounts and throttles repeated requests', async () => {
    const service = new AccountSecurityService(config);
    const request = jest.spyOn(service as any, 'request').mockResolvedValue([]);
    const absent = await service.forgotPassword('awa@example.com', 'test-ip');
    request.mockResolvedValue([{ id: 'u1', enabled: false, email: 'awa@example.com' }]);
    expect(await service.forgotPassword('awa@example.com', 'test-ip')).toEqual(absent);
    expect(await service.forgotPassword('awa@example.com', 'test-ip')).toEqual(absent);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('does not enroll an unverified mailbox', async () => {
    const service = new AccountSecurityService(config);
    jest.spyOn(service as any, 'request').mockResolvedValue({ emailVerified: false });
    await expect(service.enroll('u1')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('keeps configured second factors and sends enrollment only when absent', async () => {
    const service = new AccountSecurityService(config);
    const request = jest.spyOn(service as any, 'request').mockResolvedValueOnce({ emailVerified: true }).mockResolvedValueOnce([{ type: 'otp' }]);
    expect(await service.enroll('u1')).toEqual({ enabled: true, sent: false });
    request.mockResolvedValueOnce({ emailVerified: true }).mockResolvedValueOnce([]).mockResolvedValueOnce(undefined);
    expect(await service.enroll('u1')).toEqual({ enabled: false, sent: true });
    expect(request).toHaveBeenLastCalledWith(expect.stringContaining('/users/u1/execute-actions-email?'), ['CONFIGURE_TOTP']);
  });
});

describe('Two-step sign-in', () => {
  it('asks for the authenticator code only when the single matching account has one', async () => {
    const service = new AccountSecurityService({ get: () => undefined } as any);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: any) =>
      String(path).startsWith('/users?') ? [{ id: 'kc-1', enabled: true }] : [{ type: 'password' }, { type: 'otp' }]);
    await expect(service.requiresOtp('Awa', '10.0.0.1')).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith('/users?username=awa&exact=true&max=2');
    await service.requiresOtp('awa@ecole.sn', '10.0.0.1');
    expect(request).toHaveBeenCalledWith('/users?email=awa%40ecole.sn&exact=true&max=2');
  });
  it('answers no on any doubt, so the usual sign-in error applies', async () => {
    const service = new AccountSecurityService({ get: () => undefined } as any);
    jest.spyOn(service as any, 'request').mockRejectedValue(new Error('down'));
    await expect(service.requiresOtp('awa', '10.0.0.2')).resolves.toBe(false);
    await expect(service.requiresOtp('', '10.0.0.2')).resolves.toBe(false);
  });
  it('sets the 30-day session lifetimes only when they differ', async () => {
    const service = new AccountSecurityService({ get: () => undefined } as any);
    const request = jest.spyOn(service as any, 'request').mockResolvedValueOnce({ ssoSessionIdleTimeout: 93600, ssoSessionMaxLifespan: 7776000, clientSessionIdleTimeout: 2592000, clientSessionMaxLifespan: 7776000 }).mockResolvedValue(undefined);
    await expect(service.ensureSessionLifetimes()).resolves.toBe(true);
    expect(request).toHaveBeenLastCalledWith('', { ssoSessionIdleTimeout: 2592000 });
  });
});
