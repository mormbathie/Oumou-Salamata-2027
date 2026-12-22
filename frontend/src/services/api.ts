import axios, { AxiosError } from 'axios';
import { translateMessage } from '../i18n';
import { refreshAccessToken } from '../auth/session';
import { defaultAdapter, withOfflineCache } from './offlineCache';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
  // Last answers kept on the device: fast on a slow network, readable without Internet.
  adapter: withOfflineCache(defaultAdapter()),
});

api.interceptors.request.use((config) => {
  if (!navigator.onLine && !['get', 'head', 'options'].includes((config.method || 'get').toLowerCase())) {
    return Promise.reject(new AxiosError(translateMessage('Connexion Internet nécessaire. Aucune opération n’a été envoyée au serveur.'), 'ERR_NETWORK', config));
  }
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.data?.message) {
      const message = error.response.data.message;
      error.response.data.message = Array.isArray(message) ? message.map(translateMessage) : translateMessage(message);
    }
    const original = error.config as typeof error.config & { _retried?: boolean };
    if (error.response?.status === 401 && original && !original._retried) {
      original._retried = true;
      try {
        original.headers.Authorization = `Bearer ${await refreshAccessToken()}`;
        return api(original);
      } catch {
        // Keep the original API error; refreshAccessToken clears only an expired session.
      }
    }
    return Promise.reject(error);
  },
);

// Application lock: unlock code and phone number of the signed-in account.
export const lockApi = {
  status: () => api.get('/auth/lock').then(r => r.data as { hasPin: boolean; needsPhone: boolean }),
  setPin: (pin: string, currentPin?: string) => api.put('/auth/pin', { pin, currentPin }).then(r => r.data),
  verifyPin: (pin: string) => api.post('/auth/pin/verify', { pin }).then(r => r.data as { unlocked: boolean }),
  savePhone: (phone: string) => api.put('/auth/phone', { phone }).then(r => r.data as { phone: string }),
};

export type UsernameRecipient = { id: string; username: string; name: string; email: string | null };

export const usersApi = {
  twoFactorStatus: () => api.get('/users/me/two-factor').then(r => r.data),
  enableTwoFactor: () => api.post('/users/me/two-factor').then(r => r.data),
  getAll: () => api.get('/users').then((r) => r.data),
  create: (data: { username: string; email: string; firstName: string; lastName: string; password: string; roles: string[]; phone?: string }) =>
    api.post('/users', data).then((r) => r.data),
  logout: (id: string) => api.post(`/users/${id}/logout`).then((r) => r.data as { sessions: number }),
  resetPin: (id: string) => api.post(`/users/${id}/reset-pin`).then((r) => r.data as { hadPin: boolean }),
  usernameRecipients: () => api.get('/users/username-recipients').then((r) => r.data as UsernameRecipient[]),
  sendUsername: (id: string) => api.post(`/users/${id}/send-username`).then((r) => r.data as { sent: boolean; email: string }),
  setEnabled: (id: string, enabled: boolean) =>
    api.patch(`/users/${id}/status`, { enabled }).then((r) => r.data),
  delete: (id: string) => api.delete(`/users/${id}`).then((r) => r.data),
  resetPassword: (id: string, password: string) => api.post(`/users/${id}/reset-password`, { password }).then((r) => r.data),
  changeOwnPassword: (currentPassword: string, newPassword: string, totp?: string) => api.post('/users/me/password', { currentPassword, newPassword, totp }).then((r) => r.data),
  update: (id: string, data: { email: string; firstName: string; lastName: string; roles: string[]; phone?: string }) => api.patch(`/users/${id}`, data).then((r) => r.data),
  getDossier: () => api.get('/users/me/dossier').then(r => r.data),
  updateDossier: (data: Record<string, string>) => api.patch('/users/me/dossier', data).then(r => r.data),
  profilePhoto: () => api.get('/users/me/dossier/photo', { responseType: 'blob' }).then(r => r.data as Blob),
  uploadProfilePhoto: (file: File) => { const data = new FormData(); data.append('file', file); return api.post('/users/me/dossier/photo', data).then(r => r.data); },
  removeProfilePhoto: () => api.delete('/users/me/dossier/photo').then(r => r.data),
  getOwnProfile: () => api.get('/users/me').then((r) => r.data),
  updateOwnProfile: (data: { firstName: string; lastName: string; email: string; phone: string }) => api.patch('/users/me', data).then((r) => r.data),
  requestEmailVerification: () => api.post('/users/me/verify-email').then((r) => r.data),
};

