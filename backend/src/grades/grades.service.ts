import { arabicPupilsTaughtBy, onlySubjectIn, pupilsTaughtBy, sameSubject, seesFamilies, taughtBy, teacherEmails } from '../auth/role-scope';
import { ArabicClassesService } from '../classes/arabic-classes.service';
import { ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { ActingUser, actorStamp } from '../audit/actor';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Term } from '@prisma/client';

/** Kinds of assessment a teacher can enter; each is numbered (Devoir 1, Devoir 2…). Only compositions make the report card. */
export const ASSESSMENT_KINDS = ['COMPOSITION', 'DEVOIR', 'EXERCICE', 'INTERRO'] as const;
/** The report card average is out of 10: points obtained / total of the barèmes × 10. */
export const AVERAGE_OUT_OF = 10;

export function assessmentType(value: unknown) {
  const text = String(value ?? '').trim().toUpperCase();
  const match = /^(COMPOSITION|DEVOIR|EXERCICE|INTERRO)(?:_(\d{1,2}))?$/.exec(text);
  if (!match) throw new BadRequestException('Type d’évaluation inconnu : choisissez composition, devoir, exercice ou interrogation.');
  return `${match[1]}_${Number(match[2] || 1)}`;
}

export function countsOnReportCard(examType: string) {
  return /^COMPOSITION/.test(String(examType || '').toUpperCase());
}

/** Points of one subject from its compositions: their mean, on the subject's barème. */
export function subjectPoints(grades: { score: number; maxScore: number }[], barème: number) {
  if (!grades.length) return null;
  const ratio = grades.reduce((sum, grade) => sum + grade.score / grade.maxScore, 0) / grades.length;
  return Math.round(ratio * barème * 100) / 100;
}

export function appreciationOn10(average: number): string {
  if (average >= 8) return 'Très bien - Félicitations';
  if (average >= 7) return 'Bien - Tableau d\'honneur';
  if (average >= 6) return 'Assez bien - Encouragements';
  if (average >= 5) return 'Passable';
  return 'Insuffisant - Doit redoubler d\'efforts';
}

type Group = { track: 'FR'; classroomId: string } | { track: 'AR'; arabicClassId: string; academicYearId: string };

@Injectable()
export class GradesService {
  constructor(private prisma: PrismaService) {}

  /** Classes a teacher marks, each with the only subject they mark there (null: every subject). Null for the direction. */
  private async teacherClasses(requester: any): Promise<{ id: string; subject: string | null }[] | null> {
    const roles: string[] = requester?.roles || [];
    if (!roles.includes('ENSEIGNANT') || roles.includes('ADMIN') || roles.includes('DIRECTEUR')) return null;
    if (!requester?.email) return [];
    const classes = await this.prisma.classroom.findMany({
      where: taughtBy(requester.email),
      select: { id: true, teacher: teacherEmails.teacher, coTeachers: { select: { subject: true, user: { select: { email: true } } } } },
    });
    return classes.map((item) => ({ id: item.id, subject: onlySubjectIn(item, requester.email) }));
  }

  private async assignedClassIds(requester: any): Promise<string[] | null> {
    const classes = await this.teacherClasses(requester);
    return classes && classes.map((item) => item.id);
  }

  /** The only subject this teacher marks in the class (the English teacher: "Anglais"), or null. */
  private async onlySubject(classroomId: string, requester: any) {
    return (await this.teacherClasses(requester))?.find((item) => item.id === classroomId)?.subject ?? null;
  }

  private async assertMarksSubject(classroomId: string, subjectName: string, requester: any) {
    const only = await this.onlySubject(classroomId, requester);
    if (only && !sameSubject(subjectName, only)) throw new ForbiddenException(`Dans cette classe, vous notez seulement : ${only}.`);
  }

  /** The report card is made by the class teacher: a teacher of one subject only (English…) neither makes nor reads it. */
  private async assertMakesReportCards(group: Group, requester: any) {
    if (group.track === 'FR' && await this.onlySubject(group.classroomId, requester)) {
      throw new ForbiddenException('Les bulletins sont faits par le professeur titulaire de la classe : vous saisissez seulement les notes de votre matière.');
    }
  }

