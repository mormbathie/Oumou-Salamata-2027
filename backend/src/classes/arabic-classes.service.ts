import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { arabicPupilsTaughtBy, arabicTaughtBy, teacherOnly, withRole } from '../auth/role-scope';
import { placeInArabicGroup } from './arabic-class-groups.service';

export type ArabicClassInput = { name?: string; level?: string; teacherId?: string | null };

const teacherSelect = { id: true, firstName: true, lastName: true, phone: true } as const;

/** Arabic classes of the current year: own level and teacher, pupils chosen one by one, never billed. */
@Injectable()
export class ArabicClassesService {
  constructor(private readonly prisma: PrismaService) {}

  private async currentYear() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours.');
    return year;
  }

  /** A teacher (not admin or director) only reaches the Arabic classes they teach. */
  static restricted(requester: any) {
    return teacherOnly(requester?.roles, ['ADMIN', 'DIRECTEUR']);
  }

  static teacherMatch(requester: any) {
    return { email: { equals: String(requester?.email || ''), mode: 'insensitive' as const } };
  }

  /** The class's teacher, or the teacher of one of its groups (girls / boys…). */
  async assertCanTeach(arabicClassId: string, requester: any) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id: arabicClassId }, include: { teacher: { select: { email: true } }, groups: { select: { teacher: { select: { email: true } } } } } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    const wanted = String(requester?.email || '').toLowerCase();
    const mine = (email?: string | null) => Boolean(wanted) && String(email || '').toLowerCase() === wanted;
    if (ArabicClassesService.restricted(requester) && !mine(room.teacher?.email) && !room.groups.some(group => mine(group.teacher?.email))) {
      throw new ForbiddenException('Cette classe d’arabe ne vous est pas affectée.');
    }
    return room;
  }

  async list(requester: any) {
    const year = await this.currentYear();
    const where: any = { academicYearId: year.id };
    if (ArabicClassesService.restricted(requester)) {
      if (!requester?.email) return [];
      Object.assign(where, arabicTaughtBy(requester.email));
      // A teacher leading a group counts and sees the pupils of their own group.
      return this.prisma.arabicClass.findMany({
        where,
        include: {
          teacher: { select: teacherSelect },
          _count: { select: { students: { where: { status: 'ACTIVE', ...arabicPupilsTaughtBy(requester.email) } } } },
          groups: { where: { teacher: { is: ArabicClassesService.teacherMatch(requester) } }, select: { id: true, name: true } },
        },
        orderBy: [{ level: 'asc' }, { name: 'asc' }],
      });
    }
    return this.prisma.arabicClass.findMany({
      where,
      include: {
        teacher: { select: teacherSelect }, _count: { select: { students: { where: { status: 'ACTIVE' } } } },
        groups: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, teacher: { select: { firstName: true, lastName: true } }, _count: { select: { students: { where: { status: 'ACTIVE' } } } } } },
      },
      orderBy: [{ level: 'asc' }, { name: 'asc' }],
    });
  }

  private async fields(data: ArabicClassInput, creating: boolean) {
    const update: any = {};
    if (creating || data.name !== undefined) {
      if (!data.name?.trim()) throw new BadRequestException('Le nom de la classe d’arabe est obligatoire (ex : CI arabe).');
      update.name = data.name.trim();
    }
    if (creating || data.level !== undefined) {
      if (!data.level?.trim()) throw new BadRequestException('Le niveau de la classe d’arabe est obligatoire (ex : CI).');
      update.level = data.level.trim().toUpperCase();
    }
    if (data.teacherId !== undefined) {
      if (data.teacherId) {
        const teacher = await this.prisma.user.findFirst({ where: { AND: [{ OR: [{ id: data.teacherId }, { keycloakId: data.teacherId }] }, withRole('ENSEIGNANT')] }, select: { id: true } });
        if (!teacher) throw new BadRequestException('Enseignant introuvable : il faut un compte avec le rôle Enseignant.');
        update.teacherId = teacher.id;
      } else update.teacherId = null;
    }
    return update;
  }

  async create(data: ArabicClassInput) {
    const year = await this.currentYear();
    const fields = await this.fields(data, true);
    if (await this.prisma.arabicClass.findFirst({ where: { academicYearId: year.id, name: fields.name } })) throw new BadRequestException(`La classe d’arabe « ${fields.name} » existe déjà.`);
    return this.prisma.arabicClass.create({ data: { ...fields, academicYearId: year.id }, include: { teacher: { select: teacherSelect } } });
  }

  async update(id: string, data: ArabicClassInput) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    const fields = await this.fields(data, false);
    if (fields.name && await this.prisma.arabicClass.findFirst({ where: { academicYearId: room.academicYearId, name: fields.name, NOT: { id } } })) throw new BadRequestException(`La classe d’arabe « ${fields.name} » existe déjà.`);
    return this.prisma.arabicClass.update({ where: { id }, data: fields, include: { teacher: { select: teacherSelect } } });
  }

  /** The class with its pupils and, for each, the French class they are enrolled in this year. */
  async get(id: string, requester: any) {
    const room = await this.assertCanTeach(id, requester);
    const students = await this.prisma.student.findMany({
      where: { arabicClassId: id, status: 'ACTIVE', ...(ArabicClassesService.restricted(requester) ? arabicPupilsTaughtBy(requester.email) : {}) },
      select: {
        id: true, matricule: true, firstName: true, lastName: true, gender: true, arabicGroupId: true,
        enrollments: { where: { status: 'REGISTERED', academicYearId: room.academicYearId }, select: { classroomId: true, classroom: { select: { name: true, level: true } } } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const teacher = room.teacherId ? await this.prisma.user.findUnique({ where: { id: room.teacherId }, select: teacherSelect }) : null;
    return {
      id: room.id, name: room.name, level: room.level, academicYearId: room.academicYearId, teacherId: room.teacherId, teacher,
      students: students.map(({ enrollments, ...student }) => ({ ...student, classroomId: enrollments[0]?.classroomId || null, frenchClass: enrollments[0]?.classroom?.name || null })),
    };
  }

  /** Every pupil enrolled this year, with their French class and their Arabic class, to fill the Arabic classes. */
  async pupils() {
    const year = await this.currentYear();
    const enrollments = await this.prisma.enrollment.findMany({
      where: { academicYearId: year.id, status: 'REGISTERED', student: { status: 'ACTIVE' } },
      select: {
        classroom: { select: { id: true, name: true, level: true } },
        student: { select: { id: true, matricule: true, firstName: true, lastName: true, arabicClassId: true, arabicClass: { select: { name: true, academicYearId: true } } } },
      },
    });
    return enrollments
      .map(({ classroom, student }) => ({
        id: student.id, matricule: student.matricule, firstName: student.firstName, lastName: student.lastName,
        frenchClassId: classroom.id, frenchClass: classroom.name, frenchLevel: classroom.level,
        arabicClassId: student.arabicClass?.academicYearId === year.id ? student.arabicClassId : null,
        arabicClass: student.arabicClass?.academicYearId === year.id ? student.arabicClass.name : null,
      }))
      .sort((a, b) => a.frenchClass.localeCompare(b.frenchClass, 'fr') || a.lastName.localeCompare(b.lastName, 'fr') || a.firstName.localeCompare(b.firstName, 'fr'));
  }

  /**
   * Sets the pupils of an Arabic class: the pupils listed join it (leaving their former Arabic class), the others
   * leave it. Only pupils enrolled this year can be placed. Marks already given stay with the class they were given in.
   */
  async setStudents(id: string, studentIds: string[]) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    const ids = [...new Set((studentIds || []).filter(Boolean))];
    const enrolled = await this.prisma.enrollment.count({ where: { studentId: { in: ids }, academicYearId: room.academicYearId, status: 'REGISTERED' } });
    if (enrolled !== ids.length) throw new BadRequestException('Un des élèves choisis n’est pas inscrit cette année.');
    // Pupils leaving lose their group; pupils joining go to the group of their sex, if the class has one.
    const { left, joined } = await this.prisma.$transaction(async tx => {
      const left = await tx.student.updateMany({ where: { arabicClassId: id, id: { notIn: ids } }, data: { arabicClassId: null, arabicGroupId: null } });
      const joined = await tx.student.updateMany({ where: { id: { in: ids } }, data: { arabicClassId: id } });
      for (const studentId of ids) await placeInArabicGroup(tx, studentId);
      return { left, joined };
    });
    return { count: ids.length, left: left.count, joined: joined.count };
  }
}
