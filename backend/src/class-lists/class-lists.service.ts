import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { arabicPupilsTaughtBy, arabicTaughtBy, pupilsTaughtBy, seesFamilies, taughtBy, teacherOnly } from '../auth/role-scope';

// Columns the user can choose for a class list (order = display order).
export const CLASS_LIST_COLUMNS = [
  { key: 'index', label: 'N°', width: 6 },
  { key: 'matricule', label: 'Matricule', width: 16 },
  { key: 'lastName', label: 'Nom', width: 20 },
  { key: 'firstName', label: 'Prénom(s)', width: 24 },
  { key: 'dateOfBirth', label: 'Date de naissance', width: 16 },
  { key: 'placeOfBirth', label: 'Lieu de naissance', width: 20 },
  { key: 'gender', label: 'Sexe', width: 8 },
  { key: 'classroom', label: 'Classe', width: 18 },
  { key: 'enrollmentDate', label: 'Date d’inscription', width: 16 },
  { key: 'parentName', label: 'Parent / tuteur', width: 24 },
  { key: 'parentPhone', label: 'Téléphone parent', width: 18 },
  { key: 'signature', label: 'Émargement', width: 18 },
] as const;
export const DEFAULT_COLUMNS = ['index', 'matricule', 'lastName', 'firstName', 'dateOfBirth'];
const COLUMN_KEYS = new Set<string>(CLASS_LIST_COLUMNS.map(column => column.key));
// Families' names and phone numbers are for the administration, not for teachers.
const FAMILY_COLUMNS = new Set(['parentName', 'parentPhone']);
const SORTS = ['lastName', 'firstName', 'matricule', 'dateOfBirth'] as const;
// Roles that see every class of the year.
const ALL_CLASSES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];

type Query = { classId?: string; sort?: string; gender?: string; columns?: string };
const day = (value?: Date | null) => value ? `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}` : '';
const fullName = (person?: { firstName?: string | null; lastName?: string | null } | null) => person ? `${person.firstName || ''} ${person.lastName || ''}`.trim() : '';

@Injectable()
export class ClassListsService {
  constructor(private readonly prisma: PrismaService) {}

  columns(requester?: any) {
    const families = seesFamilies(requester?.roles);
    return { columns: CLASS_LIST_COLUMNS.filter(column => families || !FAMILY_COLUMNS.has(column.key)), defaults: DEFAULT_COLUMNS };
  }