export const staffAttendanceApi = {
  myCard: () => api.get('/staff-attendance/me/card').then((r) => r.data),
  myHistory: () => api.get('/staff-attendance/me').then((r) => r.data),
  scan: (code: string, action?: 'arrival'|'departure') => api.post('/staff-attendance/scan', { code, action }).then((r) => r.data),
  list: (date: string) => api.get('/staff-attendance', { params: { date } }).then((r) => r.data),
  finalize: (date: string) => api.post('/staff-attendance/finalize', { date }).then((r) => r.data),
  getCalendar: () => api.get('/staff-attendance/calendar').then((r) => r.data),
  updateCalendar: (data: { restDays: number[]; startTime: string; timeZone: string }) => api.patch('/staff-attendance/calendar', data).then((r) => r.data),
  addHoliday: (date: string, name: string) => api.post('/staff-attendance/calendar/holidays', { date, name }).then((r) => r.data),
  removeHoliday: (id: string) => api.delete(`/staff-attendance/calendar/holidays/${id}`).then((r) => r.data),
  schedules: () => api.get('/staff-attendance/schedules').then((r) => r.data),
  setSchedule: (userId: string, days: Record<string, { start: string }>) => api.patch(`/staff-attendance/schedules/${userId}`, { days }).then((r) => r.data),
  clearSchedule: (userId: string) => api.delete(`/staff-attendance/schedules/${userId}`).then((r) => r.data),
  excuse: (userId: string, date: string, reason: string) => api.post('/staff-attendance/excuse', { userId, date, reason }).then((r) => r.data),
};

export const dataTransferApi = {
  exportModels: () => api.get<Array<{name:string;label:string;importable:boolean}>>('/data-transfer/export-models').then(r=>r.data),
  models: () => api.get<string[]>('/data-transfer/models').then((r) => r.data),
  export: (format: 'xlsx' | 'csv', model?: string) => api.get('/data-transfer/export', { params: { format, model }, responseType: 'blob' }).then((r) => r.data as Blob),
  preview: (file: File, model?: string) => {
    const form = new FormData(); form.append('file', file);
    return api.post('/data-transfer/preview', form, { params: { model } }).then((r) => r.data);
  },
  import: (file: File, model?: string) => {
    const form = new FormData(); form.append('file', file);
    return api.post('/data-transfer/import', form, { params: { model } }).then((r) => r.data);
  },
};

export type DashboardOverview = { today: string; monthly: { month: string; amount: number }[]; daily: { day: string; amount: number }[]; cycles: { preschool: number; elementary: number; other: number };
  topBalances: { studentId: string; name: string; matricule?: string; classroom: string | null; balance: number }[]; followUps: { overdueInvoices: number };
  attendanceToday: { marked: number; present: number; absent: number; late: number; excused: number; rate: number | null } };
export const dashboardApi = {
  getSummary: (params?: {mode?:string;start?:string;end?:string}) => api.get('/dashboard/summary', {params}).then((r) => r.data),
  getOverview: () => api.get('/dashboard/overview').then((r) => r.data as DashboardOverview),
};

export const studentsApi = {
  quote: (data: any) => api.post('/students/fee-quote', data).then(r=>r.data),
  lateRegistrations: () => api.get('/students/late-registrations').then(r => r.data),
  fixLateRegistrations: (data: { items: { studentId: string; date: string }[]; reason: string; preview?: boolean }) => api.post('/students/late-registrations', data).then(r => r.data),
  setEnrollmentDate: (id: string, data: { date: string; reason: string }) => api.put(`/students/${id}/enrollment-date`, data).then(r => r.data),
  changeClass: (id: string, data: { classroomId: string; fromMonth: string; preview?: boolean; adjustRegistration?: boolean }) => api.post(`/students/${id}/change-class`, data).then(r => r.data),
  getAll: (params?: { classId?: string; search?: string; status?: string; fullDay?: string }) =>
    api.get('/students', { params }).then((r) => r.data),
  getOne: (id: string) => api.get(`/students/${id}`).then((r) => r.data),
  getPhoto: (id: string) => api.get(`/students/${id}/photo`, { responseType: 'blob' }).then((r) => r.data),
  create: (data: any) => api.post('/students', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/students/${id}`, data).then((r) => r.data),
  deletionPreview: (id: string) => api.get(`/students/${id}/deletion-preview`).then(r => r.data),
  delete: (id: string, data: { matricule: string; reason: string; confirmationToken: string }) => api.delete(`/students/${id}`, { data }).then((r) => r.data),
  uploadDocument: (id: string, category: string, file: File) => {
    const data = new FormData();
    data.append('file', file);
    return api.post(`/students/${id}/documents`, data, { params: { category } }).then((r) => r.data);
  },
  downloadDocument: (id: string, documentId: string) =>
    api.get(`/students/${id}/documents/${documentId}/file`, { responseType: 'blob' }).then((r) => r.data),
  deleteDocument: (id: string, documentId: string) =>
    api.delete(`/students/${id}/documents/${documentId}`).then((r) => r.data),
  enroll: (data: { studentId: string; classroomId: string; academicYearId: string }) =>
    api.post('/students/enroll', data).then((r) => r.data),
};

export const parentsApi = {
  getAll: (search?: string) => api.get('/parents', { params: { search } }).then((r) => r.data),
  getOne: (id: string) => api.get(`/parents/${id}`).then((r) => r.data),
  create: (data: any) => api.post('/parents', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/parents/${id}`, data).then((r) => r.data),
  delete: (id: string) => api.delete(`/parents/${id}`).then((r) => r.data),
  uploadDocument: (id: string, category: string, file: File) => {
    const data = new FormData();
    data.append('file', file);
    return api.post(`/parents/${id}/documents`, data, { params: { category } }).then((r) => r.data);
  },
  downloadDocument: (id: string, documentId: string) =>
    api.get(`/parents/${id}/documents/${documentId}/file`, { responseType: 'blob' }).then((r) => r.data),
  deleteDocument: (id: string, documentId: string) =>
    api.delete(`/parents/${id}/documents/${documentId}`).then((r) => r.data),
};

