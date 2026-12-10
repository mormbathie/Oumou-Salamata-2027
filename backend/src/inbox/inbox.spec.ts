import { auditEvent } from './audit-events';
import { PushService } from './push.service';
import { LiveChanges } from './live-changes';

const audit = (action: string, details: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  ({ id: 'a1', action, entityId: 'e1', actorId: 'kc-actor', actorName: 'Awa Diop', reason: null, details: JSON.stringify(details), ...extra });
const db = {
  student: { findUnique: jest.fn(async () => ({ id: 's1', firstName: 'Bineta', lastName: 'Sow', enrollments: [{ classroomId: 'c1' }] })) },
  invoice: { findUnique: jest.fn(async () => ({ studentId: 's1', title: 'Mensualité octobre', invoiceNumber: 'FAC-1' })) },
  payment: { findUnique: jest.fn(async () => ({ receivedById: 'kc-cashier' })) },
  classroom: { findUnique: jest.fn(async () => ({ name: 'CP A', teacherId: 'u-main', coTeachers: [{ userId: 'u-arabic' }] })) },
  user: { findFirst: jest.fn(async () => ({ firstName: 'Moussa', lastName: 'Fall', username: 'mfall' })) },
};

describe('Notifications from As Sakina actions', () => {
  it('tells the family and the cashier of a cancelled payment', async () => {
    const event = await auditEvent(db, audit('PAYMENT_CANCELLED', { invoiceId: 'i1', amount: 15000, paymentNumber: 'REC-1' }, { reason: 'Erreur de saisie' }));
    expect(event).toMatchObject({ category: 'finances', title: 'Paiement annulé : 15 000 F', studentIds: ['s1'], keycloakIds: ['kc-cashier'], actorId: 'kc-actor' });
    expect(event!.body).toContain('Motif : Erreur de saisie');
  });

  it('announces a family payment once, to the parents of every pupil', async () => {
    const event = await auditEvent(db, audit('PAYMENT_BATCH_SETTLED', { total: 30000, payments: [{ invoiceId: 'i1', paymentNumber: 'REC-1', amount: 15000 }, { invoiceId: 'i2', paymentNumber: 'REC-2', amount: 15000 }] }));
    expect(event).toMatchObject({ title: 'Paiement reçu : 30 000 F', studentIds: ['s1'], parentLink: '/parent-portal' });
  });

  it('keeps discounts, tuition generation and departures for the staff', async () => {
    expect((await auditEvent(db, audit('STUDENT_DISCOUNT_GRANTED', { studentId: 's1' })))!.studentIds).toBeUndefined();
    expect(await auditEvent(db, audit('TUITION_AUTO_COMPLETED', { month: '2026-11', createdCount: 120, toReview: 2 }))).toMatchObject({ category: 'finances', link: '/finances' });
    expect(await auditEvent(db, audit('STUDENT_DEPARTED', { departedOn: '2026-11-03' }))).toMatchObject({ category: 'eleves', userIds: ['u-main', 'u-arabic'] });
    expect(await auditEvent(db, audit('TUITION_AUTO_STARTED'))).toBeNull();
  });

  it('sends account and sign-in matters to the administrators only', async () => {
    expect(await auditEvent(db, audit('ACCOUNT_PIN_LOCKED'))).toMatchObject({ category: 'securite', audience: 'admin', title: 'Code de verrouillage bloqué : Moussa Fall' });
  });

  it('tells the teachers added to a class', async () => {
    expect(await auditEvent(db, audit('CLASS_TEACHERS_CHANGED', { classroom: 'CP A', added: ['u-arabic'], removed: [] }))).toMatchObject({ category: 'administration', userIds: ['u-arabic'], link: '/classes' });
  });

  it('lists any other action for the direction, with its author', async () => {
    expect(await auditEvent(db, audit('FEE_SETTINGS_UPDATED', {}, { reason: 'Nouvelle année' }))).toMatchObject({ category: 'administration', title: 'Paramètres des tarifs modifiés', link: '/fee-settings', body: 'Par Awa Diop. Motif : Nouvelle année' });
  });
});

describe('Phone notifications', () => {
  const prisma: any = { pushSubscription: { upsert: jest.fn(), count: jest.fn(async () => 1), findMany: jest.fn(async () => [{ id: 'd1', endpoint: 'https://push.example/1', p256dh: 'k', auth: 'a' }, { id: 'd2', endpoint: 'https://push.example/2', p256dh: 'k', auth: 'a' }]), update: jest.fn(async () => ({})), deleteMany: jest.fn() } };
  afterEach(() => { delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; jest.clearAllMocks(); });

  it('stays off without server keys: nothing is sent, subscribing is refused', async () => {
    const push = new PushService(prisma);
    expect(push.publicKey()).toEqual({ publicKey: null });
    expect(await push.send(['kc-1'], { title: 'T', body: 'B' })).toBe(0);
    await expect(push.subscribe('kc-1', { subscription: { endpoint: 'https://push.example/1', keys: { p256dh: 'k', auth: 'a' } } })).rejects.toThrow('pas encore configurées');
  });

  it('sends with the server keys and forgets devices that no longer exist', async () => {
    process.env.VAPID_PUBLIC_KEY = 'public'; process.env.VAPID_PRIVATE_KEY = 'private';
    const push = new PushService(prisma);
    push.sender = jest.fn(async (subscription: any) => { if (subscription.endpoint.endsWith('/2')) throw Object.assign(new Error('gone'), { statusCode: 410 }); });
    expect(await push.send(['kc-1'], { title: 'Paiement reçu', body: '15 000 F', link: '/finances' })).toBe(1);
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: 'd2' } });
    const options = (push.sender as jest.Mock).mock.calls[0][2];
    expect(options.vapidDetails).toMatchObject({ publicKey: 'public', privateKey: 'private' });
    await expect(push.subscribe('kc-1', { subscription: { endpoint: 'http://insecure', keys: { p256dh: 'k', auth: 'a' } } })).rejects.toThrow('invalide');
  });
});

describe('Live change counters', () => {
  it('counts writes per area, ignoring sign-in and the bell itself', () => {
    const changes = new LiveChanges();
    changes.bump(LiveChanges.areaOf('/api/finances/payments'));
    changes.bump(LiveChanges.areaOf('/api/auth/login'));
    changes.bump(LiveChanges.areaOf('/api/inbox/read'));
    expect(changes.snapshot().areas).toEqual({ finances: 1 });
  });
});