  /** Current-year classes with their active pupils, filtered and sorted; a teacher only sees the classes they teach. */
  async lists(query: Query, requester: any) {
    const sort = (SORTS as readonly string[]).includes(String(query.sort)) ? String(query.sort) : 'lastName';
    if (query.gender && !['MALE', 'FEMALE'].includes(query.gender)) throw new BadRequestException('Filtre sexe invalide.');
    const roles: string[] = requester?.roles || [];
    const families = seesFamilies(roles);
    const classWhere: Prisma.ClassroomWhereInput = { academicYear: { isCurrent: true } };
    if (query.classId) classWhere.id = String(query.classId);
    const arabicWhere: Prisma.ArabicClassWhereInput = { academicYear: { isCurrent: true } };
    if (query.classId) arabicWhere.id = String(query.classId);
    const teacher = teacherOnly(roles, ALL_CLASSES);
    if (teacher) {
      if (!requester?.email) throw new ForbiddenException('Aucune classe ne vous est affectée.');
      Object.assign(classWhere, taughtBy(requester.email));
      Object.assign(arabicWhere, arabicTaughtBy(requester.email));
    }
    const studentWhere: Prisma.StudentWhereInput = { status: 'ACTIVE', departure: { is: null } };
    if (query.gender) studentWhere.gender = query.gender as any;
    const classrooms = await this.prisma.classroom.findMany({
      where: classWhere, orderBy: [{ level: 'asc' }, { name: 'asc' }],
      select: {
        id: true, name: true, level: true, academicYear: { select: { name: true } },
        teacher: { select: { firstName: true, lastName: true } },
        coTeachers: { select: { user: { select: { firstName: true, lastName: true } } }, orderBy: { createdAt: 'asc' } },
        enrollments: {
          // A teacher leading a group of the class (girls / boys…) lists only that group.
          where: { status: 'REGISTERED', student: studentWhere, ...(teacher ? pupilsTaughtBy(requester.email) : {}) },
          select: { enrollmentDate: true, classGroup: { select: { name: true } }, student: { select: {
            id: true, matricule: true, firstName: true, lastName: true, dateOfBirth: true, placeOfBirth: true, gender: true,
            ...(families ? { parent: { select: { firstName: true, lastName: true, phone: true } } } : {}),
          } } },
        },
      },
    });
    // Arabic classes (CI arabe…) are listed after the French ones, each pupil with their French class.
    const arabicClasses = await this.prisma.arabicClass.findMany({
      where: arabicWhere, orderBy: [{ level: 'asc' }, { name: 'asc' }],
      select: {
        id: true, name: true, level: true, academicYear: { select: { name: true, id: true } },
        teacher: { select: { firstName: true, lastName: true } },
        // A teacher leading a group (girls / boys…) of the Arabic class lists only that group.
        students: { where: teacher ? { AND: [studentWhere, arabicPupilsTaughtBy(requester.email)] } : studentWhere, select: {
          id: true, matricule: true, firstName: true, lastName: true, dateOfBirth: true, placeOfBirth: true, gender: true,
          ...(families ? { parent: { select: { firstName: true, lastName: true, phone: true } } } : {}),
          enrollments: { where: { status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { enrollmentDate: true, classroom: { select: { name: true } } } },
        } },
      },
    });
    for (const room of arabicClasses) {
      classrooms.push({
        id: room.id, name: room.name, level: room.level, academicYear: room.academicYear, teacher: room.teacher, coTeachers: [],
        enrollments: room.students.filter((student: any) => student.enrollments.length).map((student: any) => ({ enrollmentDate: student.enrollments[0].enrollmentDate, student: { ...student, frenchClass: student.enrollments[0].classroom.name } })),
        arabic: true,
      } as any);
    }
    if (query.classId && !classrooms.length) throw new BadRequestException('Classe introuvable ou non accessible.');
    const compare = (a: any, b: any) => sort === 'dateOfBirth' ? a.dateOfBirth.getTime() - b.dateOfBirth.getTime()
      : String(a[sort] || '').localeCompare(String(b[sort] || ''), 'fr', { sensitivity: 'base' }) || String(a.firstName).localeCompare(String(b.firstName), 'fr', { sensitivity: 'base' });
    const levels = ['TPS', 'PS', 'MS', 'GS', 'CI', 'CP', 'CE1', 'CE2', 'CM1', 'CM2'];
    const rank = (level: string) => { const index = levels.indexOf(String(level).toUpperCase()); return index < 0 ? 999 : index; };
    classrooms.sort((a: any, b: any) => Number(Boolean(a.arabic)) - Number(Boolean(b.arabic)) || rank(a.level) - rank(b.level) || a.name.localeCompare(b.name, 'fr'));
    return classrooms.map(classroom => {
      const students = classroom.enrollments.map(({ student, enrollmentDate, classGroup }: any) => ({ ...student, enrollmentDate, groupName: classGroup?.name } as any)).sort(compare);
      const teachers = [fullName(classroom.teacher), ...classroom.coTeachers.map(row => fullName(row.user))].filter(Boolean);
      return {
        id: classroom.id, name: classroom.name, level: classroom.level, academicYear: classroom.academicYear.name,
        teacher: teachers.join(', ') || null,
        boys: students.filter(student => student.gender === 'MALE').length, girls: students.filter(student => student.gender === 'FEMALE').length,
        students: students.map((student, index) => ({
          index: index + 1, id: student.id, matricule: student.matricule, lastName: student.lastName, firstName: student.firstName,
          dateOfBirth: day(student.dateOfBirth), placeOfBirth: student.placeOfBirth || '', gender: student.gender === 'FEMALE' ? 'F' : 'M',
          classroom: (student as any).frenchClass || (student.groupName ? `${classroom.name} — ${student.groupName}` : classroom.name),
          enrollmentDate: day(student.enrollmentDate),
          // Families' names and phone numbers stay with the administration: never loaded for a teacher.
          parentName: families ? fullName(student.parent) : '', parentPhone: families ? student.parent?.phone || '' : '', signature: '',
        })),
      };
    });
  }

  /** Branded workbook: one sheet per class, chosen columns, totals and print settings. */
  async workbook(query: Query, requester: any) {
    const allowed = new Set(this.columns(requester).columns.map(column => column.key as string));
    const keys = String(query.columns || DEFAULT_COLUMNS.join(',')).split(',').map(key => key.trim()).filter(key => COLUMN_KEYS.has(key) && allowed.has(key));
    if (!keys.length) throw new BadRequestException('Choisissez au moins une colonne.');
    const columns = CLASS_LIST_COLUMNS.filter(column => keys.includes(column.key));
    const lists = await this.lists(query, requester);
    if (!lists.length) throw new BadRequestException('Aucune classe à exporter.');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'École As Sakina'; wb.title = 'Listes nominatives'; wb.created = new Date();
    const logo = schoolLogo(wb);
    const edited = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Dakar', dateStyle: 'long' }).format(new Date());
    const used = new Set<string>();
    for (const list of lists) {
      const base = list.name.replace(/[\\/*?:[\]]/g, ' ').slice(0, 28).trim() || 'Classe';
      let sheetName = base;
      for (let n = 2; used.has(sheetName.toLowerCase()); n++) sheetName = `${base.slice(0, 26)} ${n}`;
      used.add(sheetName.toLowerCase());
      const sheet = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
      const end = Math.max(columns.length, 4);
      banner(sheet, end, `LISTE NOMINATIVE — ${list.name.toUpperCase()}`,
        `Année scolaire ${list.academicYear} · ${list.students.length} élève(s) : ${list.boys} garçon(s), ${list.girls} fille(s)${list.teacher ? ` · Enseignant(s) : ${list.teacher}` : ''} · Éditée le ${edited}`, logo);
      sheet.columns = columns.map(column => ({ key: column.key, width: column.width }));
      const header = sheet.getRow(6);
      columns.forEach((column, index) => {
        const cell = header.getCell(index + 1);
        cell.value = column.label;
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      });
      header.height = 24;
      list.students.forEach((student: any, rowIndex) => {
        const row = sheet.getRow(7 + rowIndex);
        columns.forEach((column, index) => {
          const cell = row.getCell(index + 1);
          cell.value = student[column.key];
          cell.font = { name: 'Calibri', size: 11 };
          cell.alignment = { vertical: 'middle', horizontal: ['index', 'gender', 'dateOfBirth', 'enrollmentDate'].includes(column.key) ? 'center' : 'left' };
          const line = { style: 'thin' as const, color: { argb: 'FFDCE8E1' } };
          cell.border = { top: line, bottom: line, left: line, right: line };
          if (rowIndex % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F8F5' } };
        });
        row.height = 20;
      });
      const total = sheet.getRow(7 + list.students.length);
      total.getCell(1).value = `Total : ${list.students.length} élève(s) — ${list.boys} garçon(s), ${list.girls} fille(s)`;
      total.getCell(1).font = { name: 'Calibri', size: 11, bold: true };
      if (columns.length > 1) sheet.mergeCells(total.number, 1, total.number, columns.length);
      if (list.students.length) sheet.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + list.students.length, column: columns.length } };
      sheet.pageSetup = { ...sheet.pageSetup, orientation: columns.length > 6 ? 'landscape' : 'portrait', printTitlesRow: '6:6' };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