export const classesApi = {
  getAll: () => api.get('/classes').then((r) => r.data),
  getOne: (id: string) => api.get(`/classes/${id}`).then((r) => r.data),
  groups: (id: string) => api.get(`/classes/${id}/groups`).then((r) => r.data),
  saveGroups: (id: string, groups: { id?: string; name: string; gender: string | null; teacherId: string | null }[]) => api.put(`/classes/${id}/groups`, { groups }).then((r) => r.data),
  splitGroupsByGender: (id: string) => api.post(`/classes/${id}/groups/split-by-gender`).then((r) => r.data),
  assignGroup: (id: string, enrollmentIds: string[], groupId: string | null) => api.put(`/classes/${id}/groups/assign`, { enrollmentIds, groupId }).then((r) => r.data),
  // Another teacher of the class who marks one subject only there (the English teacher: "Anglais"), or every subject (null).
  setTeacherSubject: (id: string, userId: string, subject: string | null) => api.put(`/classes/${id}/teachers/${userId}/subject`, { subject }).then((r) => r.data),
  create: (data: any) => api.post('/classes', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/classes/${id}`, data).then((r) => r.data),
  getAcademicYears: () => api.get('/classes/academic-years').then((r) => r.data),
  getSubjects: () => api.get('/classes/subjects').then((r) => r.data),
  getTeachers: () => api.get('/classes/teachers').then((r) => r.data),
  createSubject: (data: any) => api.post('/classes/subjects', data).then((r) => r.data),
  updateSubject: (id: string, data: any) => api.put(`/classes/subjects/${id}`, data).then((r) => r.data),
  deleteSubject: (id: string) => api.delete(`/classes/subjects/${id}`).then((r) => r.data),
};

// Arabic classes: own teacher and pupils, independent of the French class, never billed.
export const arabicClassesApi = {
  list: () => api.get('/arabic-classes').then((r) => r.data),
  get: (id: string) => api.get(`/arabic-classes/${id}`).then((r) => r.data),
  pupils: () => api.get('/arabic-classes/pupils').then((r) => r.data),
  create: (data: any) => api.post('/arabic-classes', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/arabic-classes/${id}`, data).then((r) => r.data),
  setStudents: (id: string, studentIds: string[]) => api.put(`/arabic-classes/${id}/students`, { studentIds }).then((r) => r.data),
  // Groups of an Arabic class shared by several teachers (girls / boys…). Pupils are sent by their id.
  groups: (id: string) => api.get(`/arabic-classes/${id}/groups`).then((r) => r.data),
  saveGroups: (id: string, groups: any[]) => api.put(`/arabic-classes/${id}/groups`, { groups }).then((r) => r.data),
  splitGroupsByGender: (id: string) => api.post(`/arabic-classes/${id}/groups/split-by-gender`).then((r) => r.data),
  assignGroup: (id: string, studentIds: string[], groupId: string | null) => api.put(`/arabic-classes/${id}/groups/assign`, { enrollmentIds: studentIds, groupId }).then((r) => r.data),
};

