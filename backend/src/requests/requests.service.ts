import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StaffRequest } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { announce } from '../inbox/inbox-events';
import { money } from '../inbox/audit-events';
import { contactsOf } from '../chat/directory';
import { StaffAttendanceService } from '../staff-attendance/staff-attendance.service';

export const LEAVE_TYPES: Record<string, string> = { PROFESSIONNELLE: 'Professionnelle', PERSONNELLE: 'Personnelle', SYNDICALE: 'Syndicale' };

/** The period of a leave: both dates, in order, 90 days at most. */
export function leavePeriod(body: { leaveType?: string | null; leaveStart?: string | null; leaveEnd?: string | null }) {
  const day = (value: unknown) => {
    const text = String(value || '');
    const date = new Date(`${text}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new BadRequestException('Indiquez les dates de début et de fin de l’absence.');
    return date;
  };
  const leaveStart = day(body?.leaveStart), leaveEnd = day(body?.leaveEnd || body?.leaveStart);
  if (leaveEnd < leaveStart) throw new BadRequestException('La fin de l’absence doit être après son début.');
  if ((leaveEnd.getTime() - leaveStart.getTime()) / 86400000 > 90) throw new BadRequestException('Une demande couvre 90 jours au plus.');
  const leaveType = String(body?.leaveType || 'PERSONNELLE');
  if (!(leaveType in LEAVE_TYPES)) throw new BadRequestException('Type d’absence invalide.');
  return { leaveType, leaveStart, leaveEnd };
}

export const REQUEST_KINDS: Record<string, string> = {
  DISCOUNT: 'Réduction ou remise',
  CANCELLATION: 'Annulation (paiement, facture)',
  EXPENSE: 'Dépense ou achat',
  LEAVE: 'Absence ou permission',
  OTHER: 'Autre demande',
};
const DECIDERS = ['ADMIN', 'DIRECTEUR'];
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

const isDecider = (actor: ActingUser) => (actor?.roles || []).some(role => DECIDERS.includes(String(role).toUpperCase()));
const isAdmin = (actor: ActingUser) => (actor?.roles || []).some(role => String(role).toUpperCase() === 'ADMIN');

type RequestRow = { id: string; authorId: string; recipientId: string | null };

/**
 * Requests: anyone asks (a discount, a cancellation, an expense, a leave…) either the direction (the director
 * or the administrator answers) or one account they can reach, who accepts or refuses with a note; the author
 * is told. An answer is only a recorded reply: it never changes an invoice, a payment or a discount, the person
 * who agrees then does the action with the usual screens and their usual rules.
 */
@Injectable()
export class RequestsService {
  constructor(private readonly prisma: PrismaService, private readonly staff: StaffAttendanceService) {}

  /** The administrator sees every request; the director those to the direction and their own; the others theirs (sent or received). */
  async list(actor: ActingUser, status?: string) {
    const decider = isDecider(actor);
    const scope: Prisma.StaffRequestWhereInput = isAdmin(actor) ? {} : { OR: [{ authorId: actor.userId }, { recipientId: actor.userId }, ...(decider ? [{ recipientId: null }] : [])] };
    const where = { ...scope, ...(status && STATUSES.includes(status) ? { status } : {}) };
    const [items, pending] = await Promise.all([
      this.prisma.staffRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: 200 }),
      this.prisma.staffRequest.count({ where: { ...scope, status: 'PENDING' } }),
    ]);
    return {
      items: items.map(item => ({ ...item, mine: item.authorId === actor.userId, toMe: item.recipientId === actor.userId, canAnswer: item.status === 'PENDING' && this.answers(actor, item) })),
      pending, canDecide: decider, kinds: REQUEST_KINDS, leaveTypes: LEAVE_TYPES,
    };
  }

  /** Who may be asked: the direction, and every account this person can reach. */
  async recipients(actor: ActingUser) {
    return { direction: true, accounts: await contactsOf(this.prisma, actor) };
  }

  /** A request to one account is answered by that account; one to the direction by the director (or the administrator, for the director's own). */
  private answers(actor: ActingUser, request: RequestRow) {
    if (request.recipientId) return request.recipientId === actor.userId;
    return isDecider(actor) && (request.authorId !== actor.userId || isAdmin(actor));
  }

  async create(actor: ActingUser, body: { kind?: string; title?: string; message?: string; amount?: number | string | null; recipientId?: string | null; leaveType?: string | null; leaveStart?: string | null; leaveEnd?: string | null }) {
    const author = actorStamp(actor);
    let recipient: { id: string; name: string; roles: string[] } | null = null;
    if (body?.recipientId) {
      recipient = (await contactsOf(this.prisma, actor)).find(contact => contact.id === body.recipientId) || null;
      if (!recipient) throw new BadRequestException('Destinataire introuvable ou non autorisé.');
    }
    const kind = String(body?.kind || '');
    if (!(kind in REQUEST_KINDS)) throw new BadRequestException('Type de demande invalide.');
    const title = String(body?.title || '').trim();
    const message = String(body?.message || '').trim();
    if (title.length < 3 || title.length > 120) throw new BadRequestException('Indiquez l’objet de la demande (3 à 120 caractères).');
    if (message.length > 2000) throw new BadRequestException('Le détail est trop long (2 000 caractères au plus).');
    let amount: number | null = null;
    if (body?.amount !== undefined && body?.amount !== null && String(body.amount).trim() !== '') {
      amount = Number(String(body.amount).replace(/\s/g, ''));
      if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) throw new BadRequestException('Montant invalide.');
    }
    const leave = kind === 'LEAVE' ? leavePeriod(body) : {};
    let request: StaffRequest | null = null;
    for (let attempt = 0; !request; attempt++) {
      const requestNumber = `DEM-${new Date().getFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
      try {
        request = await this.prisma.$transaction(async tx => {
          const created = await tx.staffRequest.create({ data: { requestNumber, kind, title, message, amount, ...leave, authorId: author.id, authorName: author.name, authorRole: author.role,
            recipientId: recipient?.id ?? null, recipientName: recipient?.name ?? null, recipientRole: recipient?.roles[0] ?? null } });
          await tx.businessAudit.create({ data: { action: 'REQUEST_CREATED', entityId: created.id, actorId: author.id, actorName: author.name, actorRole: author.role,
            details: JSON.stringify({ requestNumber, kind, title, amount, recipient: recipient?.name ?? 'Direction' }) } });
          return created;
        });
      } catch (error) {
        // Two requests drew the same number: draw another one.
        if (attempt < 4 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        throw error;
      }
    }
    // To one account: only that account is told; to the direction: the director and the administrator.
    announce({ sourceKey: `request:${request.id}:new`, category: 'demandes', actorId: author.id, link: '/requests', ...(recipient ? { staff: false, keycloakIds: [recipient.id] } : {}),
      title: `Nouvelle demande : ${title}`, body: `${author.name} — ${REQUEST_KINDS[kind]}${amount ? ` · ${money(amount)}` : ''}${message ? ` : ${message.slice(0, 160)}` : ''}` });
    return request;
  }

  async decide(actor: ActingUser, id: string, body: { decision?: string; note?: string }) {
    const decision = String(body?.decision || '');
    if (!['APPROVED', 'REJECTED'].includes(decision)) throw new BadRequestException('Réponse invalide.');
    const note = String(body?.note || '').trim();
    if (note.length > 1000) throw new BadRequestException('Réponse trop longue (1 000 caractères au plus).');
    if (decision === 'REJECTED' && !note) throw new BadRequestException('Indiquez le motif du refus.');
    const request = await this.prisma.staffRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Demande introuvable.');
    if (request.recipientId) {
      if (request.recipientId !== actor.userId) throw new ForbiddenException(`Seul(e) ${request.recipientName || 'le destinataire'} répond à cette demande.`);
    } else {
      if (!isDecider(actor)) throw new ForbiddenException('Seule la direction répond aux demandes.');
      // A director does not answer their own request: the administrator does.
      if (request.authorId === actor.userId && !isAdmin(actor)) throw new ForbiddenException('Votre propre demande est traitée par l’administrateur.');
    }
    const author = actorStamp(actor);
    let excusedDays: string[] = [];
    await this.prisma.$transaction(async tx => {
      const updated = await tx.staffRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: decision, decidedById: author.id, decidedByName: author.name, decisionNote: note || null, decidedAt: new Date() } });
      if (updated.count !== 1) throw new ConflictException('Cette demande a déjà été traitée ou annulée. Actualisez la liste.');
      await tx.businessAudit.create({ data: { action: 'REQUEST_DECIDED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason: note || null,
        details: JSON.stringify({ requestNumber: request.requestNumber, title: request.title, decision }) } });
      // A leave accepted by the direction: the author's working days of the period become excused.
      if (decision === 'APPROVED' && request.kind === 'LEAVE' && !request.recipientId && request.leaveStart && request.leaveEnd) {
        const person = await tx.user.findUnique({ where: { keycloakId: request.authorId }, select: { id: true } });
        if (person) excusedDays = await this.staff.excuseLeave(tx, person.id, request.leaveStart, request.leaveEnd, `Absence autorisée (${request.requestNumber})`);
        if (excusedDays.length) await tx.businessAudit.create({ data: { action: 'LEAVE_EXCUSED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
          details: JSON.stringify({ requestNumber: request.requestNumber, person: request.authorName, days: excusedDays }) } });
      }
    });
    const accepted = decision === 'APPROVED';
    announce({ sourceKey: `request:${id}:decision`, category: 'demandes', actorId: author.id, keycloakIds: [request.authorId], link: '/requests', ...(request.recipientId ? { staff: false } : {}),
      title: `Demande ${accepted ? 'acceptée' : 'refusée'} : ${request.title}`, body: `${author.name} a ${accepted ? 'accepté' : 'refusé'} la demande ${request.requestNumber} de ${request.authorName}${note ? ` — ${note}` : '.'}` });
    return { ...(await this.prisma.staffRequest.findUnique({ where: { id } })), excusedDays };
  }

  async cancel(actor: ActingUser, id: string) {
    const request = await this.prisma.staffRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Demande introuvable.');
    if (request.authorId !== actor?.userId) throw new ForbiddenException('Seul l’auteur peut retirer sa demande.');
    const author = actorStamp(actor);
    await this.prisma.$transaction(async tx => {
      const updated = await tx.staffRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      if (updated.count !== 1) throw new ConflictException('Cette demande a déjà reçu une réponse.');
      await tx.businessAudit.create({ data: { action: 'REQUEST_CANCELLED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ requestNumber: request.requestNumber, title: request.title }) } });
    });
    announce({ sourceKey: `request:${id}:cancel`, category: 'demandes', actorId: actor.userId, link: '/requests', ...(request.recipientId ? { staff: false, keycloakIds: [request.recipientId] } : {}),
      title: `Demande retirée : ${request.title}`, body: `${request.authorName} a retiré sa demande ${request.requestNumber}.` });
    return this.prisma.staffRequest.findUnique({ where: { id } });
  }
}