  /** Enrollments a teacher may mark: in a class shared by groups (girls / boys…), only their own group. */
  private static pupilFilter(requester: any): Prisma.EnrollmentWhereInput {
    const roles: string[] = requester?.roles || [];
    if (!roles.includes('ENSEIGNANT') || roles.includes('ADMIN') || roles.includes('DIRECTEUR')) return {};
    return pupilsTaughtBy(requester?.email);
  }

  /** Pupils a teacher may mark in an Arabic class: in a class shared by groups (girls / boys…), only their own group. */
  private static arabicPupilFilter(requester: any): Prisma.StudentWhereInput {
    return ArabicClassesService.restricted(requester) ? arabicPupilsTaughtBy(requester?.email) : {};
  }

  private async assertSeesPupil(studentId: string, group: Group, requester: any) {
    if (group.track === 'AR') {
      const filter = GradesService.arabicPupilFilter(requester);
      if (!Object.keys(filter).length) return;
      if (!(await this.prisma.student.findFirst({ where: { AND: [{ id: studentId, arabicClassId: group.arabicClassId }, filter] }, select: { id: true } }))) throw new ForbiddenException('Cet élève n’est pas dans votre groupe.');
      return;
    }
    const filter = GradesService.pupilFilter(requester);
    if (!Object.keys(filter).length) return;
    const found = await this.prisma.enrollment.findFirst({ where: { studentId, classroomId: group.classroomId, ...filter }, select: { id: true } });
    if (!found) throw new ForbiddenException('Cet élève n’est pas dans votre groupe.');
  }

  private async assertCanTeachClass(classroomId: string, requester: any) {
    const ids = await this.assignedClassIds(requester);
    if (ids && !ids.includes(classroomId)) throw new ForbiddenException('Cette classe ne vous est pas affectée.');
  }

  /** French class or Arabic class a set of marks / report cards belongs to. */
  private async group(input: { classroomId?: string; arabicClassId?: string }, requester: any): Promise<Group> {
    if (input.arabicClassId) {
      // The class's teacher, or the teacher of one of its groups.
      const room = await new ArabicClassesService(this.prisma).assertCanTeach(input.arabicClassId, requester);
      return { track: 'AR', arabicClassId: room.id, academicYearId: room.academicYearId };
    }
    if (!input.classroomId) throw new BadRequestException('Choisissez une classe.');
    await this.assertCanTeachClass(input.classroomId, requester);
    return { track: 'FR', classroomId: input.classroomId };
  }

  private async yearId(given?: string, group?: Group) {
    if (given) return given;
    if (group?.track === 'AR') return group.academicYearId;
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Année académique introuvable');
    return year.id;
  }

  /** Where clause of the marks / report cards of a group (French marks of the class, or marks of the Arabic class). */
  private static groupWhere(group: Group) {
    return group.track === 'AR' ? { track: 'AR', arabicClassId: group.arabicClassId } : { track: 'FR', classroomId: group.classroomId };
  }

  private static lockKey(group: Group, academicYearId: string, term: Term) {
    return `${group.track}:${group.track === 'AR' ? group.arabicClassId : group.classroomId}:${academicYearId}:${term}`;
  }

  private static readonly TERM_NAMES: Record<string, string> = { TRIMESTRE_1: '1er trimestre', TRIMESTRE_2: '2e trimestre', TRIMESTRE_3: '3e trimestre' };

  /** Refuses any change to the marks of a class and term the direction has locked. */
  private async assertUnlocked(db: Prisma.TransactionClient | PrismaService, group: Group, academicYearId: string, term: Term) {
    const lock = await db.gradeLock.findUnique({ where: { key: GradesService.lockKey(group, academicYearId, term) } });
    if (lock) throw new ForbiddenException(`Les notes du ${GradesService.TERM_NAMES[term] || term} de cette classe sont verrouillées (par ${lock.lockedByName}). Demandez à la direction de les déverrouiller.`);
  }

