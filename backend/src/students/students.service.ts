import { priceClass } from '../fee-settings/fee-policy';
import { findOrCreateParent } from '../parents/parent-identity';
import { schoolFees, schoolOptions, validateProgramAge, validateOptionsForClass, registrationAdjustment, registrationSnapshot } from '../school/school-options';
import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { planeteFields } from './planete-fields';
import { DocumentsService } from '../documents/documents.service';
import { placeInGroup } from '../classes/class-groups.service';
import { TuitionBillingService } from '../finances/tuition-billing.service';
import { monthLabel, validMonth } from '../finances/invoice-reporting';

/** Thrown to undo a preview's transaction. */
class PreviewRollback extends Error {}
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Gender, StudentStatus, InvoiceType, InvoiceStatus } from '@prisma/client';
import { ActingUser, actorStamp } from '../audit/actor';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeEmail } from '../common/email';
import { familyEmails, isMainParent, isOwnChild, ownChildren, seesFamilies, teacherOnly, withoutFamily, taughtBy, arabicTaughtBy, arabicPupilsTaughtBy, arabicTeacherEmails, teachesArabic, teacherEmails, pupilsTaughtBy, pupilTeacherEmails, teachesPupil } from '../auth/role-scope';

// Roles that see every pupil on their own: a teacher or parent holding one of them is not restricted.
const ALL_PUPILS = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];

type GuardianInput = { parentId?: string; relation?: string; data?: { firstName?: string; lastName?: string; phone?: string; email?: string; relation?: string } };

@Injectable()
export class StudentsService {
  constructor(private prisma: PrismaService, private readonly documents: DocumentsService) {}

