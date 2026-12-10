import { UsersService, reachableEmail, requestedRoles } from './users.service';
import { BadRequestException, ConflictException } from '@nestjs/common';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));

describe('UsersService password changes', () => {
  const config: any = { get: () => undefined };
  const prisma: any = { user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
  const auth: any = { directLogin: jest.fn().mockResolvedValue({ access_token: 'valid' }) };

  afterEach(() => jest.clearAllMocks());

  it('lets an administrator reset a password without forcing an external password page', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockResolvedValue(null);

    await service.resetPassword('user-id', 'new-password');

    expect(request).toHaveBeenCalledWith('/users/user-id/reset-password', {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: 'new-password', temporary: false }),
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { keycloakId: 'user-id' }, data: { mustChangePassword: true } });
  });

  it('removes only the external password action on an administrator reset', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string, init?: RequestInit) =>
      path === '/users/user-id' && !init ? { requiredActions: ['UPDATE_PASSWORD', 'VERIFY_EMAIL'] } : null);
    await service.resetPassword('user-id', 'new-password');
    expect(request).toHaveBeenCalledWith('/users/user-id', {
      method: 'PUT', body: JSON.stringify({ id: 'user-id', requiredActions: ['VERIFY_EMAIL'] }),
    });
  });

  it('verifies the current password before changing the signed-in user password', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockResolvedValue(null);

    await service.changeOwnPassword({ userId: 'my-id', username: 'awa' }, 'old-password', 'new-password');

    expect(auth.directLogin).toHaveBeenCalledWith('awa', 'old-password', undefined);
    expect(request).toHaveBeenCalledWith('/users/my-id/reset-password', {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: 'new-password', temporary: false }),
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { keycloakId: 'my-id' }, data: { mustChangePassword: false } });
  });

  it('rejects reuse of the current password', async () => {
    const service = new UsersService(config, prisma, auth);
    await expect(service.changeOwnPassword({ userId: 'my-id', username: 'awa' }, 'same-password', 'same-password')).rejects.toBeInstanceOf(BadRequestException);
    expect(auth.directLogin).not.toHaveBeenCalled();
  });

  it('prevents the administrator from removing their own ADMIN role', async () => {
    const service = new UsersService(config, prisma, auth);
    await expect(service.update('my-id', { email: 'admin@school.test', firstName: 'Admin', lastName: 'Test', role: 'ENSEIGNANT' }, 'my-id')).rejects.toBeInstanceOf(ConflictException);
  });

  it('changes an application role while preserving unrelated Keycloak roles', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string) => {
      if (path === '/users/target-id') return { id: 'target-id', username: 'teacher', enabled: true };
      if (path === '/users/target-id/role-mappings/realm') return [{ name: 'ADMIN' }, { name: 'offline_access' }];
      if (path === '/roles/ENSEIGNANT') return { name: 'ENSEIGNANT' };
      return null;
    });
    jest.spyOn(service, 'syncLocalUser').mockResolvedValue(undefined as any);

    const result = await service.update('target-id', { email: 'teacher@school.test', firstName: 'Awa', lastName: 'Test', role: 'ENSEIGNANT' }, 'admin-id');

    expect(result.roles).toEqual(['ENSEIGNANT']);
    expect(request).toHaveBeenCalledWith('/users/target-id/role-mappings/realm', {
      method: 'DELETE', body: JSON.stringify([{ name: 'ADMIN' }]),
    });
    expect(request).toHaveBeenCalledWith('/users/target-id/role-mappings/realm', {
      method: 'POST', body: JSON.stringify([{ name: 'ENSEIGNANT' }]),
    });
  });

  it('does not claim a newly created address was verified', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string) => {
      if (path === '/users?username=awa&exact=true') return [{ id: 'new-id', username: 'awa', email: 'awa@example.test' }];
      if (path === '/roles/ENSEIGNANT') return { name: 'ENSEIGNANT' };
      return null;
    });
    jest.spyOn(service, 'syncLocalUser').mockResolvedValue(undefined as any);
    await service.create({ username: 'awa', email: 'awa@example.test', firstName: 'Awa', lastName: 'Test', password: 'temporary-password', role: 'ENSEIGNANT' });
    expect(request).toHaveBeenCalledWith('/users', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"emailVerified":false'),
    }));
  });

  it('invalidates verification when a user changes their email', async () => {
    const local: any = { user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUnique: jest.fn().mockResolvedValue({ phone: null }), findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new UsersService(config, local, auth);
    let reads = 0;
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/users/my-id') return init?.method === 'PUT'
        ? null : { id: 'my-id', username: 'awa', email: reads++ ? 'new@example.test' : 'old@example.test', emailVerified: reads === 1, firstName: 'Awa', lastName: 'Test' };
      return null;
    });
    await service.updateOwnProfile({ userId: 'my-id' }, { firstName: 'Awa', lastName: 'Test', email: 'new@example.test', phone: '' });
    expect(request).toHaveBeenCalledWith('/users/my-id', expect.objectContaining({
      method: 'PUT', body: expect.stringContaining('"emailVerified":false'),
    }));
  });
});