// Live refresh, bell notifications and phone notifications.
export type LiveSnapshot = { version: string; areas: Record<string, number>; unread: number; messages?: number };
export type Contact = { id: string; name: string; roles: string[]; label: string; photo: string | null };
export const notificationsApi = {
  journal: (params?: { kind?: string; studentId?: string }) => api.get('/notifications', { params }).then((r) => r.data),
  absences: (date: string) => api.get('/notifications/absences', { params: { date } }).then((r) => r.data),
  payment: (paymentId: string) => api.get(`/notifications/payments/${paymentId}`).then((r) => r.data),
  reminder: (invoiceId: string) => api.get(`/notifications/invoices/${invoiceId}/reminder`).then((r) => r.data),
  announcement: (data: { audience: string; classroomId?: string; message: string }) => api.post('/notifications/announcements', data).then((r) => r.data),
  logOpened: (data: { kind: string; referenceId?: string; phone: string; studentId?: string; parentId?: string; message: string }) => api.post('/notifications/opened', data).then((r) => r.data),
};
export type ChatMember = { userId: string; name: string; roles: string[]; readAt: string | null; photo: string | null };
export type ChatConversation = { id: string; kind: 'DIRECT' | 'GROUP' | 'SUPPORT'; title: string; lastMessageAt: string; members: ChatMember[]; canManage: boolean; unread?: number; last?: { authorId: string; authorName: string; body: string; createdAt: string } | null };
export type ChatMessage = { id: string; authorId: string; authorName: string; body: string; deleted: boolean; createdAt: string; mine: boolean };
export const chatApi = {
  contacts: () => api.get('/chat/contacts').then(r => r.data as Contact[]),
  photo: (userId: string) => api.get(`/chat/photos/${encodeURIComponent(userId)}`, { responseType: 'blob' }).then(r => r.data as Blob),
  list: () => api.get('/chat/conversations').then(r => r.data as { items: ChatConversation[]; supportAgent: boolean }),
  open: (body: { kind: 'DIRECT'; userId: string } | { kind: 'GROUP'; title: string; memberIds: string[] } | { kind: 'SUPPORT' }) => api.post('/chat/conversations', body).then(r => r.data as ChatConversation),
  get: (id: string) => api.get(`/chat/conversations/${id}`).then(r => r.data as ChatConversation),
  messages: (id: string, params: { after?: string; before?: string } = {}) => api.get(`/chat/conversations/${id}/messages`, { params }).then(r => r.data as { items: ChatMessage[]; more: boolean }),
  send: (id: string, body: string) => api.post(`/chat/conversations/${id}/messages`, { body }).then(r => r.data as ChatMessage),
  addMembers: (id: string, memberIds: string[]) => api.post(`/chat/conversations/${id}/members`, { memberIds }).then(r => r.data as ChatConversation),
  leave: (id: string) => api.post(`/chat/conversations/${id}/leave`).then(r => r.data),
  remove: (messageId: string) => api.delete(`/chat/messages/${messageId}`).then(r => r.data),
};
export type StaffRequest = { id: string; requestNumber: string; kind: string; title: string; message: string; amount: number | null; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; authorId: string; authorName: string; authorRole: string; recipientId: string | null; recipientName: string | null; recipientRole: string | null; decidedByName: string | null; decisionNote: string | null; decidedAt: string | null; createdAt: string; mine?: boolean; toMe?: boolean; canAnswer?: boolean; leaveType?: string | null; leaveStart?: string | null; leaveEnd?: string | null; excusedDays?: string[] };
export const requestsApi = {
  list: (status?: string) => api.get('/requests', { params: { status: status || undefined } }).then(r => r.data as { items: StaffRequest[]; pending: number; canDecide: boolean; kinds: Record<string, string>; leaveTypes?: Record<string, string> }),
  recipients: () => api.get('/requests/recipients').then(r => r.data as { direction: boolean; accounts: Contact[] }),
  create: (body: { kind: string; title: string; message: string; amount?: string; recipientId?: string; leaveType?: string; leaveStart?: string; leaveEnd?: string }) => api.post('/requests', body).then(r => r.data as StaffRequest),
  decide: (id: string, decision: 'APPROVED' | 'REJECTED', note: string) => api.post(`/requests/${id}/decision`, { decision, note }).then(r => r.data as StaffRequest),
  cancel: (id: string) => api.post(`/requests/${id}/cancel`).then(r => r.data as StaffRequest),
};
export type InboxItem = { id: string; category: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };
export const inboxApi = {
  changes: () => api.get('/changes').then(r => r.data as LiveSnapshot),
  list: (params: { before?: string; unread?: boolean } = {}) => api.get('/inbox', { params: { before: params.before, unread: params.unread ? 'true' : undefined } }).then(r => r.data as { items: InboxItem[]; unread: number; more: boolean }),
  read: (body: { ids?: string[]; all?: boolean }) => api.post('/inbox/read', body).then(r => r.data as { unread: number }),
  settings: () => api.get('/inbox/settings').then(r => r.data as { categories: { key: string; label: string; enabled: boolean }[] }),
  saveSettings: (muted: string[]) => api.put('/inbox/settings', { muted }).then(r => r.data as { categories: { key: string; label: string; enabled: boolean }[] }),
};

export type FeatureInfo = { key: string; label: string; description: string; category: string; parent?: string; defaultEnabled: boolean; enabled: boolean; effective: boolean };
export const featuresApi = {
  states: () => api.get<Record<string, boolean>>('/features').then((r) => r.data),
  list: () => api.get<FeatureInfo[]>('/features/admin').then((r) => r.data),
  set: (key: string, enabled: boolean) => api.put<FeatureInfo[]>(`/features/${encodeURIComponent(key)}`, { enabled }).then((r) => r.data),
};

export type ClassListParams = { classId?: string; sort?: string; gender?: string; columns?: string };
export const classListsApi = {
  columns: () => api.get<{ columns: { key: string; label: string }[]; defaults: string[] }>('/class-lists/columns').then((r) => r.data),
  lists: (params: ClassListParams) => api.get('/class-lists', { params }).then((r) => r.data),
  export: (params: ClassListParams) => api.get('/class-lists/export', { params, responseType: 'blob' }).then((r) => r.data as Blob),
};

export type ReceiptStamp = { stamp: string | null; signature: string | null; signerName: string; signerTitle: string };
export type ReceiptCheck = { valid: false } | { valid: true; cancelled: boolean; receiptNumber: string; paymentDate: string; amount: number; paymentMethod: string; purpose: string; invoiceNumber: string; schoolYear: string | null; student: string };

/** Parent copy of a receipt: verification code, stamp and signature; public check of a QR code. */
export const receiptsApi = {
  seal: (paymentId: string) => api.get(`/receipts/seal/${encodeURIComponent(paymentId)}`).then(r => r.data as ReceiptStamp & { code: string; path: string }),
  verify: (code: string) => api.get(`/receipts/verify/${encodeURIComponent(code)}`).then(r => r.data as ReceiptCheck),
  stamp: () => api.get('/receipts/stamp').then(r => r.data as ReceiptStamp),
  marks: () => api.get('/receipts/marks').then(r => r.data as ReceiptStamp),
  saveStamp: (body: ReceiptStamp) => api.put('/receipts/stamp', body).then(r => r.data as ReceiptStamp),
};

