import { Timestamp } from 'firebase/firestore';
import { AccountStatus, AdminLevel, AdminType, UserRole } from '../lib/eduhubLogic';

export interface UserProfile {
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: AccountStatus;
  departmentId?: string;
  classId?: string;
  invitationId?: string;
  registerNumber?: string;
  teacherRecordId?: string;
  deactivatedReason?: string;
  deactivatedAt?: Timestamp;
  deactivatedByUid?: string;
  deactivatedByEmail?: string;
  reactivatedAt?: Timestamp;
  reactivatedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminRecord {
  uid: string;
  email: string;
  fullName: string;
  level: AdminLevel;
  adminType: AdminType;
  status: 'active' | 'revoked';
  appointedByUid: string;
  invitationId?: string;
  deactivatedReason?: string;
  deactivatedAt?: Timestamp;
  deactivatedByUid?: string;
  deactivatedByEmail?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminInvitation {
  id: string;
  officialEmail: string;
  fullName: string;
  level: 'college_admin';
  inviteCode: string;
  status: 'pending' | 'accepted' | 'revoked';
  claimedByUid?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  headName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AcademicClass {
  id: string;
  departmentId: string;
  name: string;
  section: string;
  semester: string;
  assignedTeacherUids: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  classId: string;
  teacherUid?: string;
  teacherName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TeacherRecord {
  id: string;
  uid?: string;
  employeeId: string;
  fullName: string;
  officialEmail: string;
  departmentId: string;
  assignedSubjects: string[];
  assignedClassIds: string[];
  status: 'invited' | 'active' | 'suspended' | 'revoked';
  verificationStatus?: 'pending' | 'approved' | 'rejected';
  verifiedByUid?: string;
  deactivatedReason?: string;
  deactivatedAt?: Timestamp;
  deactivatedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TeacherApplication {
  uid: string;
  fullName: string;
  officialEmail: string;
  employeeId: string;
  departmentId: string;
  requestedSubjects?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByUid?: string;
  reviewNotes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TeacherInvitation {
  id: string;
  teacherRecordId: string;
  officialEmail: string;
  fullName: string;
  employeeId: string;
  departmentId: string;
  inviteCode: string;
  status: 'pending' | 'accepted' | 'revoked';
  claimedByUid?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StudentRosterEntry {
  registerNumber: string;
  correctedRegisterNumber?: string;
  fullName: string;
  email: string;
  departmentId: string;
  classId: string;
  assignedTeacherId?: string;
  assignedTeacherUid?: string;
  assignedTeacherName?: string;
  status: 'authorized' | 'claimed' | 'suspended';
  claimedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StudentRecord {
  uid: string;
  registerNumber: string;
  fullName: string;
  email: string;
  departmentId: string;
  classId: string;
  assignedTeacherId?: string;
  assignedTeacherUid?: string;
  assignedTeacherName?: string;
  verificationStatus: 'pending' | 'verified' | 'rejected' | 'suspended';
  deactivatedReason?: string;
  deactivatedAt?: Timestamp;
  deactivatedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserDevice {
  uid: string;
  email: string;
  role: UserRole;
  deviceId: string;
  deviceLabel: string;
  platform?: string;
  browser?: string;
  status: 'active' | 'reset';
  registeredAt?: Timestamp;
  lastSeenAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DeviceLock {
  deviceId: string;
  boundUid: string;
  role: 'college_admin' | 'teacher' | 'student' | 'pending';
  lockedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserSession {
  id: string;
  uid: string;
  email: string;
  role: UserRole;
  deviceId: string;
  deviceLabel: string;
  platform?: string;
  browser?: string;
  status: 'active' | 'logged_out' | 'revoked';
  expiresAtMillis: number;
  revokedByUid?: string;
  revokeReason?: string;
  revokedAt?: Timestamp;
  createdAt?: Timestamp;
  lastActiveAt?: Timestamp;
}

export interface SystemSecuritySettings {
  id: string;
  enforceSingleDeviceForRegularUsers: boolean;
  sessionTimeoutMinutes: number;
  requireReauthForSensitiveActions: boolean;
  allowTeacherApplications: boolean;
  allowOpenStudentRegistration: boolean;
  updatedByUid: string;
  updatedByEmail?: string;
  updatedAt?: Timestamp;
}

export interface StudyMaterial {
  id: string;
  title: string;
  description?: string;
  subjectId: string;
  subjectName?: string;
  classId: string;
  fileName: string;
  fileUrl?: string;
  authorUid: string;
  authorName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  classId: string;
  priority: 'normal' | 'important';
  authorUid: string;
  authorName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Assignment {
  id: string;
  title: string;
  instructions: string;
  subjectId: string;
  subjectName?: string;
  classId: string;
  dueDate: string;
  submissionEnabled: boolean;
  authorUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AssignmentSubmission {
  studentUid: string;
  studentName: string;
  registerNumber: string;
  submissionText: string;
  attachmentUrl?: string;
  status: 'submitted' | 'reviewed';
  feedback?: string;
  submittedAt?: Timestamp;
}

export interface QuizQuestion {
  prompt: string;
  options: string[];
  correctIndex: number;
}

export interface Quiz {
  id: string;
  title: string;
  subjectId: string;
  subjectName?: string;
  classId: string;
  questions: QuizQuestion[];
  authorUid: string;
  createdAt?: Timestamp;
}

export interface QuizResult {
  id: string;
  quizId: string;
  quizTitle: string;
  classId: string;
  studentUid: string;
  studentName: string;
  teacherUid: string;
  score: number;
  totalQuestions: number;
  feedback?: string;
  completedAt?: Timestamp;
}

export interface AiConversation {
  id: string;
  studentUid: string;
  title: string;
  subjectTag?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: Timestamp;
}

export interface ResearchSession {
  id: string;
  ownerUid: string;
  query: string;
  interactionId?: string;
  status: 'in_progress' | 'completed' | 'failed';
  reportMarkdown?: string;
  errorMessage?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt?: Timestamp;
}
