import { seesFamilies, taughtBy } from '../auth/role-scope';
import { ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Term } from '@prisma/client';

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

@Injectable()
export class GradesService {
  constructor(private prisma: PrismaService) {}

  private async assignedClassIds(requester: any): Promise<string[] | null> {
    const roles: string[] = requester?.roles || [];
    if (!roles.includes('ENSEIGNANT') || roles.includes('ADMIN') || roles.includes('DIRECTEUR')) return null;
    if (!requester?.email) return [];
    const classes = await this.prisma.classroom.findMany({
      where: taughtBy(requester.email), select: { id: true },
    });
    return classes.map((item) => item.id);
  }

  private async assertCanTeachClass(classroomId: string, requester: any) {
    const ids = await this.assignedClassIds(requester);
    if (ids && !ids.includes(classroomId)) throw new ForbiddenException('Cette classe ne vous est pas affectée.');
  }

  async getGrades(params: {
    classroomId?: string;
    subjectId?: string;
    term?: Term;
    studentId?: string;
    academicYearId?: string;
    examType?: string;
  }, requester?: any) {
    const { classroomId, subjectId, term, studentId, academicYearId } = params;
    const where: any = {};

    const assignedIds = await this.assignedClassIds(requester);
    if (assignedIds) {
      if (classroomId && !assignedIds.includes(classroomId)) throw new ForbiddenException('Cette classe ne vous est pas affectée.');
      where.classroomId = classroomId || { in: assignedIds };
    } else if (classroomId) where.classroomId = classroomId;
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
    let academicYearId = data.academicYearId;
    if (!academicYearId) {
      const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      academicYearId = year?.id;
    }

    if (!academicYearId) {
      throw new BadRequestException('Année académique introuvable');
    }
    const subject = await this.prisma.subject.findUnique({ where: { id: data.subjectId } });
    if (!subject) throw new BadRequestException('Matière introuvable.');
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
   */
  async recordBatchGrades(data: {
    classroomId: string;
    subjectId: string;
    term: Term;
    examType: string;
    date?: string;
    academicYearId?: string;
    grades: { studentId: string; score: number | string | null; remarks?: string }[];
  }, requester?: any) {
    await this.assertCanTeachClass(data.classroomId, requester);
    const examType = assessmentType(data.examType);
    const submittedStudentIds = [...new Set((data.grades || []).map((grade) => grade.studentId))];
    const enrolledStudents = await this.prisma.enrollment.findMany({
      where: { classroomId: data.classroomId, status: 'REGISTERED', studentId: { in: submittedStudentIds } },
      select: { studentId: true },
    });
    if (enrolledStudents.length !== submittedStudentIds.length) throw new BadRequestException('La saisie contient un élève qui n’est pas inscrit dans cette classe.');
    let academicYearId = data.academicYearId;
    if (!academicYearId) {
      const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      academicYearId = year?.id;
    }

    if (!academicYearId) {
      throw new BadRequestException('Année académique introuvable');
    }

    const subject = await this.prisma.subject.findUnique({ where: { id: data.subjectId } });
    if (!subject) throw new BadRequestException('Matière introuvable.');
    const maxScore = subject.maxScore || 20;
    const gradeDate = data.date ? new Date(data.date) : new Date();
    const marks = (data.grades || []).map((grade) => {
      const empty = grade.score === null || grade.score === undefined || String(grade.score).trim() === '';
      const score = empty ? null : Number(String(grade.score).replace(',', '.'));
      if (score !== null && (!Number.isFinite(score) || score < 0 || score > maxScore)) throw new BadRequestException(`Note ${grade.score} hors du barème : ${subject.name} est noté sur ${maxScore}.`);
      return { ...grade, score };
    });

    const yearId = academicYearId;
    let saved = 0, removed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const mark of marks) {
        const same = { studentId: mark.studentId, subjectId: subject.id, classroomId: data.classroomId, academicYearId: yearId, term: data.term, examType };
        const deleted = (await tx.grade.deleteMany({ where: same })).count;
        if (mark.score === null) { removed += deleted; continue; }
        await tx.grade.create({ data: { ...same, score: mark.score, maxScore, coefficient: subject.coefficient || 1, remarks: mark.remarks || null, date: gradeDate } });
        saved += 1;
      }
    });

    return {
      message: `${saved} note(s) enregistrée(s)${removed > 0 ? `, ${removed} retirée(s)` : ''}.`,
      count: saved,
      removed,
    };
  }

  async generateReportCard(studentId: string, classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    let yrId = academicYearId;
    if (!yrId) {
      const yr = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      yrId = yr?.id;
    }

    if (!yrId) throw new BadRequestException('Année académique non trouvée');

    const result = await this.reportCardLines(studentId, classroomId, term, yrId);
    if (!result.lines.length) {
      throw new BadRequestException('Aucune note de composition pour cet élève sur ce trimestre : le bulletin se fait sur les compositions.');
    }
    const weightedSum = result.totalPoints;
    const totalCoeff = result.totalCoeff;
    const overallAverage = result.average;
    const appreciation = appreciationOn10(overallAverage);
    const totalMaxScore = result.totalMax;

    const reportCard = await this.prisma.reportCard.upsert({
      where: {
        studentId_classroomId_academicYearId_term: {
          studentId,
          classroomId,
          academicYearId: yrId,
          term,
        },
      },
      update: {
        overallAverage,
        totalScore: Math.round(weightedSum * 100) / 100,
        totalCoeff,
        totalMaxScore,
        appreciation,
        generatedAt: new Date(),
      },
      create: {
        studentId,
        classroomId,
        academicYearId: yrId,
        term,
        overallAverage,
        totalScore: Math.round(weightedSum * 100) / 100,
        totalCoeff,
        totalMaxScore,
        appreciation,
      },
      include: {
        student: true,
        classroom: true,
        academicYear: true,
      },
    });

    // Update rankings for the class
    await this.updateClassRankings(classroomId, term, yrId);

    return this.getReportCardDetails(studentId, classroomId, term, yrId, requester);
  }

  async generateClassReportCards(classroomId: string, term: Term, academicYearId?: string) {
    let yrId = academicYearId;
    if (!yrId) {
      const yr = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      yrId = yr?.id;
    }

    const enrollments = await this.prisma.enrollment.findMany({
      where: { classroomId, academicYearId: yrId, status: 'REGISTERED' },
    });

    let successCount = 0;
    for (const enr of enrollments) {
      try {
        await this.generateReportCard(enr.studentId, classroomId, term, yrId);
        successCount++;
      } catch (e) {
        // Skip students without grades
      }
    }

    return {
      message: `${successCount} bulletins générés avec succès`,
      count: successCount,
    };
  }

  private async updateClassRankings(classroomId: string, term: Term, academicYearId: string) {
    const reportCards = await this.prisma.reportCard.findMany({
      where: { classroomId, term, academicYearId },
      orderBy: { overallAverage: 'desc' },
    });

    if (reportCards.length === 0) return;

    const averages = reportCards.map((rc) => rc.overallAverage);
    const classAvg = Math.round((averages.reduce((a, b) => a + b, 0) / averages.length) * 100) / 100;
    const minAvg = Math.min(...averages);
    const maxAvg = Math.max(...averages);

    for (let i = 0; i < reportCards.length; i++) {
      await this.prisma.reportCard.update({
        where: { id: reportCards[i].id },
        data: {
          rank: i + 1,
          classAverage: classAvg,
          minAverage: minAvg,
          maxAverage: maxAvg,
        },
      });
    }
  }

  async getReportCardDetails(studentId: string, classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    let yrId = academicYearId;
    if (!yrId) {
      const yr = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      yrId = yr?.id;
    }

    const reportCard = await this.prisma.reportCard.findFirst({
      where: { studentId, classroomId, term, academicYearId: yrId },
      include: {
        student: {
          include: { parent: !(await this.assignedClassIds(requester)) || seesFamilies(requester?.roles) }, // teachers do not see the family
        },
        classroom: {
          include: { teacher: true },
        },
        academicYear: true,
      },
    });

    if (!reportCard) {
      throw new NotFoundException('Bulletin non encore généré pour cet élève');
    }

    const result = await this.reportCardLines(studentId, classroomId, term, yrId!);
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
   * Exercises, homework and tests are listed apart and do not count.
   */
  private async reportCardLines(studentId: string, classroomId: string, term: Term, academicYearId: string) {
    const grades = await this.prisma.grade.findMany({
      where: { studentId, classroomId, term, academicYearId },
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

  async getClassReportCards(classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    let yrId = academicYearId;
    if (!yrId) {
      const yr = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      yrId = yr?.id;
    }

    return this.prisma.reportCard.findMany({
      where: { classroomId, term, academicYearId: yrId },
      include: {
        student: true,
        classroom: true,
      },
      orderBy: { rank: 'asc' },
    });
  }
}
