import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { FAMILY_ROLES, ownChildren } from '../auth/role-scope';
import { ActingUser, actorStamp } from '../audit/actor';

const SECRET_KEY = 'receipts.secret';
const STAMP_KEY = 'receipts.stamp';
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE = 700_000;

export type StampSettings = { stamp: string | null; signature: string | null; signerName: string; signerTitle: string };
type Requester = { roles?: string[]; email?: string; emailVerified?: boolean };

/**
 * The receipt a parent downloads: a QR code to check it online (the code is signed with the school's
 * secret, so it cannot be made up) and the stamp and signature the school uploaded, never a drawn one.
 */
@Injectable()
export class ReceiptsService {
  private secretValue?: Buffer;

  constructor(private readonly prisma: PrismaService) {}

  private async secret() {
    if (this.secretValue) return this.secretValue;
    // Created once; every server instance then reads the same value. AppSetting is never exported.
    await this.prisma.appSetting.upsert({ where: { key: SECRET_KEY }, create: { key: SECRET_KEY, value: randomBytes(32).toString('hex') }, update: {} });
    const row = await this.prisma.appSetting.findUnique({ where: { key: SECRET_KEY } });
    this.secretValue = Buffer.from(row!.value, 'hex');
    return this.secretValue;
  }

  private async signature(paymentId: string) {
    return createHmac('sha256', await this.secret()).update(`receipt:${paymentId}`).digest('base64url').slice(0, 22);
  }

  async codeFor(paymentId: string) {
    return `${paymentId}.${await this.signature(paymentId)}`;
  }

  /** Everything the parent copy needs, for a payment the requester may see. */
  async seal(paymentId: string, requester: Requester) {
    const payment = await this.prisma.payment.findUnique({ where: { id: String(paymentId || '') }, select: { id: true, cancelledAt: true, invoice: { select: { studentId: true, cancelledAt: true } } } });
    if (!payment) throw new NotFoundException('Reçu introuvable.');
    const roles = requester?.roles || [];
    if (!roles.some(role => FAMILY_ROLES.includes(role))) {
      const own = roles.includes('PARENT') ? ownChildren(requester) : null;
      if (!own) throw new ForbiddenException('Accès refusé.');
      if (!await this.prisma.student.count({ where: { AND: [{ id: payment.invoice.studentId }, own] } })) throw new ForbiddenException('Ce reçu ne concerne pas vos enfants.');
    }
    if (payment.cancelledAt || payment.invoice.cancelledAt) throw new BadRequestException('Ce paiement est annulé : il ne peut plus servir de justificatif.');
    const code = await this.codeFor(payment.id);
    return { code, path: `/verifier/${code}`, ...(await this.stampSettings()) };
  }

  /** Public check of a receipt from its QR code: only what proves the payment, nothing more. */
  async verify(code: string) {
    const [id, given, extra] = String(code || '').split('.');
    if (!id || !given || extra !== undefined || id.length > 64 || given.length > 64) return { valid: false as const };
    const expected = Buffer.from(await this.signature(id));
    const received = Buffer.from(given);
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return { valid: false as const };
    const payment = await this.prisma.payment.findUnique({ where: { id }, select: { paymentNumber: true, paymentDate: true, amount: true, paymentMethod: true, cancelledAt: true,
      invoice: { select: { title: true, invoiceNumber: true, cancelledAt: true, academicYear: { select: { name: true } }, student: { select: { firstName: true, lastName: true } } } } } });
    if (!payment) return { valid: false as const };
    const student = payment.invoice.student;
    return {
      valid: true as const,
      cancelled: Boolean(payment.cancelledAt || payment.invoice.cancelledAt),
      receiptNumber: payment.paymentNumber,
      paymentDate: payment.paymentDate,
      amount: payment.amount,
      paymentMethod: payment.paymentMethod,
      purpose: payment.invoice.title,
      invoiceNumber: payment.invoice.invoiceNumber,
      schoolYear: payment.invoice.academicYear?.name || null,
      // First name and initial only: the page is public.
      student: `${student.firstName} ${(student.lastName || '').trim().charAt(0)}.`.trim(),
    };
  }

  async stampSettings(): Promise<StampSettings> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: STAMP_KEY } });
    let value: Partial<StampSettings> = {};
    try { value = row ? JSON.parse(row.value) : {}; } catch { value = {}; }
    return { stamp: value.stamp || null, signature: value.signature || null, signerName: value.signerName || '', signerTitle: value.signerTitle || 'La Direction' };
  }

  async saveStamp(body: Partial<StampSettings>, actor: ActingUser) {
    const author = actorStamp(actor);
    const image = (value: unknown, label: string) => {
      if (value === null || value === undefined || value === '') return null;
      const text = String(value);
      if (!IMAGE.test(text)) throw new BadRequestException(`${label} : image PNG ou JPEG attendue.`);
      if (text.length > MAX_IMAGE) throw new BadRequestException(`${label} : image trop lourde (500 Ko au plus).`);
      return text;
    };
    const value: StampSettings = {
      stamp: image(body?.stamp, 'Cachet'),
      signature: image(body?.signature, 'Signature'),
      signerName: String(body?.signerName || '').trim().slice(0, 80),
      signerTitle: String(body?.signerTitle || '').trim().slice(0, 80) || 'La Direction',
    };
    const json = JSON.stringify(value);
    await this.prisma.$transaction([
      this.prisma.appSetting.upsert({ where: { key: STAMP_KEY }, create: { key: STAMP_KEY, value: json }, update: { value: json } }),
      this.prisma.businessAudit.create({ data: { action: 'RECEIPT_STAMP_SAVED', entityId: STAMP_KEY, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ stamp: Boolean(value.stamp), signature: Boolean(value.signature), signerName: value.signerName, signerTitle: value.signerTitle }) } }),
    ]);
    return value;
  }
}
