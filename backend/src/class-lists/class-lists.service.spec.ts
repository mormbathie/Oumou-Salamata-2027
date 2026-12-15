import ExcelJS from 'exceljs';
import { ClassListsService } from './class-lists.service';

describe('Class lists', () => {
  const classroom = (name: string, level: string) => ({
    id: name, name, level, academicYear: { name: '2026-2027' },
    teacher: { firstName: 'Moussa', lastName: 'Fall' }, coTeachers: [{ user: { firstName: 'Fatou', lastName: 'Ndiaye' } }],
    enrollments: [
      { enrollmentDate: new Date('2026-09-15'), student: { id: 'b', matricule: 'OS-2', firstName: 'Bineta', lastName: 'Sow', dateOfBirth: new Date('2019-05-02'), placeOfBirth: 'Dakar', gender: 'FEMALE', parent: { firstName: 'Awa', lastName: 'Sow', phone: '771234567' } } },
      { enrollmentDate: new Date('2026-09-10'), student: { id: 'a', matricule: 'OS-1', firstName: 'Abdou', lastName: 'Ba', dateOfBirth: new Date('2018-01-20'), placeOfBirth: '', gender: 'MALE', parent: null } },
    ],
  });
  const setup = () => {
    const prisma: any = { classroom: { findMany: jest.fn().mockResolvedValue([classroom('CE1 A', 'CE1'), classroom('CI A', 'CI')]) }, arabicClass: { findMany: jest.fn().mockResolvedValue([]) } };
    return { service: new ClassListsService(prisma), prisma };
  };
  const teacher = { roles: ['ENSEIGNANT'], email: 'fatou@ecole.sn' };
  const admin = { roles: ['ADMIN'], email: 'admin@ecole.sn' };

  it('never offers or loads family columns for a teacher', async () => {
    const { service, prisma } = setup();
    expect(service.columns(teacher).columns.map(c => c.key)).not.toContain('parentPhone');
    expect(service.columns({ roles: ['ENSEIGNANT', 'COMPTABLE'] }).columns.map(c => c.key)).toContain('parentPhone');
    const lists = await service.lists({}, teacher);
    const query = prisma.classroom.findMany.mock.calls[0][0];
    expect(query.where.OR).toHaveLength(2);
    expect(query.select.enrollments.select.student.select.parent).toBeUndefined();
    expect(lists[0].students.every((s: any) => s.parentPhone === '' && s.parentName === '')).toBe(true);
  });

  it('orders classes pedagogically and pupils by name, with totals and all the teachers', async () => {
    const { service, prisma } = setup();
    const lists = await service.lists({}, admin);
    expect(prisma.classroom.findMany.mock.calls[0][0].where.OR).toBeUndefined();
    expect(lists.map(l => l.name)).toEqual(['CI A', 'CE1 A']);
    expect(lists[0]).toMatchObject({ boys: 1, girls: 1, teacher: 'Moussa Fall, Fatou Ndiaye' });
    expect(lists[0].students.map((s: any) => [s.index, s.lastName, s.dateOfBirth, s.parentPhone])).toEqual([[1, 'Ba', '20/01/2018', ''], [2, 'Sow', '02/05/2019', '771234567']]);
  });

  it('exports one branded sheet per class and drops family columns for a teacher', async () => {
    const { service } = setup();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await service.workbook({ columns: 'index,lastName,parentPhone' }, teacher) as any);
    expect(book.worksheets.map(s => s.name)).toEqual(['CI A', 'CE1 A']);
    const sheet = book.getWorksheet('CI A')!;
    expect(String(sheet.getCell('B1').value)).toContain('AS SAKINA');
    expect([sheet.getCell('A6').value, sheet.getCell('B6').value, sheet.getCell('C6').value]).toEqual(['N°', 'Nom', null]);
    await expect(service.workbook({ columns: 'parentPhone' }, teacher)).rejects.toThrow('Choisissez au moins une colonne.');
  });

  it('rejects an unknown filter', async () => {
    await expect(setup().service.lists({ gender: 'X' }, admin)).rejects.toThrow('Filtre sexe invalide.');
  });
});