  async findAll(params: { classId?: string; search?: string; status?: string; fullDay?: string }, requester: any) {
    const { classId, search, status, fullDay } = params;

    const where: any = {};
    if (fullDay !== undefined) {
      if (!['true', 'false'].includes(fullDay)) throw new BadRequestException('Filtre journée continue invalide.');
      where.fullDay = fullDay === 'true';
    }

    if (status) {
      where.status = status as StudentStatus;
    }

    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { matricule: { contains: search, mode: 'insensitive' } },
      ];
    }

    const roles: string[] = requester?.roles || [];
    const isTeacher = teacherOnly(roles, ALL_PUPILS);
    const isParent = roles.includes('PARENT') && !isTeacher && !roles.some((role) => ALL_PUPILS.includes(role));
    if (isParent) {
      if (!requester.email || !requester.emailVerified) throw new ForbiddenException('Vérifiez votre adresse e-mail pour accéder aux dossiers de vos enfants.');
      where.AND = [ownChildren(requester)!];
    } else if (isTeacher) {
      if (!requester.email) return [];
      const assigned = await this.prisma.classroom.findMany({
        where: taughtBy(requester.email),
        select: { id: true },
      });
      const classroomIds = assigned.map((item) => item.id);
      // A teacher who is also a parent sees the pupils of their classes and their own children.
      const own = roles.includes('PARENT') && !classId ? ownChildren(requester) : null;
      // An Arabic teacher also sees the pupils of his Arabic classes, whatever their French class.
      const arabic = !classId && await this.prisma.arabicClass.count({ where: arabicTaughtBy(requester.email) }) ? arabicPupilsTaughtBy(requester.email) : null;
      if ((classroomIds.length === 0 && !own && !arabic) || (classId && !classroomIds.includes(classId))) return [];
      // A teacher leading a group of the class (girls / boys…) sees only that group.
      const taught: Prisma.StudentWhereInput = { enrollments: { some: { ...pupilsTaughtBy(requester.email), classroomId: classId ? classId : { in: classroomIds } } } };
      const reach = [taught, ...(arabic ? [arabic] : []), ...(own ? [own] : [])];
      where.AND = [reach.length > 1 ? { OR: reach } : taught];
    } else if (classId) {
      where.enrollments = { some: { classroomId: classId } };
    }

    const students = await this.prisma.student.findMany({
      where,
      include: {
        departure: true,
        parent: isTeacher
          ? { select: { id: true, firstName: true, lastName: true, phone: true, relation: true, email: true } }
          : true,
        guardians: { include: { parent: isTeacher ? { select: { id: true, firstName: true, lastName: true, phone: true, relation: true, email: true } } : true }, orderBy: { createdAt: 'asc' } },
        enrollments: {
          where: { academicYear: { isCurrent: true } },
          include: {
            classroom: true,
            classGroup: { select: { id: true, name: true } },
            academicYear: true,
          },
          orderBy: { enrollmentDate: 'desc' },
          take: 1,
        },
        ...(!isTeacher ? {
          invoices: {
            where: { cancelledAt: null },
            select: { amount: true, paidAmount: true, balance: true, status: true, type: true, category: true, registrationOptions: true },
          },
        } : {}),
      },
      orderBy: { lastName: 'asc' },
    });
    if (!isTeacher || seesFamilies(roles)) return students;
    // Teachers do not see the families, except their own children's when they are parents too.
    return students.map((student) => roles.includes('PARENT') && isOwnChild(student, requester) ? student : withoutFamily(student));
  }

  async findOne(id: string, requester: any) {
    const roles: string[] = requester?.roles || [];
    const isManager = roles.includes('ADMIN') || roles.includes('DIRECTEUR');
    const isTeacher = teacherOnly(roles, ALL_PUPILS);
    const isParent = roles.includes('PARENT') && !isTeacher && !roles.some((role) => ALL_PUPILS.includes(role));
    if (isParent && (!requester.email || !requester.emailVerified)) throw new ForbiddenException('Vérifiez votre adresse e-mail pour accéder aux dossiers de vos enfants.');
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        departure: true,
        parent: isTeacher
          ? { select: { id: true, firstName: true, lastName: true, phone: true, relation: true, email: true } }
          : { include: { ...((isManager || isParent) ? { documents: { orderBy: { createdAt: 'desc' as const } } } : {}) } },
        guardians: { include: { parent: isTeacher ? { select: { id: true, firstName: true, lastName: true, phone: true, relation: true, email: true } } : true }, orderBy: { createdAt: 'asc' } },
        ...((isManager || isParent) ? { documents: { orderBy: { createdAt: 'desc' as const } } } : {}),
        enrollments: {
          include: { classroom: { include: { ...teacherEmails, groups: { select: { teacher: { select: { email: true } } } } } }, classGroup: { select: { id: true, name: true, teacher: { select: { email: true } } } }, academicYear: true },
          orderBy: [{ academicYear: { isCurrent: 'desc' } }, { academicYear: { startDate: 'desc' } }],
        },
        arabicClass: { select: { id: true, name: true, level: true, academicYear: { select: { isCurrent: true } }, teacher: { select: { email: true, firstName: true, lastName: true } }, groups: arabicTeacherEmails.arabicClass.select.groups } },
        arabicGroup: { select: { id: true, name: true, teacher: { select: { email: true } } } },
        ...(!isTeacher ? {
          invoices: { include: { payments: true }, orderBy: { createdAt: 'desc' } },
        } : {}),
        grades: {
          include: { subject: true },
          orderBy: { date: 'desc' },
        },
        reportCards: {
          include: { classroom: true },
          orderBy: { term: 'asc' },
        },
        attendances: {
          include: { classroom: { select: { name: true } } },
          orderBy: { date: 'desc' },
          take: 30,
        },
      },
    });

    if (!student) {
      throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);
    }

    if (isParent && !isOwnChild(student as any, requester)) {
      throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);
    }
    // Another responsible person sees the child, not the main parent's identity papers.
    if (isParent && !isMainParent(student as any, requester) && (student as any).parent?.documents) (student as any).parent = { ...(student as any).parent, documents: [] };
    const ownChild = isTeacher && roles.includes('PARENT') && isOwnChild(student as any, requester);
    if (isTeacher && !ownChild &&
        !student.enrollments.some((item) => teachesPupil(item as any, requester.email)) && !teachesArabic(student, requester.email)) {
      throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);
    }
    if (roles.includes('COMPTABLE') && !isManager) {
      delete (student as any).documents;
      if (student.parent) delete (student.parent as any).documents;
    }

    const attendanceGroups = await this.prisma.attendance.groupBy({
      by: ['status'],
      where: { studentId: id },
      _count: { _all: true },
    });
    const attendanceSummary = {
      total: attendanceGroups.reduce((sum, group) => sum + group._count._all, 0),
      present: attendanceGroups.find((group) => group.status === 'PRESENT')?._count._all || 0,
      absent: attendanceGroups.find((group) => group.status === 'ABSENT')?._count._all || 0,
      late: attendanceGroups.find((group) => group.status === 'LATE')?._count._all || 0,
      excused: attendanceGroups.find((group) => group.status === 'EXCUSED')?._count._all || 0,
    };
    // The Arabic classes' roll calls appear in the same history, under the Arabic class's name.
    const arabic = await this.prisma.arabicAttendance.findMany({ where: { studentId: id }, include: { arabicClass: { select: { name: true } } }, orderBy: { date: 'desc' }, take: 30 });
    if (arabic.length) (student as any).attendances = [...student.attendances, ...arabic.map(({ arabicClass, ...record }) => ({ ...record, classroomId: null, checkInAt: null, classroom: { name: arabicClass.name } }))]
      .sort((a: any, b: any) => +new Date(b.date) - +new Date(a.date)).slice(0, 30);
    const visible = isTeacher && !seesFamilies(roles) && !ownChild ? withoutFamily(student) : student;
    return { ...visible, attendanceSummary, calculatedFees: student.enrollments[0] ? schoolFees(student, await priceClass(this.prisma,student.enrollments[0].classroom)) : null };
  }

  async getPhoto(id: string, requester: any) {
    const roles: string[] = requester?.roles || [];

    const student = await this.prisma.student.findUnique({
      where: { id },
      select: {
        id: true,
        ...familyEmails,
        enrollments: {
          select: pupilTeacherEmails,
        },
        ...arabicTeacherEmails,
      },
    });
    if (!student) throw new NotFoundException('Élève introuvable.');

    // Union of the account's roles: each role opens the photos it would open on its own.
    const allowed = roles.some((role) => [...ALL_PUPILS, 'CONTROLEUR_PRESENCE'].includes(role)) ||
      (roles.includes('ENSEIGNANT') && (student.enrollments.some((item) => teachesPupil(item, requester.email)) || teachesArabic(student, requester.email))) ||
      (roles.includes('PARENT') && isOwnChild(student, { ...requester, emailVerified: true }));
    if (!allowed) throw new NotFoundException('Élève introuvable.');
    return this.documents.studentPhoto(id);
  }

  private async findDuplicates(tx: Prisma.TransactionClient, data: any) {
    const name = (value: string) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
    const phone = (value: string) => String(value || '').replace(/\D/g, '').replace(/^(00221|221)(?=\d{9}$)/, '');
    const birth = new Date(data.dateOfBirth);
    if (!Number.isFinite(birth.getTime())) throw new BadRequestException('Date de naissance invalide.');
    const from = new Date(birth.toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const to = new Date(from.getTime() + 86400000);
    const candidates = await tx.student.findMany({
      where: { dateOfBirth: { gte: from, lt: to } },
      include: { parent: { select: { id: true, phone: true } } },
    });
    const chosenParent = data.parentId ? await tx.parent.findUnique({ where: { id: data.parentId }, select: { phone: true } }) : null;
    const parentPhone = phone(chosenParent?.phone || data.parentData?.phone);
    return candidates.filter(row => name(row.firstName) === name(data.firstName) && name(row.lastName) === name(data.lastName) &&
      (data.parentId ? row.parentId === data.parentId || (!!parentPhone && phone(row.parent?.phone || '') === parentPhone)
        : parentPhone ? phone(row.parent?.phone || '') === parentPhone : !row.parentId))
      .map(row => ({ id: row.id, matricule: row.matricule, firstName: row.firstName, lastName: row.lastName }));
  }

  async create(data: {
    ien?: string | null;
    birthCertificate?: boolean;
    repeating?: boolean;
    firstName: string;
    lastName: string;
    gender: Gender;
    dateOfBirth: string | Date;
    placeOfBirth?: string;
    address?: string;
    bloodGroup?: string;
    photoUrl?: string;
    classroomId?: string;
    academicYearId?: string;
    parentId?: string;
    /** Other people responsible for the pupil (father, mother, guardian), besides the main parent. */
    guardians?: GuardianInput[];
    parentData?: {
      firstName: string;
      lastName: string;
      phone: string;
      email?: string;
      relation?: string;
      address?: string;
      profession?: string;
    };
    generateInvoice?: boolean;
    supplies?: boolean;
    fullDay?: boolean;
    transportZone?: number | null;
    karate?: boolean;
    eveningClasses?: boolean;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    healthNotes?: string;
    schoolItemsProvided?: string;
    duplicateOverrideReason?: string;
    /** Import of pupils already at school: the day they were registered this year (default: now). */
    enrollmentDate?: string;
    /** A pupil already at school and typed in late (direction only): the day they really came, billed from then. */
    presentSince?: string;
  }, actor: ActingUser) {
    const presentSince = data.presentSince ? String(data.presentSince) : '';
    if (presentSince) {
      if (!actor?.roles?.some(role => role === 'ADMIN' || role === 'DIRECTEUR')) throw new ForbiddenException('Seuls l’administrateur et le directeur indiquent une date d’entrée passée.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(presentSince) || new Date(`${presentSince}T00:00:00Z`) > new Date()) throw new BadRequestException('Date « présent depuis » invalide ou dans le futur.');
      if (!data.classroomId) throw new BadRequestException('Choisissez la classe de l’élève pour indiquer sa date d’entrée.');
      const room = await this.prisma.classroom.findUnique({ where: { id: data.classroomId }, include: { academicYear: true } });
      if (room && (new Date(`${presentSince}T00:00:00Z`) < new Date(room.academicYear.startDate.toISOString().slice(0, 10) + 'T00:00:00Z'))) throw new BadRequestException(`La date « présent depuis » doit être dans l’année scolaire ${room.academicYear.name}.`);
    }
    const author = actorStamp(actor);
    const options = schoolOptions(data as any);
    const selectedClass = data.classroomId ? await this.prisma.classroom.findUnique({ where: { id: data.classroomId }, }) : null;
    if (data.classroomId && !selectedClass) throw new BadRequestException('Classe sélectionnée introuvable.');
    validateProgramAge(selectedClass?.program, data.dateOfBirth);
    validateOptionsForClass(options, selectedClass);
    const studentId = await this.prisma.$transaction(async (tx) => {
    // Generate matricule
    // Serialize registration numbering; deletion must never reuse a matricule.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261007)`;
    const duplicates = await this.findDuplicates(tx, data);
    const reason = data.duplicateOverrideReason?.trim();
    if (duplicates.length && (!reason || reason.length < 10 || reason.length > 1000)) {
      throw new ConflictException({ message: 'Un dossier similaire existe déjà. Vérifiez le matricule avant de poursuivre. Pour un homonyme, indiquez un motif de dérogation (10 à 1 000 caractères).', duplicates });
    }
    const records = await tx.student.findMany({ select: { matricule: true } });
    const currentYear = new Date().getFullYear();
    const maximum = Math.max(0, ...records.map(row => { const match = row.matricule.match(new RegExp(`^OS-${currentYear}-(\\d+)$`)); return match ? Number(match[1]) : 0; }));
    const counter = await tx.registrationCounter.findUnique({ where: { year: currentYear } });
    const nextNumber = Math.max(maximum, counter?.value || 0) + 1;
    await tx.registrationCounter.upsert({ where: { year: currentYear }, update: { value: nextNumber }, create: { year: currentYear, value: nextNumber } });
    const matricule = `OS-${currentYear}-${String(nextNumber).padStart(4, '0')}`;

    let parentId = data.parentId;

    // Create parent if new parent data provided
    if (!parentId && data.parentData && data.parentData.firstName && data.parentData.phone) {
      const parent = await findOrCreateParent(tx, { ...data.parentData, email: normalizeEmail(data.parentData.email) });
      parentId = parent.id;
    }

    // Create student
    const student = await tx.student.create({
      data: {
        ...options,
        matricule,
        duplicateOverrideReason: duplicates.length ? reason : null,
        firstName: data.firstName,
        lastName: data.lastName,
        gender: data.gender,
        dateOfBirth: new Date(data.dateOfBirth),
        placeOfBirth: data.placeOfBirth,
        ...planeteFields(data),
        address: data.address,
        bloodGroup: data.bloodGroup,
        photoUrl: data.photoUrl,
        parentId,
        createdById: author.id,
        createdByName: author.name,
        createdByRole: author.role,
      },
      include: { parent: true },
    });
    const guardians = await this.guardianRows(tx, data.guardians, data.lastName, parentId);
    if (guardians.length) await tx.studentGuardian.createMany({ data: guardians.map(row => ({ ...row, studentId: student.id })) });

    // Handle Enrollment if classroomId provided
    if (data.classroomId) {
      let academicYearId = data.academicYearId;
      if (!academicYearId) {
        const currentYearRecord = await tx.academicYear.findFirst({
          where: { isCurrent: true },
        });
        academicYearId = currentYearRecord?.id;
      }

      if (academicYearId) {
        await tx.enrollment.create({
          data: {
            studentId: student.id,
            classroomId: data.classroomId,
            academicYearId,
            status: 'REGISTERED',
            ...(data.enrollmentDate ? { enrollmentDate: new Date(data.enrollmentDate) } : {}),
            registeredById: author.id,
            registeredByName: author.name,
            registeredByRole: author.role,
          },
        });
        // A class shared by groups (girls / boys…): the new pupil joins the group of their sex.
        await placeInGroup(tx, student.id, academicYearId);

        // Generate Registration invoice if requested
        if (data.generateInvoice !== false) {
          const classroom = await tx.classroom.findUnique({
            where: { id: data.classroomId },
          });

          if (classroom) {
            const priced = await priceClass(tx,classroom);
            const billingYear = await tx.academicYear.findUnique({ where: { id: academicYearId } });
            const includedMonth = billingYear ? `${billingYear.endDate.getUTCFullYear()}-07` : null; // July is included in every class registration.
            await tx.invoice.create({
              data: {
                invoiceNumber: `FAC-${currentYear}-${randomUUID().toUpperCase()}`,
                studentId: student.id,
                academicYearId,
                title: `${!student.fullDay && ['PRESCHOOL', 'ELEMENTARY'].includes(classroom.program || '') ? 'Forfait initial (une mensualité incluse)' : 'Inscription'} - ${classroom.name}`,
                type: InvoiceType.REGISTRATION,
                registrationOptions: registrationSnapshot(student,priced),
                includedTuitionMonth: includedMonth,
                amount: schoolFees(student, priced).registrationFee,
                paidAmount: 0,
                balance: schoolFees(student, priced).registrationFee,
                dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), // in 15 days
                status: InvoiceStatus.UNPAID,
                createdById: author.id,
                createdByName: author.name,
                createdByRole: author.role,
              },
            });
          }
        }
      }
    }

    if (duplicates.length) await tx.businessAudit.create({ data: {
      action: 'STUDENT_DUPLICATE_OVERRIDE', entityId: student.id,
      actorId: author.id, actorName: author.name, actorRole: author.role,
      reason, details: JSON.stringify({ existingIds: duplicates.map(row => row.id) }),
    } });
    return student.id;
    });

    // Typed in late: the months since the pupil really came are billed now, as the monthly run would have.
    if (presentSince) await this.fixLateRegistrations({ items: [{ studentId, date: presentSince }], reason: `Présent depuis le ${presentSince.split('-').reverse().join('/')}, saisi le ${new Date().toISOString().slice(0, 10).split('-').reverse().join('/')}` }, actor);

    return this.findOne(studentId, { roles: ['ADMIN', 'DIRECTEUR'] });
  }

  async quote(data: any) {
    const classroom = await this.prisma.classroom.findUnique({ where: { id: data.classroomId || '' } });
    if (!classroom) throw new BadRequestException('Choisissez une classe.');
    const options = schoolOptions(data);
    validateOptionsForClass(options, classroom);
    const fees = schoolFees(options, await priceClass(this.prisma,classroom));
    if (!data.studentId) return fees;
    const current = await this.prisma.student.findUnique({ where: { id: data.studentId }, include: {
      enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, include: { classroom: true } },
    } });
    if (!current) throw new NotFoundException('Élève introuvable.');
    const enrollment = current.enrollments[0];
    const invoices = enrollment ? await this.prisma.invoice.findMany({ where: { studentId: current.id, academicYearId: enrollment.academicYearId, type: InvoiceType.REGISTRATION, cancelledAt: null } }) : [];
    if (invoices.length > 1) throw new BadRequestException('Plusieurs factures d’inscription existent : faites vérifier le dossier.');
    const invoice = invoices[0];
    const changed = ['fullDay', 'karate', 'transportZone'].some(key => data[key] !== undefined && (current[key] || false) !== (options[key] || false));
    const delta = changed && enrollment && invoice ? registrationAdjustment(current, { ...current, ...options }, enrollment.classroom, classroom, invoice).delta : 0;
    return { ...fees, projectedAmount: invoice ? invoice.amount + delta : null, paidAmount: invoice?.paidAmount ?? null,
      projectedBalance: invoice ? invoice.amount + delta - invoice.paidAmount : null };
  }

  /** The other people responsible for a pupil: existing parents or new ones (found again by name and phone), never the main parent. */
  private async guardianRows(tx: Prisma.TransactionClient, list: unknown, lastName: string, primaryParentId?: string | null) {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) throw new BadRequestException('Liste des responsables invalide.');
    if (list.length > 4) throw new BadRequestException('Quatre autres responsables au plus par élève.');
    const rows: { parentId: string; relation: string }[] = [];
    for (const item of list as GuardianInput[]) {
      const relation = String(item?.relation || item?.data?.relation || '').trim().slice(0, 40) || 'Tuteur';
      let parentId = typeof item?.parentId === 'string' ? item.parentId : '';
      if (parentId) {
        if (!await tx.parent.findUnique({ where: { id: parentId }, select: { id: true } })) throw new BadRequestException('Responsable introuvable.');
      } else {
        const firstName = String(item?.data?.firstName || '').trim(), phone = String(item?.data?.phone || '').trim();
        if (!firstName || !phone) throw new BadRequestException('Prénom et téléphone obligatoires pour chaque responsable.');
        if (phone.replace(/\D/g, '').length < 7) throw new BadRequestException(`Téléphone du responsable ${firstName} invalide.`);
        const parent = await findOrCreateParent(tx, { firstName, lastName: String(item.data!.lastName || '').trim() || lastName.trim(), phone, relation, email: normalizeEmail(item.data!.email) } as any);
        parentId = parent.id;
      }
      if (parentId !== primaryParentId && !rows.some(row => row.parentId === parentId)) rows.push({ parentId, relation });
    }
    return rows;
  }

  async update(id: string, data: any, actor: ActingUser) {
    const author = actorStamp(actor);
    const existing = await this.prisma.student.findUnique({ where: { id }, select: { id: true, parentId: true, dateOfBirth: true, enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, select: { academicYearId: true, classroom: { select: { id: true, name: true, level: true, program: true, registrationFee: true, monthlyTuition: true } } } } } });
    if (!existing) throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);

    const nextClass = data.classroomId ? await this.prisma.classroom.findUnique({ where: { id: data.classroomId }, select: { program: true } }) : null;
    if (data.classroomId && !nextClass) throw new BadRequestException('Classe sélectionnée introuvable.');
    validateProgramAge(nextClass?.program || existing.enrollments[0]?.classroom?.program, data.dateOfBirth || existing.dateOfBirth);
    const studentData: any = schoolOptions(data);
    studentData.updatedById = author.id;
    studentData.updatedByName = author.name;
    for (const field of ['firstName', 'lastName', 'gender', 'placeOfBirth', 'address', 'bloodGroup', 'status', 'photoUrl']) {
      if (data[field] !== undefined) studentData[field] = data[field];
    }
    if (data.dateOfBirth !== undefined) studentData.dateOfBirth = new Date(data.dateOfBirth);
    Object.assign(studentData, planeteFields(data));

    if (Object.keys(studentData).length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
        const current = await tx.student.findUnique({ where: { id }, include: { enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, include: { classroom: true } } } });
        if (!current) throw new NotFoundException('Élève introuvable.');
        if (await tx.studentDeparture.findUnique({ where: { studentId: id } })) throw new BadRequestException('Ce dossier est conservé après un départ et ne peut plus être modifié ici.');
        const enrollment = current.enrollments[0];
        const classroom = data.classroomId ? await tx.classroom.findUnique({ where: { id: data.classroomId } }) : enrollment?.classroom;
        const next = { ...current, ...studentData };
        const billingChanged = ['fullDay', 'karate', 'transportZone'].some(key => data[key] !== undefined && (current[key] || false) !== (next[key] || false));
        const optionsChanged = billingChanged || (data.supplies !== undefined && current.supplies !== next.supplies);
        if (optionsChanged || (data.classroomId && data.classroomId !== enrollment?.classroomId)) validateOptionsForClass(next, classroom);
        if (billingChanged && enrollment && classroom) {
          // Lock invoices before reading their paid amounts: simultaneous cash receipts remain safe.
          await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE "studentId" = ${id} AND "academicYearId" = ${enrollment.academicYearId} AND type = 'REGISTRATION' FOR UPDATE`);
          const invoices = await tx.invoice.findMany({ where: { studentId: id, academicYearId: enrollment.academicYearId, type: InvoiceType.REGISTRATION, cancelledAt: null } });
          if (invoices.length > 1) throw new BadRequestException('Plusieurs factures d’inscription existent : faites vérifier le dossier avant de changer les options.');
          const invoice = invoices[0];
          if (invoice) {
            const adjustment = registrationAdjustment(current, next, enrollment.classroom, classroom, invoice);
            const amount = invoice.amount + adjustment.delta;
            if (amount < invoice.paidAmount || amount < 0) throw new BadRequestException('La modification ferait passer le montant dû sous les paiements encaissés. Une régularisation comptable est nécessaire.');
            const balance = amount - invoice.paidAmount;
            await tx.invoice.update({ where: { id: invoice.id }, data: { amount, balance, registrationOptions: adjustment.registrationOptions, ...(invoice.grossAmount != null ? { grossAmount: invoice.grossAmount + adjustment.delta } : {}),
              status: balance === 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID } });
          }
        }
        if (data.parentData) {
          const parentData: any = {};
          for (const field of ['firstName', 'lastName', 'phone', 'email', 'address', 'profession', 'relation']) {
            if (data.parentData[field] !== undefined) {
              const value = typeof data.parentData[field] === 'string' ? data.parentData[field].trim() : data.parentData[field];
              if (['firstName', 'lastName', 'phone'].includes(field) && !value) continue;
              parentData[field] = value || null;
            }
          }
          if (current.parentId) {
            if (parentData.email !== undefined) parentData.email = normalizeEmail(parentData.email);
            await tx.parent.update({ where: { id: current.parentId }, data: parentData });
          } else if (parentData.firstName && parentData.phone) {
            if (parentData.email !== undefined) parentData.email = normalizeEmail(parentData.email);
            const parent = await findOrCreateParent(tx, parentData);
            studentData.parentId = parent.id;
          }
        }

        await tx.student.update({ where: { id }, data: studentData });
        if (Array.isArray(data.guardians)) {
          // The whole list is sent: it replaces the previous one. Each change is recorded, it opens or closes access to the child.
          const rows = await this.guardianRows(tx, data.guardians, next.lastName, studentData.parentId || current.parentId);
          const before = await tx.studentGuardian.findMany({ where: { studentId: id }, include: { parent: { select: { firstName: true, lastName: true } } } });
          const key = (row: { parentId: string; relation: string }) => `${row.parentId}|${row.relation}`;
          if (before.map(key).sort().join() !== rows.map(key).sort().join()) {
            await tx.studentGuardian.deleteMany({ where: { studentId: id } });
            if (rows.length) await tx.studentGuardian.createMany({ data: rows.map(row => ({ ...row, studentId: id })) });
            const names = await tx.parent.findMany({ where: { id: { in: rows.map(row => row.parentId) } }, select: { id: true, firstName: true, lastName: true } });
            const label = (parentId: string, relation: string, people: { id?: string; firstName: string; lastName: string }[]) => { const person = people.find(item => item.id === parentId); return `${person ? `${person.firstName} ${person.lastName}` : parentId} (${relation})`; };
            await tx.businessAudit.create({ data: { action: 'STUDENT_GUARDIANS_CHANGED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
              details: JSON.stringify({ student: `${next.firstName} ${next.lastName}`, before: before.map(row => label(row.parentId, row.relation, [{ id: row.parentId, ...row.parent }])), after: rows.map(row => label(row.parentId, row.relation, names)) }) } });
          }
        }
        if (data.classroomId && classroom) {
          await tx.enrollment.upsert({ where: { studentId_academicYearId: { studentId: id, academicYearId: classroom.academicYearId } },
            update: { classroomId: classroom.id, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role },
            create: { studentId: id, classroomId: classroom.id, academicYearId: classroom.academicYearId, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role } });
          await placeInGroup(tx, id, classroom.academicYearId);
        }
        // Another class of the same year: the open monthly invoices from this month on follow its tariff. An option
        // that changes the tariff (full day, transport, karate): every monthly invoice not yet paid follows it; months
        // already paid stay as billed.
        const classChanged = Boolean(data.classroomId && classroom && enrollment && enrollment.classroomId !== classroom.id && enrollment.academicYearId === classroom.academicYearId);
        if (enrollment && classroom && classroom.academicYearId === enrollment.academicYearId && (classChanged || billingChanged)) {
          const billing = new TuitionBillingService(this.prisma);
          const lines = await billing.repriceOpenTuition(tx, id, classroom, classChanged ? new Date().toISOString().slice(0, 7) : '2000-01', classChanged);
          const changes = ['fullDay', 'karate', 'transportZone'].filter(key => data[key] !== undefined && (current[key] || false) !== (next[key] || false));
          await billing.applyReprice(tx, id, lines, author, classChanged ? `Changement de classe : ${enrollment.classroom.name} → ${classroom.name}` : `Options modifiées : ${changes.map(key => ({ fullDay: 'journée continue', karate: 'karaté', transportZone: 'transport' } as Record<string, string>)[key]).join(', ')}`);
        }
      });
    }

    return this.findOne(id, { roles: ['ADMIN', 'DIRECTEUR'] });
  }

  /**
   * Moves a pupil to another class of the same school year (e.g. from the Quran boarding to the French-Arabic boarding).
   * From `fromMonth` on (this month by default), the open monthly invoices take the new class's tariff and name; earlier
   * months, and months already paid, stay as billed. The next months are then billed by the monthly run at the new tariff.
   * With `preview`, nothing is written: the changes are only listed.
   */
  async changeClass(id: string, data: { classroomId?: string; fromMonth?: string; preview?: boolean; adjustRegistration?: boolean }, actor: ActingUser) {
    const author = actorStamp(actor);
    const fromMonth = data?.fromMonth || new Date().toISOString().slice(0, 7);
    if (typeof data?.classroomId !== 'string' || !data.classroomId || data.classroomId.length > 100) throw new BadRequestException('Choisissez la nouvelle classe.');
    if (!validMonth(fromMonth)) throw new BadRequestException('Mois de départ AAAA-MM requis.');
    const billing = new TuitionBillingService(this.prisma);
    const run = async (tx: Prisma.TransactionClient) => {
      if (!data.preview) await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
      const student = await tx.student.findUnique({ where: { id }, include: { departure: true, enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, include: { classroom: true, academicYear: true } } } });
      if (!student) throw new NotFoundException('Élève introuvable.');
      if (student.departure) throw new BadRequestException('Cet élève a quitté l’établissement.');
      const enrollment = student.enrollments[0];
      if (!enrollment) throw new BadRequestException('L’élève n’est inscrit dans aucune classe cette année : utilisez « Modifier » pour l’affecter.');
      const classroom = await tx.classroom.findUnique({ where: { id: data.classroomId } });
      if (!classroom) throw new BadRequestException('Classe sélectionnée introuvable.');
      if (classroom.academicYearId !== enrollment.academicYearId) throw new BadRequestException('La nouvelle classe doit être de la même année scolaire.');
      if (classroom.id === enrollment.classroomId) throw new BadRequestException('L’élève est déjà dans cette classe.');
      const year = enrollment.academicYear;
      if (fromMonth < year.startDate.toISOString().slice(0, 7) || fromMonth > year.endDate.toISOString().slice(0, 7)) throw new BadRequestException('Le mois de départ est hors de l’année scolaire.');
      validateProgramAge(classroom.program, student.dateOfBirth);
      validateOptionsForClass(student, classroom);
      const lines = await billing.repriceOpenTuition(tx, id, classroom, fromMonth);
      const [oldPriced, newPriced] = await Promise.all([priceClass(tx, enrollment.classroom), priceClass(tx, classroom)]);
      // Registration: the difference between the two classes' registration fees, added to (or taken from) the pupil's
      // registration invoice only when asked; the extra amount is then cashed with an ordinary receipt.
      const registrations = await tx.invoice.findMany({ where: { studentId: id, academicYearId: enrollment.academicYearId, type: InvoiceType.REGISTRATION, cancelledAt: null } });
      const registrationInvoice = registrations.length === 1 ? registrations[0] : null;
      const delta = schoolFees(student, newPriced).registrationFee - schoolFees(student, oldPriced).registrationFee;
      const registration = registrationInvoice && delta !== 0 ? {
        invoiceId: registrationInvoice.id, invoiceNumber: registrationInvoice.invoiceNumber, previousAmount: registrationInvoice.amount, paidAmount: registrationInvoice.paidAmount,
        delta, amount: registrationInvoice.amount + delta, possible: registrationInvoice.amount + delta >= registrationInvoice.paidAmount && registrationInvoice.amount + delta >= 0,
      } : null;
      if (data.adjustRegistration && !registration) throw new BadRequestException(registrations.length > 1 ? 'Plusieurs factures d’inscription existent : faites vérifier le dossier.' : 'Aucune différence d’inscription à ajuster.');
      if (data.adjustRegistration && !registration!.possible) throw new BadRequestException('L’inscription ferait passer le montant dû sous les paiements encaissés. Une régularisation comptable est nécessaire.');
      const summary = {
        registration,
        student: { id: student.id, name: `${student.firstName} ${student.lastName}`, matricule: student.matricule },
        from: { id: enrollment.classroomId, name: enrollment.classroom.name, monthlyTuition: schoolFees(student, oldPriced).monthlyTuition },
        to: { id: classroom.id, name: classroom.name, monthlyTuition: schoolFees(student, newPriced).monthlyTuition },
        fromMonth, fromMonthLabel: monthLabel(fromMonth), lines,
        updateCount: lines.filter(line => line.action === 'UPDATE').length,
        difference: lines.filter(line => line.action === 'UPDATE').reduce((sum, line) => sum + line.amount - line.previousAmount, 0),
      };
      if (data.preview) return summary;
      await tx.enrollment.update({ where: { id: enrollment.id }, data: { classroomId: classroom.id, registeredById: author.id, registeredByName: author.name, registeredByRole: author.role } });
      await placeInGroup(tx, id, classroom.academicYearId);
      const reason = `Changement de classe : ${enrollment.classroom.name} → ${classroom.name} (à partir de ${monthLabel(fromMonth)})`;
      const updated = await billing.applyReprice(tx, id, lines, author, reason);
      if (data.adjustRegistration && registration) {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE id = ${registration.invoiceId} FOR UPDATE`);
        const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: registration.invoiceId } });
        if (invoice.amount !== registration.previousAmount || invoice.paidAmount !== registration.paidAmount || invoice.cancelledAt) throw new ConflictException('L’inscription vient d’être encaissée ou modifiée. Rechargez l’aperçu.');
        const balance = registration.amount - invoice.paidAmount;
        await tx.invoice.update({ where: { id: invoice.id }, data: {
          amount: registration.amount, balance, title: invoice.title.replace(enrollment.classroom.name, classroom.name),
          ...(invoice.grossAmount != null ? { grossAmount: invoice.grossAmount + delta } : {}),
          status: balance <= 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID } });
        await tx.businessAudit.create({ data: { action: 'REGISTRATION_ADJUSTED_CLASS_CHANGE', entityId: invoice.id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
          details: JSON.stringify({ studentId: id, invoiceNumber: invoice.invoiceNumber, previousAmount: invoice.amount, amount: registration.amount, delta, paidAmount: invoice.paidAmount, balance }) } });
      }
      await tx.student.update({ where: { id }, data: { updatedById: author.id, updatedByName: author.name } });
      await tx.businessAudit.create({ data: { action: 'STUDENT_CLASS_CHANGED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify({ student: summary.student.name, matricule: student.matricule, from: summary.from, to: summary.to, fromMonth, invoicesUpdated: updated, difference: summary.difference, registrationAdjusted: Boolean(data.adjustRegistration && registration) }) } });
      return { ...summary, updateCount: updated, message: `${summary.student.name} est maintenant en ${classroom.name}. ${updated} mensualité(s) mise(s) au nouveau tarif ; les prochaines seront générées à ${summary.to.monthlyTuition.toLocaleString('fr-FR')} F.${data.adjustRegistration && registration ? ` Inscription portée à ${registration.amount.toLocaleString('fr-FR')} F (reste ${(registration.amount - registration.paidAmount).toLocaleString('fr-FR')} F à encaisser).` : ''}` };
    };
    return data.preview
      ? this.prisma.$transaction(async tx => { await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY'); return run(tx); }, { isolationLevel: 'RepeatableRead' })
      : this.prisma.$transaction(run, { timeout: 30000 });
  }

  /**
   * The day the pupil really started this school year, when it was typed into the application later (e.g. a pupil
   * present since November but recorded on 14 December). The monthly billing bills from that month on: the months it
   * opens are then offered by « Mensualités manquantes ». Each correction is kept in the audit log.
   */
  /** Moves the pupil's start date this year back to `text` (YYYY-MM-DD), inside the transaction, with an audit entry. */
  private async moveStart(tx: Prisma.TransactionClient, id: string, text: string, reason: string, author: { id: string; name: string; role: string }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(new Date(`${text}T00:00:00Z`).getTime())) throw new BadRequestException('Date d’entrée invalide (AAAA-MM-JJ).');
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Indiquez le motif de la correction (5 caractères au moins).');
    const date = new Date(`${text}T00:00:00Z`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
    const enrollment = await tx.enrollment.findFirst({ where: { studentId: id, status: 'REGISTERED', academicYear: { isCurrent: true } }, include: { academicYear: true, classroom: { select: { name: true } }, student: { select: { firstName: true, lastName: true, matricule: true, departure: true } } } });
    if (!enrollment) throw new BadRequestException('L’élève n’est inscrit dans aucune classe cette année.');
    const who = `${enrollment.student.firstName} ${enrollment.student.lastName}`;
    if (enrollment.student.departure) throw new BadRequestException(`${who} a quitté l’établissement.`);
    if (date < new Date(enrollment.academicYear.startDate.toISOString().slice(0, 10) + 'T00:00:00Z') || date > enrollment.academicYear.endDate) throw new BadRequestException(`La date doit être dans l’année scolaire ${enrollment.academicYear.name}.`);
    if (date > new Date()) throw new BadRequestException('La date d’entrée ne peut pas être dans le futur.');
    const previous = enrollment.enrollmentDate;
    await tx.enrollment.update({ where: { id: enrollment.id }, data: { enrollmentDate: date } });
    await tx.businessAudit.create({ data: { action: 'STUDENT_ENROLLMENT_DATE_CHANGED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
      details: JSON.stringify({ student: who, matricule: enrollment.student.matricule, previous: previous.toISOString().slice(0, 10), date: text }) } });
    return { previous, student: { id, name: who, matricule: enrollment.student.matricule, classroom: enrollment.classroom.name } };
  }

  /**
   * The day the pupil really started this school year, when it was typed into the application later (e.g. a pupil
   * present since November but recorded on 14 December). The monthly billing bills from that month on: the months it
   * opens are then offered by « Mensualités manquantes ». Each correction is kept in the audit log.
   */
  async setEnrollmentDate(id: string, data: { date?: string; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      const moved = await this.moveStart(tx, id, String(data?.date || ''), String(data?.reason || '').trim(), author);
      return { enrollmentDate: new Date(`${String(data.date)}T00:00:00Z`), previous: moved.previous };
    });
  }

  /** Pupils of this year whose recorded start is after the first month of the year: candidates for a late entry. */
  async lateRegistrations() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) return { academicYear: null, rows: [] };
    const firstMonth = new Date(Date.UTC(year.startDate.getUTCFullYear(), year.startDate.getUTCMonth() + 1, 1));
    const enrollments = await this.prisma.enrollment.findMany({
      where: { academicYearId: year.id, status: 'REGISTERED', enrollmentDate: { gte: firstMonth }, student: { status: 'ACTIVE', departure: { is: null } } },
      include: { classroom: { select: { name: true } }, student: { select: { id: true, matricule: true, firstName: true, lastName: true, createdAt: true,
        invoices: { where: { academicYearId: year.id, type: InvoiceType.TUITION, cancelledAt: null }, select: { billingMonth: true, status: true }, orderBy: { billingMonth: 'asc' } } } } },
      orderBy: [{ enrollmentDate: 'desc' }, { student: { lastName: 'asc' } }],
    });
    return { academicYear: { name: year.name, startDate: year.startDate }, rows: enrollments.map(e => ({
      studentId: e.studentId, matricule: e.student.matricule, name: `${e.student.firstName} ${e.student.lastName}`, classroom: e.classroom.name,
      enrollmentDate: e.enrollmentDate, createdAt: e.student.createdAt, months: e.student.invoices.map(i => ({ month: i.billingMonth, status: i.status })),
    })) };
  }

  /**
   * Pupils typed in late: each one's start date goes back to the day given, and every month the monthly billing would have
   * billed since then (up to this month) is created at once, exactly as the automatic run would have. With `preview`,
   * the same work is done and rolled back: the months and amounts are shown, nothing is kept.
   */
  async fixLateRegistrations(data: { items?: { studentId?: string; date?: string }[]; reason?: string; preview?: boolean }, actor: ActingUser) {
    if (!actor?.roles?.some(role => role === 'ADMIN' || role === 'DIRECTEUR')) throw new ForbiddenException('Réservé à l’administrateur et au directeur.');
    const author = actorStamp(actor);
    const items = Array.isArray(data?.items) ? data.items : [];
    const reason = String(data?.reason || '').trim();
    if (!items.length || items.length > 100 || items.some(i => typeof i?.studentId !== 'string' || !i.studentId) || new Set(items.map(i => i.studentId)).size !== items.length) throw new BadRequestException('Choisissez les élèves (100 au plus).');
    const thisMonth = new Date().toISOString().slice(0, 7);
    const billing = new TuitionBillingService(this.prisma);
    const work = async (tx: Prisma.TransactionClient) => {
      const rows: any[] = [];
      for (const item of [...items].sort((a, b) => a.studentId!.localeCompare(b.studentId!))) {
        const moved = await this.moveStart(tx, item.studentId!, String(item.date || ''), reason, author);
        if (new Date(`${item.date}T00:00:00Z`) >= moved.previous) throw new BadRequestException(`${moved.student.name} : la date doit être avant celle enregistrée (${moved.previous.toISOString().slice(0, 10).split('-').reverse().join('/')}).`);
        const plan = await billing.studentYearPlan(tx, item.studentId!, '2000-01');
        const lines = plan.create.filter(line => line.month <= thisMonth);
        if (!data.preview) for (const line of lines) await billing.createMonthInvoice(tx, plan, item.studentId!, line, author);
        const blocked = plan.blocked.filter(line => line.month <= thisMonth);
        rows.push({ ...moved.student, previous: moved.previous, date: item.date, months: lines.map(line => ({ month: line.month, label: line.label, amount: line.amount, discountAmount: line.discountAmount })), blocked: blocked.map(line => ({ month: line.month, label: line.label, reason: line.reason })), total: lines.reduce((sum, line) => sum + line.amount, 0) });
      }
      const summary = { rows, createdCount: rows.reduce((n, row) => n + row.months.length, 0), total: rows.reduce((n, row) => n + row.total, 0) };
      if (!data.preview) await tx.businessAudit.create({ data: { action: 'LATE_REGISTRATIONS_FIXED', entityId: 'late-registrations', actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify(rows.map(row => ({ matricule: row.matricule, date: row.date, months: row.months.map((m: any) => m.month) }))) } });
      return summary;
    };
    if (!data.preview) { const done = await this.prisma.$transaction(work, { timeout: 60000 }); return { ...done, message: `${done.rows.length} élève(s) corrigé(s), ${done.createdCount} mensualité(s) créée(s).` }; }
    let result: any;
    await this.prisma.$transaction(async tx => { result = await work(tx); throw new PreviewRollback(); }, { timeout: 60000 }).catch(error => { if (!(error instanceof PreviewRollback)) throw error; });
    return result;
  }

  async enroll(data: { studentId: string; classroomId: string; academicYearId: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${data.studentId} FOR UPDATE`);
      const [student, classroom] = await Promise.all([
        tx.student.findUnique({ where: { id: data.studentId }, select: { dateOfBirth: true, karate: true, fullDay: true, supplies: true } }),
        tx.classroom.findUnique({ where: { id: data.classroomId } }),
      ]);
      if (!student || !classroom) throw new NotFoundException('Élève ou classe introuvable.');
      if (classroom.academicYearId !== data.academicYearId) throw new BadRequestException('La classe ne correspond pas à l’année scolaire.');
      validateProgramAge(classroom.program, student.dateOfBirth);
      validateOptionsForClass(student, classroom);
      if (await tx.studentDeparture.findUnique({ where: { studentId: data.studentId } })) throw new BadRequestException('Cet élève a quitté l’établissement.');
      const enrollment = await tx.enrollment.upsert({
        where: { studentId_academicYearId: { studentId: data.studentId, academicYearId: data.academicYearId } },
        update: { classroomId: data.classroomId, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role },
        create: { ...data, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role },
      });
      await placeInGroup(tx, data.studentId, data.academicYearId);
      return enrollment;
    });
  }

  private assertDeletionAdmin(actor: ActingUser) {
    if (!actor?.roles?.some(role => role.toUpperCase() === 'ADMIN')) {
      throw new ForbiddenException('Seul un administrateur peut supprimer un dossier élève.');
    }
    return actorStamp(actor);
  }

  private async deletionSnapshot(tx: Prisma.TransactionClient, id: string) {
    const student = await tx.student.findUnique({ where: { id }, include: {
      enrollments: { orderBy: { id: 'asc' } }, grades: { orderBy: { id: 'asc' } },
      reportCards: { orderBy: { id: 'asc' } }, attendances: { orderBy: { id: 'asc' } },
      documents: { orderBy: { id: 'asc' } }, departure: true,
      invoices: { orderBy: { id: 'asc' }, include: {
        payments: { orderBy: { id: 'asc' }, include: { refunds: { orderBy: { id: 'asc' } } } },
      } },
    } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    const invoiceIds = student.invoices.map(invoice => invoice.id);
    const reminders = await tx.paymentReminder.findMany({ where: { invoiceId: { in: invoiceIds } }, orderBy: { id: 'asc' } });
    const installments = await tx.paymentInstallment.findMany({ where: { invoiceId: { in: invoiceIds } }, orderBy: { id: 'asc' } });
    return { student, reminders, installments };
  }

  private deletionToken(snapshot: unknown) {
    return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  }

  async deletionPreview(id: string, actor: ActingUser) {
    this.assertDeletionAdmin(actor);
    return this.prisma.$transaction(async tx => {
      const snapshot = await this.deletionSnapshot(tx, id);
      const student = snapshot.student;
      const payments = student.invoices.flatMap(invoice => invoice.payments);
      const refunds = payments.flatMap(payment => payment.refunds);
      return {
        id, matricule: student.matricule, name: `${student.firstName} ${student.lastName}`,
        confirmationToken: this.deletionToken(snapshot),
        counts: { invoices: student.invoices.length, payments: payments.length, refunds: refunds.length,
          enrollments: student.enrollments.length, grades: student.grades.length,
          reportCards: student.reportCards.length, attendances: student.attendances.length,
          documents: student.documents.length, departures: student.departure ? 1 : 0 },
        invoiced: student.invoices.filter(invoice => !invoice.cancelledAt).reduce((sum, invoice) => sum + invoice.amount, 0),
        received: payments.filter(payment => !payment.cancelledAt).reduce((sum, payment) => sum + payment.amount, 0),
        refunded: refunds.reduce((sum, refund) => sum + refund.amount, 0),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async remove(id: string, data: { matricule?: string; reason?: string; confirmationToken?: string }, actor: ActingUser) {
    const author = this.assertDeletionAdmin(actor);
    if (typeof data?.reason !== 'string' || data.reason.trim().length < 10 || data.reason.length > 1000) {
      throw new BadRequestException('Indiquez un motif de suppression de 10 à 1 000 caractères.');
    }
    const reason = data.reason.trim();
    let deleted: { id: string; deleted: boolean; storageKeys: string[] };
    try {
      deleted = await this.prisma.$transaction(async tx => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE "studentId" = ${id} ORDER BY id FOR UPDATE`);
        const snapshot = await this.deletionSnapshot(tx, id);
        if (data.matricule !== snapshot.student.matricule) throw new BadRequestException('Le matricule de confirmation ne correspond pas au dossier.');
        if (!data.confirmationToken || data.confirmationToken !== this.deletionToken(snapshot)) {
          throw new ConflictException('Le dossier a changé. Fermez la confirmation et vérifiez à nouveau les informations avant de supprimer.');
        }
        await tx.businessAudit.create({ data: {
          action: 'STUDENT_DELETED', entityId: id, actorId: author.id,
          actorName: author.name, actorRole: author.role, reason,
          details: JSON.stringify(snapshot),
        } });
        const invoiceIds = snapshot.student.invoices.map(invoice => invoice.id);
        await tx.refund.deleteMany({ where: { payment: { invoiceId: { in: invoiceIds } } } });
        await tx.paymentReminder.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
        await tx.paymentInstallment.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
        await tx.studentDeparture.deleteMany({ where: { studentId: id } });
        // The schema cascades the student's invoices, payments, enrolments and school records.
        // Parent records and audit history are independent and deliberately retained.
        await tx.student.delete({ where: { id } });
        return { id, deleted: true, storageKeys: snapshot.student.documents.map(document => document.storageKey) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('Une autre opération a modifié le dossier. Rechargez la confirmation.');
      }
      throw error;
    }
    await this.documents.removeStoredFiles(deleted.storageKeys);
    return { id: deleted.id, deleted: deleted.deleted };
  }
}