  /** Whether the marks of a class and term are locked, and by whom. */
  async lockState(input: { classroomId?: string; arabicClassId?: string; term: Term; academicYearId?: string }, requester?: any) {
    if (!(GradesService.TERM_NAMES[input.term])) throw new BadRequestException('Trimestre invalide.');
    const group = await this.group(input, requester);
    const academicYearId = await this.yearId(input.academicYearId, group);
    const lock = await this.prisma.gradeLock.findUnique({ where: { key: GradesService.lockKey(group, academicYearId, input.term) } });
    return lock ? { locked: true, lockedByName: lock.lockedByName, lockedAt: lock.lockedAt } : { locked: false };
  }

  /** Locks (or unlocks) the marks of a class for a term: direction only, recorded in the audit log. */
  async setLock(input: { classroomId?: string; arabicClassId?: string; term: Term; academicYearId?: string; locked: boolean }, actor: ActingUser & any) {
    if (!(GradesService.TERM_NAMES[input.term])) throw new BadRequestException('Trimestre invalide.');
    if (typeof input.locked !== 'boolean') throw new BadRequestException('Indiquez s’il faut verrouiller ou déverrouiller.');
    const author = actorStamp(actor);
    const group = await this.group(input, actor);
    const academicYearId = await this.yearId(input.academicYearId, group);
    const key = GradesService.lockKey(group, academicYearId, input.term);
    await this.prisma.$transaction(async (tx) => {
      if (input.locked) {
        await tx.gradeLock.upsert({ where: { key }, update: {}, create: { key, track: group.track, classroomId: group.track === 'FR' ? group.classroomId : null,
          arabicClassId: group.track === 'AR' ? group.arabicClassId : null, academicYearId, term: input.term, lockedById: author.id, lockedByName: author.name } });
      } else await tx.gradeLock.deleteMany({ where: { key } });
      await tx.businessAudit.create({ data: { action: input.locked ? 'GRADES_LOCKED' : 'GRADES_UNLOCKED', entityId: key, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ track: group.track, classroomId: group.track === 'FR' ? group.classroomId : null, arabicClassId: group.track === 'AR' ? group.arabicClassId : null, academicYearId, term: input.term }) } });
    });
    return this.lockState(input, actor);
  }

  async getGrades(params: {
    classroomId?: string;
    arabicClassId?: string;
    subjectId?: string;
    term?: Term;
    studentId?: string;
    academicYearId?: string;
    examType?: string;
  }, requester?: any) {
    const { classroomId, subjectId, term, studentId, academicYearId } = params;
    const where: any = {};

    if (params.arabicClassId) {
      Object.assign(where, GradesService.groupWhere(await this.group({ arabicClassId: params.arabicClassId }, requester)));
      const filter = GradesService.arabicPupilFilter(requester);
      if (Object.keys(filter).length) where.student = filter;
    }
    else {
      const assigned = await this.teacherClasses(requester);
      if (assigned) {
        if (classroomId && !assigned.some((item) => item.id === classroomId)) throw new ForbiddenException('Cette classe ne vous est pas affectée.');
        // In a class where they teach one subject only (English…), a teacher sees the marks of that subject only.
        const classes = assigned.filter((item) => !classroomId || item.id === classroomId);
        where.OR = classes.length
          ? classes.map((item) => item.subject ? { classroomId: item.id, subject: { name: { equals: item.subject, mode: 'insensitive' } } } : { classroomId: item.id })
          : [{ classroomId: { in: [] } }];
        where.track = 'FR';
        where.student = { enrollments: { some: GradesService.pupilFilter(requester) } };
      } else if (classroomId) Object.assign(where, { classroomId, track: 'FR' });
    }
    if (subjectId) where.subjectId = subjectId;
    if (term) where.term = term;
    if (studentId) where.studentId = studentId;
    if (academicYearId) where.academicYearId = academicYearId;
    if (params.examType) where.examType = assessmentType(params.examType);

    return this.prisma.grade.findMany({
      where,
      include: {
        student: { select: { id: true, firstName: true, lastName: true, matricule: true } },
        subject: true,
        classroom: true,
      },
      orderBy: [{ date: 'desc' }, { student: { lastName: 'asc' } }],
    });
  }

  async recordGrade(data: {
    studentId: string;
    subjectId: string;
    classroomId: string;
    academicYearId?: string;
    term: Term;
    score: number;
    maxScore?: number;
    coefficient?: number;
    examType?: string;
    remarks?: string;
    date?: string | Date;
  }, requester?: any) {
    await this.assertCanTeachClass(data.classroomId, requester);
    const enrolled = await this.prisma.enrollment.findFirst({
      where: { studentId: data.studentId, classroomId: data.classroomId, status: 'REGISTERED' },
      select: { id: true },
    });
    if (!enrolled) throw new BadRequestException('Cet élève n’est pas inscrit dans cette classe.');
    const academicYearId = await this.yearId(data.academicYearId);
    await this.assertUnlocked(this.prisma, { track: 'FR', classroomId: data.classroomId }, academicYearId, data.term);
    const subject = await this.prisma.subject.findUnique({ where: { id: data.subjectId } });
    if (!subject) throw new BadRequestException('Matière introuvable.');
    if (subject.track === 'AR') throw new BadRequestException('Les matières d’arabe se notent dans la classe d’arabe de l’élève.');
    await this.assertMarksSubject(data.classroomId, subject.name, requester);
    const maxScore = Number(data.maxScore || subject.maxScore || 20);
    if (!Number.isFinite(Number(data.score)) || data.score < 0 || data.score > maxScore) throw new BadRequestException(`La note doit être entre 0 et ${maxScore}.`);

    return this.prisma.grade.create({
      data: {
        studentId: data.studentId,
        subjectId: data.subjectId,
        classroomId: data.classroomId,
        academicYearId,
        term: data.term,
        score: data.score,
        maxScore,
        coefficient: data.coefficient || subject.coefficient || 1.0,
        examType: assessmentType(data.examType || 'DEVOIR'),
        remarks: data.remarks,
        date: data.date ? new Date(data.date) : new Date(),
      },
      include: { student: true, subject: true },
    });
  }

  /**
   * Saves the marks of one assessment (class, subject, term, e.g. Devoir 2) for the pupils sent. Saving the
   * same assessment again replaces each pupil's mark instead of adding a second one; an empty mark removes it.
   * In an Arabic class, the subject must be an Arabic one and the pupils those of the Arabic class; each mark
   * keeps the pupil's French class too.
   */
  async recordBatchGrades(data: {
    classroomId?: string;
    arabicClassId?: string;
    subjectId: string;
    term: Term;
    examType: string;
    date?: string;
    academicYearId?: string;
    grades: { studentId: string; score: number | string | null; remarks?: string }[];
  }, requester?: any) {
    const group = await this.group(data, requester);
    const examType = assessmentType(data.examType);
    const academicYearId = await this.yearId(data.academicYearId, group);
    const submittedStudentIds = [...new Set((data.grades || []).map((grade) => grade.studentId))];
    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        studentId: { in: submittedStudentIds }, status: 'REGISTERED', academicYearId,
        ...(group.track === 'AR' ? { student: { AND: [{ arabicClassId: group.arabicClassId }, GradesService.arabicPupilFilter(requester)] } } : { classroomId: group.classroomId, ...GradesService.pupilFilter(requester) }),
      },
      select: { studentId: true, classroomId: true },
    });
    if (enrollments.length !== submittedStudentIds.length) {
      throw new BadRequestException(group.track === 'AR' ? 'La saisie contient un élève qui n’est pas dans cette classe d’arabe.' : 'La saisie contient un élève qui n’est pas inscrit dans cette classe.');
    }
    const frenchClassOf = new Map(enrollments.map((row) => [row.studentId, row.classroomId]));

    const subject = await this.prisma.subject.findUnique({ where: { id: data.subjectId } });
    if (!subject) throw new BadRequestException('Matière introuvable.');
    if ((subject.track || 'FR') !== group.track) {
      throw new BadRequestException(group.track === 'AR' ? `${subject.name} est une matière de français : choisissez une matière d’arabe.` : `${subject.name} est une matière d’arabe : elle se note dans la classe d’arabe.`);
    }
    if (group.track === 'FR') await this.assertMarksSubject(group.classroomId, subject.name, requester);
    const maxScore = subject.maxScore || 20;
    const gradeDate = data.date ? new Date(data.date) : new Date();
    const marks = (data.grades || []).map((grade) => {
      const empty = grade.score === null || grade.score === undefined || String(grade.score).trim() === '';
      const score = empty ? null : Number(String(grade.score).replace(',', '.'));
      if (score !== null && (!Number.isFinite(score) || score < 0 || score > maxScore)) throw new BadRequestException(`Note ${grade.score} hors du barème : ${subject.name} est noté sur ${maxScore}.`);
      return { ...grade, score };
    });

    let saved = 0, removed = 0;
    await this.prisma.$transaction(async (tx) => {
      await this.assertUnlocked(tx, group, academicYearId, data.term);
      for (const mark of marks) {
        const same = { studentId: mark.studentId, subjectId: subject.id, academicYearId, term: data.term, examType, ...GradesService.groupWhere(group) };
        const deleted = (await tx.grade.deleteMany({ where: same })).count;
        if (mark.score === null) { removed += deleted; continue; }
        await tx.grade.create({ data: { ...same, classroomId: frenchClassOf.get(mark.studentId)!, score: mark.score, maxScore, coefficient: subject.coefficient || 1, remarks: mark.remarks || null, date: gradeDate } });
        saved += 1;
      }
    });

    return {
      message: `${saved} note(s) enregistrée(s)${removed > 0 ? `, ${removed} retirée(s)` : ''}.`,
      count: saved,
      removed,
    };
  }

  /** The pupil's report card of the group (French class or Arabic class) for a term, ranks of the group updated. */
  async generateReportCard(studentId: string, classroomId: string | undefined, term: Term, academicYearId?: string, requester?: any, arabicClassId?: string) {
    const group = await this.group({ classroomId, arabicClassId }, requester);
    const yrId = await this.yearId(academicYearId, group);
    await this.assertMakesReportCards(group, requester);
    await this.assertSeesPupil(studentId, group, requester);
    await this.saveReportCard(studentId, group, term, yrId);
    await this.updateClassRankings(group, term, yrId);
    return this.getReportCardDetails(studentId, classroomId, term, yrId, requester, arabicClassId);
  }

  private async saveReportCard(studentId: string, group: Group, term: Term, yrId: string) {
    const frenchClassId = group.track === 'FR' ? group.classroomId : (await this.prisma.enrollment.findFirst({ where: { studentId, academicYearId: yrId, status: 'REGISTERED' }, select: { classroomId: true } }))?.classroomId;
    if (!frenchClassId) throw new BadRequestException('Cet élève n’est pas inscrit cette année.');
    if (group.track === 'AR' && !(await this.prisma.student.findFirst({ where: { id: studentId, arabicClassId: group.arabicClassId }, select: { id: true } }))) {
      throw new BadRequestException('Cet élève n’est pas dans cette classe d’arabe.');
    }
    const result = await this.reportCardLines(studentId, group, term, yrId);
    if (!result.lines.length) {
      throw new BadRequestException('Aucune note de composition pour cet élève sur ce trimestre : le bulletin se fait sur les compositions.');
    }
    const values = {
      overallAverage: result.average,
      totalScore: result.totalPoints,
      totalCoeff: result.totalCoeff,
      totalMaxScore: result.totalMax,
      appreciation: appreciationOn10(result.average),
      arabicClassId: group.track === 'AR' ? group.arabicClassId : null,
    };
    return this.prisma.reportCard.upsert({
      where: { studentId_classroomId_academicYearId_term_track: { studentId, classroomId: frenchClassId, academicYearId: yrId, term, track: group.track } },
      update: { ...values, generatedAt: new Date() },
      create: { ...values, studentId, classroomId: frenchClassId, academicYearId: yrId, term, track: group.track },
    });
  }

  async generateClassReportCards(classroomId: string | undefined, term: Term, academicYearId?: string, requester?: any, arabicClassId?: string) {
    const group = await this.group({ classroomId, arabicClassId }, requester);
    const yrId = await this.yearId(academicYearId, group);
    await this.assertMakesReportCards(group, requester);
    const pupils = group.track === 'AR'
      ? await this.prisma.student.findMany({ where: { AND: [{ arabicClassId: group.arabicClassId, status: 'ACTIVE', enrollments: { some: { academicYearId: yrId, status: 'REGISTERED' } } }, GradesService.arabicPupilFilter(requester)] }, select: { id: true } })
      : (await this.prisma.enrollment.findMany({ where: { classroomId: group.classroomId, academicYearId: yrId, status: 'REGISTERED', ...GradesService.pupilFilter(requester) }, select: { studentId: true } })).map((row) => ({ id: row.studentId }));

    let successCount = 0;
    for (const pupil of pupils) {
      try {
        await this.saveReportCard(pupil.id, group, term, yrId);
        successCount++;
      } catch (e) {
        // Skip students without compositions
      }
    }
    await this.updateClassRankings(group, term, yrId);

    return {
      message: `${successCount} bulletins générés avec succès`,
      count: successCount,
    };
  }

  /** Ranks, class average, lowest and highest: within the class, or within each group of a class shared by groups. */
  private async updateClassRankings(group: Group, term: Term, academicYearId: string) {
    const reportCards = await this.prisma.reportCard.findMany({
      where: { ...GradesService.groupWhere(group), term, academicYearId },
      orderBy: { overallAverage: 'desc' },
    });

    if (reportCards.length === 0) return;

    const groupOf = new Map<string, string>();
    if (group.track === 'FR') {
      const enrollments = await this.prisma.enrollment.findMany({ where: { classroomId: group.classroomId, academicYearId, classGroupId: { not: null } }, select: { studentId: true, classGroupId: true } });
      for (const row of enrollments) groupOf.set(row.studentId, row.classGroupId!);
    } else {
      const pupils = await this.prisma.student.findMany({ where: { id: { in: reportCards.map((card) => card.studentId) }, arabicClassId: group.arabicClassId, arabicGroupId: { not: null } }, select: { id: true, arabicGroupId: true } });
      for (const row of pupils) groupOf.set(row.id, row.arabicGroupId!);
    }
    const parts = new Map<string, typeof reportCards>();
    for (const card of reportCards) {
      const key = groupOf.get(card.studentId) || '';
      parts.set(key, [...(parts.get(key) || []), card]);
    }

    for (const cards of parts.values()) {
      const averages = cards.map((rc) => rc.overallAverage);
      const classAvg = Math.round((averages.reduce((a, b) => a + b, 0) / averages.length) * 100) / 100;
      const minAvg = Math.min(...averages);
      const maxAvg = Math.max(...averages);
      for (let i = 0; i < cards.length; i++) {
        // Equal averages share the rank of the first of them.
        const rank = averages.indexOf(cards[i].overallAverage) + 1;
        await this.prisma.reportCard.update({
          where: { id: cards[i].id },
          data: { rank, classAverage: classAvg, minAverage: minAvg, maxAverage: maxAvg },
        });
      }
    }
  }

  async getReportCardDetails(studentId: string, classroomId: string | undefined, term: Term, academicYearId?: string, requester?: any, arabicClassId?: string) {
    const group = await this.group({ classroomId, arabicClassId }, requester);
    const yrId = await this.yearId(academicYearId, group);
    await this.assertMakesReportCards(group, requester);
    await this.assertSeesPupil(studentId, group, requester);

    const reportCard = await this.prisma.reportCard.findFirst({
      where: { studentId, term, academicYearId: yrId, ...GradesService.groupWhere(group) },
      include: {
        student: {
          include: { parent: !(await this.assignedClassIds(requester)) || seesFamilies(requester?.roles) }, // teachers do not see the family
        },
        classroom: {
          include: { teacher: true },
        },
        arabicClass: { include: { teacher: true } },
        academicYear: true,
      },
    });

    if (!reportCard) {
      throw new NotFoundException('Bulletin non encore généré pour cet élève');
    }

    const result = await this.reportCardLines(studentId, group, term, yrId);
    return {
      ...reportCard,
      averageOutOf: AVERAGE_OUT_OF,
      subjectBreakdown: result.lines,
      otherAssessments: result.others,
    };
  }

  /**
   * The report card of one pupil for a term: for each subject, the points of its compositions on the subject's
   * barème (× coefficient, 1 by default); the average is the total of points over the total of barèmes, on 10.
   * Exercises, homework and tests are listed apart and do not count. French and Arabic marks never mix.
   */
  private async reportCardLines(studentId: string, group: Group, term: Term, academicYearId: string) {
    const grades = await this.prisma.grade.findMany({
      where: { studentId, term, academicYearId, ...GradesService.groupWhere(group) },
      include: { subject: true },
      orderBy: [{ date: 'asc' }],
    });
    const bySubject = new Map<string, { subject: any; compositions: typeof grades; remarks: string | null }>();
    const others: { subjectName: string; examType: string; score: number; maxScore: number; date: Date }[] = [];
    for (const grade of grades) {
      if (!countsOnReportCard(grade.examType)) {
        others.push({ subjectName: grade.subject.name, examType: grade.examType, score: grade.score, maxScore: grade.maxScore, date: grade.date });
        continue;
      }
      const entry = bySubject.get(grade.subjectId) || { subject: grade.subject, compositions: [], remarks: null };
      entry.compositions.push(grade);
      if (grade.remarks) entry.remarks = grade.remarks;
      bySubject.set(grade.subjectId, entry);
    }
    const lines = [...bySubject.values()]
      .sort((a, b) => (a.subject.sortOrder - b.subject.sortOrder) || a.subject.name.localeCompare(b.subject.name))
      .map(({ subject, compositions, remarks }) => {
        const barème = subject.maxScore || 20;
        const coefficient = subject.coefficient || 1;
        const points = subjectPoints(compositions, barème)!;
        return {
          subjectName: subject.name,
          domain: subject.domain,
          maxScore: barème,
          coefficient,
          score: points,
          points: Math.round(points * coefficient * 100) / 100,
          maxPoints: barème * coefficient,
          average: Math.round((points / barème) * AVERAGE_OUT_OF * 100) / 100,
          appreciation: appreciationOn10((points / barème) * AVERAGE_OUT_OF),
          remarks,
        };
      });
    const totalPoints = Math.round(lines.reduce((sum, line) => sum + line.points, 0) * 100) / 100;
    const totalMax = lines.reduce((sum, line) => sum + line.maxPoints, 0);
    const totalCoeff = lines.reduce((sum, line) => sum + line.coefficient, 0);
    const average = totalMax > 0 ? Math.round((totalPoints / totalMax) * AVERAGE_OUT_OF * 100) / 100 : 0;
    return { lines, others, totalPoints, totalMax, totalCoeff, average };
  }

  async getClassReportCards(classroomId: string | undefined, term: Term, academicYearId?: string, requester?: any, arabicClassId?: string) {
    const group = await this.group({ classroomId, arabicClassId }, requester);
    const yrId = await this.yearId(academicYearId, group);
    await this.assertMakesReportCards(group, requester);

    return this.prisma.reportCard.findMany({
      where: {
        ...GradesService.groupWhere(group), term, academicYearId: yrId,
        ...(group.track === 'FR' && Object.keys(GradesService.pupilFilter(requester)).length ? { student: { enrollments: { some: { classroomId: group.classroomId, ...GradesService.pupilFilter(requester) } } } } : {}),
        ...(group.track === 'AR' && Object.keys(GradesService.arabicPupilFilter(requester)).length ? { student: GradesService.arabicPupilFilter(requester) } : {}),
      },
      include: {
        student: true,
        classroom: true,
      },
      orderBy: { rank: 'asc' },
    });
  }
}
