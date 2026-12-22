import { shownEmail } from '../users/account-email';
import { onlySubjectIn, pupilsTaughtBy, seesFamilies, taughtBy, teacherOnly, teaches, withRole } from '../auth/role-scope';
import { ActingUser, actorStamp } from '../audit/actor';
import { applyPolicy, priceClass, programId, readPolicy } from '../fee-settings/fee-policy';
import { PROGRAMS, LEVELS, schoolFees, optionTariffs } from '../school/school-options';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';

export type SubjectInput = { name?: string; code?: string; coefficient?: number; maxScore?: number; level?: string | null; domain?: string | null; sortOrder?: number; track?: string };

@Injectable()
export class ClassesService {
  constructor(private prisma: PrismaService, private readonly users: UsersService) {}

  async findAll(requester?: any) {
    const roles: string[] = requester?.roles || [];
    const managesAll = roles.includes('ADMIN') || roles.includes('DIRECTEUR');
    if (roles.includes('CONTROLEUR_PRESENCE') && !managesAll && !roles.includes('COMPTABLE') && !roles.includes('ENSEIGNANT')) {
      return this.prisma.classroom.findMany({
        where: { academicYear: { isCurrent: true } },
        select: {
          id: true,
          name: true,
          level: true,
          academicYear: { select: { id: true, name: true } },
          _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } } },
        },
        orderBy: { level: 'asc' },
      });
    }
    // The accountant sees every class: an accountant who also teaches is not limited to their classes.
    if (teacherOnly(roles, ['ADMIN', 'DIRECTEUR', 'COMPTABLE'])) {
      if (!requester.email) return [];
      const assignedClasses = await this.prisma.classroom.findMany({
        where: { academicYear: { isCurrent: true }, ...taughtBy(requester.email) },
        include: {
          academicYear: true,
          teacher: { select: { id: true, firstName: true, lastName: true, email: true } },
          coTeachers: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } }, orderBy: { createdAt: 'asc' } },
          // In a class shared by groups, the teacher counts the pupils of their own group.
          _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' }, ...pupilsTaughtBy(requester.email) } } } },
          groups: { where: { teacher: { is: { email: { equals: requester.email, mode: 'insensitive' } } } }, select: { id: true, name: true } },
        },
        orderBy: { level: 'asc' },
      });
      // onlySubject: the English teacher of CI, CP, CE1 marks only "Anglais" there.
      return Promise.all(assignedClasses.map(async classroom => ({ ...(await this.withFees(classroom)), onlySubject: onlySubjectIn(classroom, requester.email) })));
    }
    const classrooms = await this.prisma.classroom.findMany({
      where: { academicYear: { isCurrent: true } },
      include: {
        academicYear: true,
        teacher: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        coTeachers: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } }, orderBy: { createdAt: 'asc' } },
        groups: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, teacher: { select: { firstName: true, lastName: true } }, _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } } } } },
        _count: {
          select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } },
        },
      },
      orderBy: { level: 'asc' },
    });
    return Promise.all(classrooms.map(async classroom => this.withFees(classroom)));
  }

  private async withFees(classroom:any){const priced=await priceClass(this.prisma,classroom);return {...classroom,...schoolFees({},priced),effectiveRegistrationFee:schoolFees({},priced).registrationFee,tariffsManaged:!!priced.feeTariff};}
  async currentYear() { return this.prisma.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } }); }

  /**
   * Another teacher of the class who marks one subject only there (e.g. "Anglais"), or every subject (null).
   * The subject must be a French subject of the class's level.
   */
  async setTeacherSubject(classroomId: string, userId: string, subject: unknown, actor?: any) {
    if (subject !== null && subject !== undefined && typeof subject !== 'string') throw new BadRequestException('Matière invalide.');
    const wanted = typeof subject === 'string' && subject.trim() ? subject.trim() : null;
    const row = await this.prisma.classroomTeacher.findUnique({ where: { classroomId_userId: { classroomId, userId } }, include: { classroom: { select: { name: true, level: true } }, user: { select: { firstName: true, lastName: true } } } });
    if (!row) throw new NotFoundException('Ce professeur ne fait pas partie des autres professeurs de la classe.');
    let name: string | null = null;
    if (wanted) {
      const found = await this.prisma.subject.findFirst({ where: { name: { equals: wanted, mode: 'insensitive' }, track: 'FR', OR: [{ level: row.classroom.level }, { level: null }, { level: '' }] }, select: { name: true } });
      if (!found) throw new BadRequestException(`La matière « ${wanted} » n’existe pas pour le niveau ${row.classroom.level}.`);
      name = found.name;
    }
    const author = actorStamp(actor as ActingUser);
    return this.prisma.$transaction(async tx => {
      const saved = await tx.classroomTeacher.update({ where: { id: row.id }, data: { subject: name } });
      await tx.businessAudit.create({ data: { action: 'CLASS_TEACHER_SUBJECT_SET', entityId: classroomId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ classroom: row.classroom.name, teacher: `${row.user.firstName} ${row.user.lastName}`, subject: name || 'Toutes les matières' }) } });
      return saved;
    });
  }

  async findOne(id: string, requester?: any) {
    const roles: string[] = requester?.roles || [];
    const isTeacher = roles.includes('ENSEIGNANT') && !roles.includes('ADMIN') && !roles.includes('DIRECTEUR');
    const classroom = await this.prisma.classroom.findUnique({
      where: { id },
      include: {
        academicYear: true,
        teacher: true,
        coTeachers: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } }, orderBy: { createdAt: 'asc' } },
        enrollments: {
          ...(isTeacher ? { where: pupilsTaughtBy(requester?.email) } : {}),
          include: {
            student: {
              include: {
                // Teachers see their pupils, not the families' names and phone numbers.
                parent: !isTeacher || seesFamilies(roles),
              },
            },
          },
        },
      },
    });

    if (!classroom) {
      throw new NotFoundException(`Classe avec l'ID ${id} non trouvée`);
    }
    if (isTeacher && !teaches(classroom, requester.email)) {
      throw new NotFoundException(`Classe avec l'ID ${id} non trouvée`);
    }

    return this.withFees(classroom);
  }

  async getTeachers() {
    // Sync existing Keycloak accounts so teachers can be assigned immediately.
    const keycloakUsers = await this.users.findAll();
    // Matched on the Keycloak id: accounts created without an e-mail are teachers too.
    const activeTeacherIds = keycloakUsers
      .filter((user) => user.enabled && user.roles.includes('ENSEIGNANT'))
      .map((user) => user.id);
    if (activeTeacherIds.length === 0) return [];
    const teachers = await this.prisma.user.findMany({
      where: { ...withRole('ENSEIGNANT'), keycloakId: { in: activeTeacherIds } },
      select: { id: true, username: true, firstName: true, lastName: true, email: true, phone: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return teachers.map((teacher) => ({ ...teacher, email: shownEmail(teacher.email) }));
  }

  async create(data: {
    name: string;
    level: string;
    capacity?: number;
    monthlyTuition?: number;
    registrationFee?: number;
    academicYearId?: string;
    teacherId?: string;
    program?: string;
  }) {
    if (typeof data.name !== 'string' || !data.name.trim()) throw new BadRequestException('Le nom de la classe est obligatoire.');
    if (!LEVELS.includes(data.level)) throw new BadRequestException('Niveau invalide.');
    if (data.program && !PROGRAMS.includes(data.program)) throw new BadRequestException('Formule scolaire invalide.');
    for (const field of ['capacity','monthlyTuition','registrationFee'] as const) if (data[field] !== undefined && (!Number.isFinite(data[field]) || data[field]! < (field === 'capacity' ? 1 : 0) || (field === 'capacity' && !Number.isInteger(data[field])))) throw new BadRequestException('Tarif ou effectif invalide.');
    const academicYear = data.academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: data.academicYearId } })
      : await this.getOrCreateCurrentAcademicYear();

    if (!academicYear) {
      throw new NotFoundException('Année scolaire introuvable');
    }

    const policy=await readPolicy(this.prisma,academicYear.id);
    const defaultPlan=policy?.programs.find((p:any)=>p.id===programId(data));
    return this.prisma.classroom.create({
      data: {
        name: data.name.trim(),
        level: data.level,
        program: data.program || null,
        capacity: data.capacity ?? 30,
        monthlyTuition: data.monthlyTuition ?? defaultPlan?.monthlyTuition ?? (['TPS','PS','MS','GS','CI','CP','CE1'].includes(data.level) ? 15000 : 25000),
        registrationFee: data.registrationFee ?? defaultPlan?.registrationFee ?? (['TPS','PS','MS','GS'].includes(data.level) ? 46000 : 50000),
        academicYearId: academicYear.id,
        teacherId: data.teacherId,
      },
      include: { academicYear: true, teacher: true },
    });
  }

  private async getOrCreateCurrentAcademicYear() {
    const currentYear = await this.prisma.academicYear.findFirst({
      where: { isCurrent: true },
      orderBy: { startDate: 'desc' },
    });

    if (currentYear) {
      return currentYear;
    }

    const today = new Date();
    const startYear = today.getMonth() >= 8 ? today.getFullYear() : today.getFullYear() - 1;
    const name = String(startYear) + '-' + String(startYear + 1);

    return this.prisma.academicYear.upsert({
      where: { name },
      update: { isCurrent: true },
      create: {
        name,
        startDate: new Date(Date.UTC(startYear, 8, 1)),
        endDate: new Date(Date.UTC(startYear + 1, 5, 30)),
        isCurrent: true,
      },
    });
  }

  async update(id: string, data: any, actor?: ActingUser) {
    const classroom = await this.prisma.classroom.findUnique({ where: { id }, select: { id: true, academicYearId:true, registrationFee:true, monthlyTuition:true } });
    if (!classroom) throw new NotFoundException('Classe introuvable.');
    const policy=await readPolicy(this.prisma,classroom.academicYearId);
    if(policy && (data.registrationFee!==undefined || data.monthlyTuition!==undefined)){
      const effective=schoolFees({},applyPolicy(classroom,policy));
      if(data.registrationFee!==undefined&&data.registrationFee!==effective.registrationFee || data.monthlyTuition!==undefined&&data.monthlyTuition!==effective.monthlyTuition)throw new BadRequestException('Modifiez ces prix dans Paramètres des tarifs.');
      data={...data};delete data.registrationFee;delete data.monthlyTuition;
    }
    const update: any = {};
    if (data.name !== undefined) {
      if (typeof data.name !== 'string' || !data.name.trim()) throw new BadRequestException('Le nom de la classe est obligatoire.');
      update.name = data.name.trim();
    }
    if (data.level !== undefined) {
      if (!LEVELS.includes(data.level)) throw new BadRequestException('Niveau invalide.');
      update.level = data.level;
    }
    for (const field of ['capacity', 'monthlyTuition', 'registrationFee'] as const) {
      if (data[field] !== undefined) {
        const value = Number(data[field]);
        if (!Number.isFinite(value) || value < (field === 'capacity' ? 1 : 0) || (field === 'capacity' && !Number.isInteger(value))) {
          throw new BadRequestException(`${field} est invalide.`);
        }
        update[field] = value;
      }
    }
    if (data.program !== undefined) {
      if (data.program !== null && !PROGRAMS.includes(data.program)) throw new BadRequestException('Formule scolaire invalide.');
      update.program = data.program;
    }
    if (data.teacherId !== undefined) {
      if (data.teacherId) {
        const teacher = await this.prisma.user.findFirst({ where: { id: data.teacherId, ...withRole('ENSEIGNANT') }, select: { id: true } });
        if (!teacher) throw new BadRequestException('Enseignant introuvable.');
      }
      update.teacherId = data.teacherId || null;
    }
    if (data.coTeacherIds === undefined) {
      if (!update.teacherId) return this.prisma.classroom.update({ where: { id }, data: update });
      // The new main teacher is no longer listed among the other teachers of the class.
      return this.prisma.$transaction(async tx => {
        await tx.classroomTeacher.deleteMany({ where: { classroomId: id, userId: update.teacherId } });
        return tx.classroom.update({ where: { id }, data: update });
      });
    }
    if (!Array.isArray(data.coTeacherIds) || data.coTeacherIds.length > 20 || data.coTeacherIds.some((value: unknown) => typeof value !== 'string' || !value)) {
      throw new BadRequestException('Liste des professeurs invalide.');
    }
    const mainTeacher = data.teacherId !== undefined ? update.teacherId : (await this.prisma.classroom.findUnique({ where: { id }, select: { teacherId: true } }))?.teacherId;
    const ids = [...new Set<string>(data.coTeacherIds)].filter(userId => userId !== mainTeacher);
    const found = ids.length ? await this.prisma.user.count({ where: { id: { in: ids }, ...withRole('ENSEIGNANT') } }) : 0;
    if (found !== ids.length) throw new BadRequestException('Un des professeurs est introuvable.');
    const author = actorStamp(actor as ActingUser);
    return this.prisma.$transaction(async tx => {
      const before = await tx.classroomTeacher.findMany({ where: { classroomId: id }, select: { userId: true } });
      await tx.classroomTeacher.deleteMany({ where: { classroomId: id, userId: { notIn: ids } } });
      await tx.classroomTeacher.createMany({ data: ids.map(userId => ({ classroomId: id, userId })), skipDuplicates: true });
      const saved = await tx.classroom.update({ where: { id }, data: update });
      const previous = before.map(row => row.userId);
      const added = ids.filter(userId => !previous.includes(userId)), removed = previous.filter(userId => !ids.includes(userId));
      if (added.length || removed.length) {
        await tx.businessAudit.create({ data: { action: 'CLASS_TEACHERS_CHANGED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ classroom: saved.name, added, removed }) } });
      }
      return saved;
    });
  }

  async getAcademicYears() {
    return this.prisma.academicYear.findMany({
      orderBy: { startDate: 'desc' },
    });
  }

  async getSubjects() {
    return this.prisma.subject.findMany({
      orderBy: [{ track: 'desc' }, { level: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  private subjectFields(data: SubjectInput, creating: boolean) {
    const update: any = {};
    if (creating || data.name !== undefined) {
      if (!data.name?.trim()) throw new BadRequestException('Le nom de la matière est obligatoire.');
      update.name = data.name.trim();
    }
    if (creating || data.code !== undefined) {
      if (!data.code?.trim()) throw new BadRequestException('Le code de la matière est obligatoire.');
      update.code = data.code.trim().toUpperCase();
    }
    if (creating || data.coefficient !== undefined) {
      const coefficient = Number(data.coefficient ?? 1);
      if (!Number.isFinite(coefficient) || coefficient <= 0) throw new BadRequestException('Coefficient invalide.');
      update.coefficient = coefficient;
    }
    if (creating || data.maxScore !== undefined) {
      const maxScore = Number(data.maxScore ?? 20);
      if (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 1000) throw new BadRequestException('Barème invalide : indiquez sur combien la matière est notée (par exemple 20 ou 40).');
      update.maxScore = maxScore;
    }
    if (data.level !== undefined) update.level = String(data.level || '').trim() || null;
    if (data.domain !== undefined) update.domain = String(data.domain || '').trim() || null;
    if (data.sortOrder !== undefined) {
      const sortOrder = Math.trunc(Number(data.sortOrder) || 0);
      update.sortOrder = sortOrder;
    }
    if (creating || data.track !== undefined) {
      const track = String(data.track || 'FR').trim().toUpperCase();
      if (!['FR', 'AR'].includes(track)) throw new BadRequestException('Langue de la matière inconnue : français (FR) ou arabe (AR).');
      update.track = track;
    }
    return update;
  }

  async createSubject(data: SubjectInput) {
    const fields = this.subjectFields(data, true);
    if (await this.prisma.subject.findUnique({ where: { code: fields.code }, select: { id: true } })) throw new BadRequestException(`Le code ${fields.code} est déjà utilisé par une autre matière.`);
    return this.prisma.subject.create({ data: fields });
  }

  async updateSubject(id: string, data: SubjectInput) {
    const subject = await this.prisma.subject.findUnique({ where: { id }, select: { id: true } });
    if (!subject) throw new NotFoundException('Matière introuvable.');
    const update = this.subjectFields(data, false);
    if (update.code && await this.prisma.subject.findFirst({ where: { code: update.code, NOT: { id } }, select: { id: true } })) throw new BadRequestException(`Le code ${update.code} est déjà utilisé par une autre matière.`);
    return this.prisma.subject.update({ where: { id }, data: update });
  }

  /**
   * Removes a subject added by mistake. Refused while marks exist in it: deleting would erase them with it
   * (the marks are removed first, from the grades page, or the subject is kept).
   */
  async deleteSubject(id: string, actor: ActingUser) {
    const author = actorStamp(actor);
    return this.prisma.$transaction(async (tx) => {
      const subject = await tx.subject.findUnique({ where: { id }, include: { _count: { select: { grades: true } } } });
      if (!subject) throw new NotFoundException('Matière introuvable.');
      if (subject._count.grades > 0) throw new BadRequestException(`${subject.name} a déjà ${subject._count.grades} note(s) saisie(s) : retirez d’abord ces notes, ou gardez la matière.`);
      await tx.subject.delete({ where: { id } });
      await tx.businessAudit.create({ data: { action: 'SUBJECT_DELETED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ name: subject.name, code: subject.code, level: subject.level, track: subject.track, maxScore: subject.maxScore, coefficient: subject.coefficient }) } });
      return { deleted: true, name: subject.name, code: subject.code };
    });
  }
}