export type CashField = { key: string; label: string; type: 'text' | 'number' | 'date' | 'select'; required: boolean; options: string[] };
export type CashCategory = { id: string; name: string; direction: 'IN' | 'OUT'; fields: CashField[]; archived: boolean; sortOrder: number; entryCount: number; fundKey?: string | null };
export type CashEntry = { id: string; number: string; categoryId: string; category: { name: string }; direction: 'IN' | 'OUT'; amount: number; date: string; label: string; paymentMethod: string;
  details: { key: string; label: string; value: string }[]; createdByName: string; createdAt: string; cancelledAt: string | null; cancellationReason: string | null; cancelledByName: string | null;
  editedAt: string | null; editedByName: string | null; editCount: number; fundKey?: string | null };
export type CashQuery = { from?: string; to?: string; categoryId?: string; direction?: string; search?: string; includeCancelled?: string };
type CashEntryInput = { categoryId: string; amount: number; date: string; label?: string; paymentMethod: string; values: Record<string, string>; fundKey?: string | null };

/** Expenses and other money in or out (a register apart from family payments and cash closings). */
// Data kept elsewhere (Excel lists, another software): checked line by line, imported through the school's own rules.
export type ImportKindInfo = { kind: string; label: string; description: string; fields: Array<{ key: string; label: string; required?: boolean; hint?: string }> };
export type ImportFile = { headers: string[]; rows: string[][]; firstLine: number; suggestions: Record<string, Record<string, number | null>> };
export type ImportCheck = { rows: Array<{ line: number; status: 'ok' | 'skip' | 'error'; messages: string[]; summary: string }>; counts: { total: number; ok: number; skip: number; error: number } };
export type ImportRun = { done: number; skipped: number; failed: number; results: Array<{ line: number; status: 'done' | 'skip' | 'error'; message: string }>; extra: Array<{ name: string; username: string; phone?: string; password: string }> };
type ImportBody = { rows: Record<string, string>[]; firstLine: number; options?: { createInvoices?: boolean } };
export const externalImportApi = {
  kinds: () => api.get('/external-import/kinds').then(r => r.data as ImportKindInfo[]),
  read: (file: File) => { const form = new FormData(); form.append('file', file); return api.post('/external-import/read', form).then(r => r.data as ImportFile); },
  check: (kind: string, body: ImportBody) => api.post(`/external-import/${kind}/check`, body, { timeout: 300000 }).then(r => r.data as ImportCheck),
  run: (kind: string, body: ImportBody) => api.post(`/external-import/${kind}/run`, body, { timeout: 900000 }).then(r => r.data as ImportRun),
};

export const islamicApi = {
  today: () => api.get('/islamic/today').then((r) => r.data),
  prayerTimes: (month?: string) => api.get('/islamic/prayer-times', { params: { month } }).then((r) => r.data),
  events: (academicYearId?: string) => api.get('/islamic/events', { params: { academicYearId } }).then((r) => r.data),
  setAdjustment: (adjustment: number) => api.put('/islamic/hijri-adjustment', { adjustment }).then((r) => r.data),
};
export const quranApi = {
  surahs: () => api.get('/quran/surahs').then((r) => r.data),
  index: () => api.get('/quran/index').then((r) => r.data),
  page: (page: number) => api.get(`/quran/pages/${page}`).then((r) => r.data),
};
export const quranCirclesApi = {
  list: () => api.get('/quran-circles').then((r) => r.data as any[]),
  create: (name: string) => api.post('/quran-circles', { name }).then((r) => r.data),
  update: (id: string, data: { name?: string; active?: boolean }) => api.patch(`/quran-circles/${id}`, data).then((r) => r.data),
  assignPupils: (circleId: string | null, studentIds: string[]) => api.put('/quran-circles/pupils', { circleId, studentIds }).then((r) => r.data),
  oustaz: () => api.get('/quran-circles/oustaz').then((r) => r.data as { id: string; name: string; username: string; circleIds: string[] }[]),
  assignOustaz: (userId: string, circleIds: string[]) => api.put(`/quran-circles/oustaz/${userId}`, { circleIds }).then((r) => r.data),
};
export const apeApi = {
  summary: (academicYearId?: string) => api.get('/ape', { params: { academicYearId } }).then((r) => r.data),
  createEntry: (data: { direction: 'IN' | 'OUT'; label: string; amount: number; date: string; paymentMethod: string; note?: string }) => api.post('/ape/entries', data).then((r) => r.data),
  cancelEntry: (id: string, reason: string) => api.post(`/ape/entries/${id}/cancel`, { reason }).then((r) => r.data),
  export: (academicYearId?: string) => api.get('/ape/export', { params: { academicYearId }, responseType: 'blob' }).then((r) => r.data as Blob),
};

