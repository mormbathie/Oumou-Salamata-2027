import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AppLockService, MAX_PIN_FAILURES, hashPin, needsPhone, pinMatches, validPin } from './app-lock.service';

const actor = { userId: 'kc-1', username: 'awa', firstName: 'Awa', lastName: 'Diop', roles: ['ENSEIGNANT'] };

function fakePrisma(pin: any) {
  const state = { pin, audits: [] as any[] };
  return {
    state,
    user: {
      findUnique: jest.fn(async () => ({ id: 'u1', keycloakId: 'kc-1', username: 'awa', phone: null, role: 'ENSEIGNANT', roles: ['ENSEIGNANT'] })),
      findMany: jest.fn(async () => [{ phone: '+221 77 123 45 67' }]),
      update: jest.fn(async () => ({})),
    },
    accountPin: {
      findUnique: jest.fn(async () => state.pin && { ...state.pin }),
      update: jest.fn(async ({ data }: any) => {
        state.pin = { ...state.pin, failures: data.failures?.increment ? state.pin.failures + data.failures.increment : data.failures ?? state.pin.failures };
        return { ...state.pin };
      }),
      upsert: jest.fn(async ({ update, create }: any) => { state.pin = state.pin ? { ...state.pin, ...update } : { id: 'p1', ...create, failures: 0 }; }),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    businessAudit: { create: jest.fn(async ({ data }: any) => { state.audits.push(data); }) },
  };
}

describe('Application lock', () => {
  it('refuses codes that are too easy to guess', () => {
    for (const pin of ['123', '1111', '1234', '987654', 'abcd', '1234567']) expect(() => validPin(pin)).toThrow();
    expect(validPin('2580')).toBe('2580');
  });

  it('keeps only a salted hash of the code', async () => {
    const stored = await hashPin('2580');
    expect(stored).not.toContain('2580');
    expect(await pinMatches('2580', stored)).toBe(true);
    expect(await pinMatches('2581', stored)).toBe(false);
    expect(await pinMatches('2580', 'broken')).toBe(false);
  });

  it('asks staff without a phone number for it, never parents', () => {
    expect(needsPhone({ phone: null, role: 'COMPTABLE', roles: ['COMPTABLE'] })).toBe(true);
    expect(needsPhone({ phone: '77 123 45 67', role: 'COMPTABLE', roles: ['COMPTABLE'] })).toBe(false);
    expect(needsPhone({ phone: null, role: 'PARENT', roles: ['PARENT'] })).toBe(false);
  });

  it('closes the session after repeated wrong codes and stays locked until a password sign-in', async () => {
    const prisma = fakePrisma({ id: 'p1', keycloakId: 'kc-1', hash: await hashPin('2580'), failures: 0, signedInAt: null });
    const service = new AppLockService(prisma as any);
    for (let i = 1; i < MAX_PIN_FAILURES; i++) {
      await expect(service.verifyPin(actor, '0000')).rejects.toMatchObject({ response: { code: 'PIN_INVALID', remaining: MAX_PIN_FAILURES - i } });
    }
    await expect(service.verifyPin(actor, '0000')).rejects.toMatchObject({ response: { code: 'PIN_LOCKED' } });
    // Even the right code is refused now.
    await expect(service.verifyPin(actor, '2580')).rejects.toMatchObject({ response: { code: 'PIN_LOCKED' } });
    expect(prisma.state.audits.map(audit => audit.action)).toEqual(['ACCOUNT_PIN_LOCKED']);
  });

  it('requires the current code to change it, except just after a password sign-in', async () => {
    const prisma = fakePrisma({ id: 'p1', keycloakId: 'kc-1', hash: await hashPin('2580'), failures: 0, signedInAt: new Date(Date.now() - 3600_000) });
    const service = new AppLockService(prisma as any);
    await expect(service.setPin(actor, { pin: '4826' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setPin(actor, { pin: '4826', currentPin: '1397' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.state.pin.failures).toBe(1);
    await expect(service.setPin(actor, { pin: '4826', currentPin: '2580' })).resolves.toEqual({ hasPin: true });
    prisma.state.pin.signedInAt = new Date();
    await expect(service.setPin(actor, { pin: '5937' })).resolves.toEqual({ hasPin: true });
    expect(prisma.state.audits.map(audit => audit.action)).toEqual(['ACCOUNT_PIN_CHANGED', 'ACCOUNT_PIN_CHANGED']);
  });

  it('refuses a phone number already used by another account', async () => {
    const service = new AppLockService(fakePrisma(null) as any);
    await expect(service.savePhone(actor, '77 123 45 67')).rejects.toBeInstanceOf(ConflictException);
    await expect(service.savePhone(actor, '78 000 11 22')).resolves.toEqual({ phone: '78 000 11 22', needsPhone: false });
  });
});