describe('UsersService roles, phone and sessions', () => {
  const config: any = { get: () => undefined };
  const auth: any = {};
  it('keeps several roles in priority order and refuses unknown ones', () => {
    expect(requestedRoles({ roles: ['parent', 'ENSEIGNANT', 'COMPTABLE'] })).toEqual(['COMPTABLE', 'ENSEIGNANT', 'PARENT']);
    expect(requestedRoles({ role: 'DIRECTEUR' })).toEqual(['DIRECTEUR']);
    expect(() => requestedRoles({ roles: [] })).toThrow(BadRequestException);
    expect(() => requestedRoles({ roles: ['SURVEILLANT_INTERNAT'] })).toThrow(BadRequestException);
  });

  it('adds and removes only the roles that changed', async () => {
    const prisma: any = { user: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) } };
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: any) => {
      if (path === '/users/t1') return { id: 't1', username: 'awa', enabled: true };
      if (path === '/users/t1/role-mappings/realm') return [{ name: 'ENSEIGNANT' }, { name: 'DIRECTEUR' }, { name: 'offline_access' }];
      if (path === '/roles/COMPTABLE') return { name: 'COMPTABLE' };
      return null;
    });
    jest.spyOn(service, 'syncLocalUser').mockResolvedValue(undefined as any);
    const result = await service.update('t1', { email: 'awa@ecole.sn', firstName: 'Awa', lastName: 'Diop', roles: ['ENSEIGNANT', 'COMPTABLE'], phone: '77 123 45 67' }, 'admin');
    expect(result.roles).toEqual(['COMPTABLE', 'ENSEIGNANT']);
    expect(request).toHaveBeenCalledWith('/users/t1/role-mappings/realm', { method: 'DELETE', body: JSON.stringify([{ name: 'DIRECTEUR' }]) });
    expect(request).toHaveBeenCalledWith('/users/t1/role-mappings/realm', { method: 'POST', body: JSON.stringify([{ name: 'COMPTABLE' }]) });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { keycloakId: 't1' }, data: { phone: '77 123 45 67' } });
  });

  it('refuses a phone number another account signs in with', async () => {
    const prisma: any = { user: { findMany: jest.fn().mockResolvedValue([{ phone: '+221771234567' }]) } };
    const service = new UsersService(config, prisma, auth);
    jest.spyOn(service as any, 'request').mockResolvedValue({ id: 't1' });
    await expect(service.update('t1', { email: 'awa@ecole.sn', firstName: 'Awa', lastName: 'Diop', roles: ['ENSEIGNANT'], phone: '77 123 45 67' }, 'admin')).rejects.toBeInstanceOf(ConflictException);
  });

  it('signs a user out of every device and records who did it', async () => {
    const prisma: any = { businessAudit: { create: jest.fn() } };
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: any) =>
      path === '/users/t1' ? { username: 'awa' } : path === '/users/t1/sessions' ? [{}, {}] : null);
    const admin = { userId: 'admin', username: 'admin', roles: ['ADMIN'] };
    await expect(service.logout('t1', admin)).resolves.toEqual({ id: 't1', username: 'awa', sessions: 2 });
    expect(request).toHaveBeenCalledWith('/users/t1/logout', { method: 'POST' });
    expect(prisma.businessAudit.create.mock.calls[0][0].data).toMatchObject({ action: 'USER_SESSIONS_REVOKED', entityId: 't1', actorId: 'admin' });
    await expect(service.logout('admin', admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('e-mails the username, never a password, and only to a real mailbox', async () => {
    const mail = { send: jest.fn() };
    const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue({ phone: '77 123 45 67', role: 'ENSEIGNANT', roles: ['ENSEIGNANT'] }) }, businessAudit: { create: jest.fn() } };
    const service = new UsersService(config, prisma, auth, mail as any);
    jest.spyOn(service as any, 'request').mockResolvedValue({ id: 't1', username: 'awa.diop', firstName: 'Awa', email: 'awa@ecole.sn' });
    await service.sendUsername('t1', 'reminder', { userId: 'admin', username: 'admin', roles: ['ADMIN'] });
    const [to, subject, text] = mail.send.mock.calls[0];
    expect(to).toBe('awa@ecole.sn');
    expect(subject).toContain('As Sakina');
    expect(text).toContain('awa.diop');
    expect(text).toContain('77 123 45 67');
    expect(text).not.toMatch(/mot de passe\s*:/i);
    expect(reachableEmail('parent@parents.invalid')).toBeNull();
    expect(reachableEmail('test@example.com')).toBeNull();
  });
});