export const boardingApi = {
  overview: () => api.get('/boarding/overview').then((r) => r.data),
  boarders: (search?: string) => api.get('/boarding/boarders', { params: { search } }).then((r) => r.data),
  setBoarders: (studentIds: string[], isBoarder: boolean) => api.put('/boarding/boarders/batch', { studentIds, isBoarder }).then((r) => r.data),
  rooms: () => api.get('/boarding/rooms').then((r) => r.data),
  createRoom: (data: any) => api.post('/boarding/rooms', data).then((r) => r.data),
  updateRoom: (id: string, data: any) => api.patch(`/boarding/rooms/${id}`, data).then((r) => r.data),
  deleteRoom: (id: string) => api.delete(`/boarding/rooms/${id}`).then((r) => r.data),
  addBed: (roomId: string, label: string) => api.post(`/boarding/rooms/${roomId}/beds`, { label }).then((r) => r.data),
  deleteBed: (id: string) => api.delete(`/boarding/beds/${id}`).then((r) => r.data),
  assignBed: (bedId: string, studentId: string | null) => api.put(`/boarding/beds/${bedId}/student`, { studentId }).then((r) => r.data),
  rollCall: (date: string) => api.get('/boarding/roll-call', { params: { date } }).then((r) => r.data),
  saveRollCall: (date: string, records: { studentId: string; status: string; notes?: string }[]) => api.post('/boarding/roll-call', { date, records }).then((r) => r.data),
  leaves: (params?: { open?: string; studentId?: string }) => api.get('/boarding/leaves', { params }).then((r) => r.data),
  createLeave: (data: any) => api.post('/boarding/leaves', data).then((r) => r.data),
  returnLeave: (id: string) => api.post(`/boarding/leaves/${id}/return`, {}).then((r) => r.data),
  visits: () => api.get('/boarding/visits').then((r) => r.data),
  createVisit: (data: any) => api.post('/boarding/visits', data).then((r) => r.data),
  health: () => api.get('/boarding/health').then((r) => r.data),
  createHealth: (data: any) => api.post('/boarding/health', data).then((r) => r.data),
  pocketMoney: (studentId: string) => api.get(`/boarding/pocket-money/${studentId}`).then((r) => r.data),
  recordPocketMoney: (data: { studentId: string; kind: 'DEPOSIT' | 'WITHDRAWAL'; amount: number; label: string }) => api.post('/boarding/pocket-money', data).then((r) => r.data),
  cancelPocketMoney: (id: string, reason: string) => api.post(`/boarding/pocket-money/${id}/cancel`, { reason }).then((r) => r.data),
};

export const quranMemorizationApi = {
  overview: (params?: { classroomId?: string; quranCircleId?: string }) => api.get('/quran-memorization', { params }).then((r) => r.data),
  student: (id: string) => api.get(`/quran-memorization/students/${id}`).then((r) => r.data),
  setLevel: (id: string, quranLevel: string) => api.put(`/quran-memorization/students/${id}/level`, { quranLevel }).then((r) => r.data),
  setSurah: (id: string, surah: number, data: { status: string | null; appreciation?: string | null; comment?: string | null; recitedAt?: string | null }) =>
    api.put(`/quran-memorization/students/${id}/surahs/${surah}`, data).then((r) => r.data),
};
export const preschoolApi = {
  pupils: (params: { classroomId?: string; section?: string } = {}) => api.get('/preschool/pupils', { params }).then((r) => r.data),
  board: (date?: string, classroomId?: string) => api.get('/preschool/pickups/board', { params: { date, classroomId } }).then((r) => r.data),
  logPickup: (data: { studentId: string; pickupPersonId?: string; parent?: boolean; personName?: string; relation?: string; note?: string }) => api.post('/preschool/pickups', data).then((r) => r.data),
  persons: (studentId: string) => api.get(`/preschool/pickup-persons/${studentId}`).then((r) => r.data),
  createPerson: (data: any) => api.post('/preschool/pickup-persons', data).then((r) => r.data),
  updatePerson: (id: string, data: any) => api.patch(`/preschool/pickup-persons/${id}`, data).then((r) => r.data),
  diary: (date: string, classroomId?: string) => api.get('/preschool/diary', { params: { date, classroomId } }).then((r) => r.data),
  saveDiary: (date: string, entries: any[]) => api.put('/preschool/diary', { date, entries }).then((r) => r.data),
  forParent: () => api.get('/preschool/parent').then((r) => r.data),
  updateHealth: (studentId: string, data: any) => api.put(`/preschool/health/${studentId}`, data).then((r) => r.data),
  healthLogs: (studentId?: string) => api.get('/preschool/health-logs', { params: { studentId } }).then((r) => r.data),
  createHealthLog: (data: any) => api.post('/preschool/health-logs', data).then((r) => r.data),
};
export type BackupList = { backups: Array<{ id: string; source: 'server' | 'copy'; label: string; date: string; size: number }>; serverAvailable: boolean; keepCopies: number; busy: string | null };
export const backupsApi = {
  list: () => api.get('/backups').then(r => r.data as BackupList),
  createCopy: () => api.post('/backups/copies', undefined, { timeout: 900000 }).then(r => r.data as { id: string }),
  download: (id: string) => api.get('/backups/download', { params: { id }, responseType: 'blob', timeout: 900000 }).then(r => r.data as Blob),
};

export const cashbookApi = {
  categories: () => api.get<CashCategory[]>('/cashbook/categories').then((r) => r.data),
  createCategory: (data: Partial<CashCategory>) => api.post<CashCategory>('/cashbook/categories', data).then((r) => r.data),
  updateCategory: (id: string, data: Partial<CashCategory>) => api.patch<CashCategory>(`/cashbook/categories/${id}`, data).then((r) => r.data),
  entries: (params: CashQuery) => api.get<{ entries: CashEntry[]; totals: { income: number; expense: number; net: number; count: number }; byCategory: { categoryId: string; name: string; direction: string; total: number; count: number }[] }>('/cashbook/entries', { params }).then((r) => r.data),
  createEntry: (data: CashEntryInput) => api.post<CashEntry>('/cashbook/entries', data).then((r) => r.data),
  updateEntry: (id: string, data: CashEntryInput) => api.patch<CashEntry>(`/cashbook/entries/${id}`, data).then((r) => r.data),
  cancelEntry: (id: string, reason: string) => api.post<CashEntry>(`/cashbook/entries/${id}/cancel`, { reason }).then((r) => r.data),
  export: (params: CashQuery) => api.get('/cashbook/export', { params, responseType: 'blob' }).then((r) => r.data as Blob),
};

/** Pots of the monthly report (same keys as backend/src/monthly-report/funds.ts). */
export const FUND_OPTIONS: { key: string; label: string }[] = [
  { key: 'MENSUALITES', label: 'Mensualités' }, { key: 'JOURNEE_CONTINUE', label: 'Journée continue' }, { key: 'INSCRIPTIONS', label: 'Inscriptions' },
  { key: 'HIFZ', label: 'Hifz (daara)' }, { key: 'KARATE', label: 'Karaté' }, { key: 'TRANSPORT', label: 'Transport' },
  { key: 'COURS_DU_SOIR', label: 'Cours du soir' }, { key: 'FOURNITURES', label: 'Fournitures' }, { key: 'AUTRES', label: 'Autres' },
];

export const monthlyReportApi = {
  meta: () => api.get('/monthly-report/meta').then((r) => r.data),
  report: (month: string, academicYearId?: string) => api.get('/monthly-report/report', { params: { month, academicYearId } }).then((r) => r.data),
  export: (month: string, academicYearId?: string) => api.get('/monthly-report/report/export', { params: { month, academicYearId }, responseType: 'blob' }).then((r) => r.data as Blob),
  close: (month: string, note?: string) => api.post(`/monthly-report/report/${month}/close`, { note }).then((r) => r.data),
  reopen: (month: string, reason: string) => api.post(`/monthly-report/report/${month}/reopen`, { reason }).then((r) => r.data),
  grid: (params: { academicYearId?: string; classroomId?: string; kind?: string }) => api.get('/monthly-report/grid', { params }).then((r) => r.data),
  advances: (academicYearId?: string) => api.get('/monthly-report/advances', { params: { academicYearId } }).then((r) => r.data),
  recordAdvance: (data: { studentId: string; month: string; amount: number; paymentMethod: string; paymentDate: string; reference?: string; clientRequestId?: string }) => api.post('/monthly-report/advances', data).then((r) => r.data),
  employees: () => api.get('/monthly-report/employees').then((r) => r.data),
  createEmployee: (data: any) => api.post('/monthly-report/employees', data).then((r) => r.data),
  importEmployees: (file: File, apply: boolean, startMonth: string) => { const form = new FormData(); form.append('file', file); return api.post('/monthly-report/employees/import', form, { params: { apply, startMonth } }).then((r) => r.data); },
  updateEmployee: (id: string, data: any) => api.patch(`/monthly-report/employees/${id}`, data).then((r) => r.data),
  addRate: (id: string, data: { fromMonth: string; amount: number; reason: string }) => api.post(`/monthly-report/employees/${id}/rates`, data).then((r) => r.data),
  payroll: (month: string) => api.get('/monthly-report/payroll', { params: { month } }).then((r) => r.data),
  paySalary: (data: { employeeId: string; month: string; amount: number; paidOn: string; paymentMethod: string; note?: string }) => api.post('/monthly-report/salary-payments', data).then((r) => r.data),
  cancelSalary: (id: string, reason: string) => api.post(`/monthly-report/salary-payments/${id}/cancel`, { reason }).then((r) => r.data),
};

export const financesApi = {
  missingTuition: (studentId: string) => api.get(`/finances/students/${studentId}/missing-tuition`).then(r => r.data),
  generateMissingTuition: (studentId: string, months: string[]) => api.post(`/finances/students/${studentId}/missing-tuition`, { months }).then(r => r.data),
  paymentHistory: (skip = 0, take = 30) => api.get('/finances/payments', { params: { skip, take } }).then(r => r.data as { items: any[]; nextSkip: number | null }),
  overview: (params?: any) => api.get('/finances/overview', { params }).then(r=>r.data),
  autoStatus: () => api.get('/finances/tuition/auto-status').then(r=>r.data),
  batchPreview: (data: any) => api.post('/finances/invoices/generate-batch-preview', data).then(r=>r.data),
  confirmHistory: (data: any) => api.post('/finances/tuition/confirm-history', data).then(r=>r.data),
  setPeriod: (id: string, data: any) => api.post(`/finances/invoices/${id}/period`, data).then(r=>r.data),
  historyReview: (academicYearId: string, filters?: any) => api.get('/finances/tuition/history-review', {params:{...filters,academicYearId}}).then(r=>r.data),
  activityInvoice: (data: any) => api.post('/finances/activities/invoices', data).then(r=>r.data),
  getStats: (academicYearId?: string) =>
    api.get('/finances/stats', { params: { academicYearId } }).then((r) => r.data),
  getInvoices: (params?: any) => api.get('/finances/invoices', { params }).then((r) => r.data),
  getInvoice: (id: string) => api.get(`/finances/invoices/${id}`).then((r) => r.data),
  createInvoice: (data: any) => api.post('/finances/invoices', data).then((r) => r.data),
  generateBatch: (data: any) => api.post('/finances/invoices/generate-batch', data).then((r) => r.data),
  correctPayment: (id: string, data: any) => api.post(`/finance-control/payments/${id}/correct`, data).then(r => r.data),
  correctionHistory: (id: string) => api.get(`/finance-control/invoices/${id}/corrections`).then(r => r.data),
  settleBatch: (data: any) => api.post('/finances/payments/settle-batch', data).then((r) => r.data),
  recordPayment: (data: any) => api.post('/finances/payments', data).then((r) => r.data),
  family: (parentId: string) => api.get(`/finances/families/${parentId}`).then((r) => r.data),
  payFamily: (parentId: string, data: any) => api.post(`/finances/families/${parentId}/pay`, data).then((r) => r.data),
  yearPreview: (studentId: string) => api.get(`/finances/students/${studentId}/pay-year`).then((r) => r.data),
  payYear: (studentId: string, data: any) => api.post(`/finances/students/${studentId}/pay-year`, data).then((r) => r.data),
  batchReceipt: (batchId: string) => api.get(`/finances/receipts/batch/${batchId}`).then((r) => r.data),
};

export const gradesApi = {
  getGrades: (params?: any) => api.get('/grades', { params }).then((r) => r.data),
  recordGrade: (data: any) => api.post('/grades', data).then((r) => r.data),
  recordBatch: (data: any) => api.post('/grades/batch', data).then((r) => r.data),
  lockState: (params: { classroomId?: string; arabicClassId?: string; term: string }) => api.get('/grades/lock', { params }).then((r) => r.data),
  setLock: (data: { classroomId?: string; arabicClassId?: string; term: string; locked: boolean }) => api.post('/grades/lock', data).then((r) => r.data),
  generateReportCard: (data: any) =>
    api.post('/grades/report-cards/generate', data).then((r) => r.data),
  generateClassReportCards: (data: any) =>
    api.post('/grades/report-cards/generate-class', data).then((r) => r.data),
  getReportCardDetails: (params: { studentId: string; classroomId?: string; arabicClassId?: string; term: string }) =>
    api.get('/grades/report-cards/details', { params }).then((r) => r.data),
  getClassReportCards: (params: { classroomId?: string; arabicClassId?: string; term: string }) =>
    api.get('/grades/report-cards/class', { params }).then((r) => r.data),
};

export const attendanceApi = {
  getSheet: (classroomId: string, date?: string) =>
    api.get(`/attendance/sheet/${classroomId}`, { params: { date } }).then((r) => r.data),
  saveSheet: (data: any) => api.post('/attendance/sheet', data).then((r) => r.data),
  getArabicSheet: (arabicClassId: string, date?: string) => api.get(`/attendance/arabic-sheet/${arabicClassId}`, { params: { date } }).then((r) => r.data),
  saveArabicSheet: (data: any) => api.post('/attendance/arabic-sheet', data).then((r) => r.data),
  getStats: (params?: any) => api.get('/attendance/stats', { params }).then((r) => r.data),
  getScanRoster: (classroomId: string, date?: string) =>
    api.get(`/attendance/scan/roster/${classroomId}`, { params: { date } }).then((r) => r.data),
  scanStudent: (data: { qrCode: string }) =>
    api.post('/attendance/scan', data).then((r) => r.data),
  finalizeScan: (data: { classroomId: string; date?: string }) =>
    api.post('/attendance/scan/finalize', data).then((r) => r.data),
  finalizeAllScans: (date?: string) => api.post('/attendance/scan/finalize-all', { date }).then((r) => r.data),
};

export default api;

export const refundsApi = {
  list: () => api.get('/refunds').then(r => r.data),
  payments: (id: string) => api.get(`/refunds/payments/${id}`).then(r => r.data),
  create: (data: any) => api.post('/refunds', data).then(r => r.data),
  departures: () => api.get('/refunds/departures').then(r => r.data),
  depart: (id: string, data: any) => api.post(`/refunds/departures/${id}`, data).then(r => r.data),
};

export const discountsApi = {
  list: (academicYearId?: string) => api.get('/discounts', { params: { academicYearId } }).then(r => r.data),
  create: (data: any) => api.post('/discounts', data).then(r => r.data),
  revoke: (id: string, data: { reason: string }) => api.post(`/discounts/${id}/revoke`, data).then(r => r.data),
};

export const suppliesApi = {
 articles: () => api.get('/finances/supplies/articles').then(r=>r.data),
 saveArticle: (data:any,id?:string) => (id?api.patch('/finances/supplies/articles/'+id,data):api.post('/finances/supplies/articles',data)).then(r=>r.data),
 sell: (data:any) => api.post('/finances/supplies/invoices',data).then(r=>r.data),
 overview: () => api.get('/finances/supplies/overview').then(r=>r.data),
};
