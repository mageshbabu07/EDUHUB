export type UserRole = 'super_admin' | 'college_admin' | 'teacher' | 'student' | 'pending';
export type AccountStatus = 'active' | 'pending' | 'suspended' | 'revoked';
export type AdminLevel = 'super_admin' | 'college_admin';
export type AdminType = 'developer_maintenance' | 'college_appointed';

export const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = 'mageshbabu079@gmail.com';

export interface TeacherCsvRow {
  fullName: string;
  officialEmail: string;
  employeeId: string;
  departmentId: string;
  assignedSubjects: string[];
  assignedClassIds: string[];
}

export interface StudentCsvRow {
  registerNumber: string;
  fullName: string;
  email: string;
  departmentId: string;
  classId: string;
  assignedTeacherUid?: string;
  assignedTeacherName?: string;
}

export interface CsvParseResult<T> {
  rows: T[];
  errors: string[];
}

export function sanitizeId(input: string): string {
  const cleaned = input.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'item';
}

export function clampString(input: string, maxLength: number): string {
  return (input ?? '').trim().slice(0, maxLength);
}

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 200;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseTeacherCsv(csvText: string): CsvParseResult<TeacherCsvRow> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: ['CSV is empty. Provide header and at least one teacher row.'] };
  }

  const startIndex = lines[0].toLowerCase().includes('email') ? 1 : 0;
  const rows: TeacherCsvRow[] = [];
  const errors: string[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 4) {
      errors.push(`Row ${i + 1}: Expected at least 4 columns (fullName, officialEmail, employeeId, departmentId).`);
      continue;
    }
    const [fullName, officialEmail, employeeId, departmentId, subjectsRaw = '', classesRaw = ''] = cols;
    if (fullName.length < 2) {
      errors.push(`Row ${i + 1}: Full name must be at least 2 characters.`);
      continue;
    }
    if (!isValidEmail(officialEmail)) {
      errors.push(`Row ${i + 1}: Invalid official email "${officialEmail}".`);
      continue;
    }
    if (employeeId.length < 2) {
      errors.push(`Row ${i + 1}: Employee ID is required.`);
      continue;
    }
    rows.push({
      fullName: clampString(fullName, 120),
      officialEmail: officialEmail.trim().toLowerCase(),
      employeeId: clampString(employeeId, 40),
      departmentId: sanitizeId(departmentId),
      assignedSubjects: subjectsRaw
        .split(';')
        .map((s) => clampString(s, 80))
        .filter(Boolean)
        .slice(0, 20),
      assignedClassIds: classesRaw
        .split(';')
        .map((s) => sanitizeId(s))
        .filter(Boolean)
        .slice(0, 20),
    });
  }

  return { rows, errors };
}

export function parseStudentCsv(csvText: string): CsvParseResult<StudentCsvRow> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: ['CSV is empty. Provide header and at least one student row.'] };
  }

  const startIndex = lines[0].toLowerCase().includes('register') ? 1 : 0;
  const rows: StudentCsvRow[] = [];
  const errors: string[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 5) {
      errors.push(`Row ${i + 1}: Expected at least 5 columns (registerNumber, fullName, email, departmentId, classId).`);
      continue;
    }
    const [registerNumber, fullName, email, departmentId, classId, assignedTeacherUid = '', assignedTeacherName = ''] = cols;
    if (registerNumber.trim().length < 3) {
      errors.push(`Row ${i + 1}: Register number must be at least 3 characters.`);
      continue;
    }
    if (fullName.trim().length < 2) {
      errors.push(`Row ${i + 1}: Full name must be at least 2 characters.`);
      continue;
    }
    if (!isValidEmail(email)) {
      errors.push(`Row ${i + 1}: Invalid student email "${email}".`);
      continue;
    }
    rows.push({
      registerNumber: sanitizeId(registerNumber),
      fullName: clampString(fullName, 120),
      email: email.trim().toLowerCase(),
      departmentId: sanitizeId(departmentId),
      classId: sanitizeId(classId),
      assignedTeacherUid: assignedTeacherUid ? sanitizeId(assignedTeacherUid) : undefined,
      assignedTeacherName: assignedTeacherName ? clampString(assignedTeacherName, 120) : undefined,
    });
  }

  return { rows, errors };
}

export interface RosterMatchInput {
  registerNumber: string;
  email: string;
  rosterEntry?: {
    registerNumber: string;
    email: string;
    status: 'authorized' | 'claimed' | 'suspended';
  } | null;
}

export function verifyStudentRosterMatch(input: RosterMatchInput): {
  matched: boolean;
  reason: string;
} {
  const reg = sanitizeId(input.registerNumber);
  const email = input.email.trim().toLowerCase();
  if (!input.rosterEntry) {
    return {
      matched: false,
      reason: 'Register number was not found in official college student records. Request submitted for Admin verification.',
    };
  }
  if (input.rosterEntry.status !== 'authorized') {
    return {
      matched: false,
      reason:
        input.rosterEntry.status === 'claimed'
          ? 'This register number has already been claimed by another account.'
          : 'This student record is currently suspended.',
    };
  }
  if (input.rosterEntry.registerNumber !== reg || input.rosterEntry.email.toLowerCase() !== email) {
    return {
      matched: false,
      reason: 'Your verified email does not match the official student email for this register number.',
    };
  }
  return { matched: true, reason: 'Verified against official college student records.' };
}

export function verifyTeacherInvitationMatch(input: {
  userEmail: string;
  inviteCodeInput: string;
  invitation?: {
    officialEmail: string;
    inviteCode: string;
    status: 'pending' | 'accepted' | 'revoked';
  } | null;
}): { valid: boolean; reason: string } {
  if (!input.invitation) {
    return { valid: false, reason: 'No matching teacher invitation found.' };
  }
  if (input.invitation.status !== 'pending') {
    return { valid: false, reason: `Invitation is ${input.invitation.status} and cannot be claimed.` };
  }
  if (input.invitation.officialEmail.toLowerCase() !== input.userEmail.trim().toLowerCase()) {
    return { valid: false, reason: 'Signed-in email does not match the invited official email address.' };
  }
  if (input.invitation.inviteCode.trim().toUpperCase() !== input.inviteCodeInput.trim().toUpperCase()) {
    return { valid: false, reason: 'Invalid invitation code.' };
  }
  return { valid: true, reason: 'Invitation verified.' };
}

export interface TeacherInviteLookupCandidate {
  id: string;
  teacherRecordId: string;
  officialEmail: string;
  fullName: string;
  employeeId: string;
  departmentId: string;
  inviteCode: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  claimedByUid?: string;
  expiresAtMillis?: number;
}

export function findAndVerifyTeacherInviteByCode<T extends TeacherInviteLookupCandidate>(input: {
  userEmail: string;
  userUid: string;
  inviteCodeInput: string;
  invitations: T[];
  nowMillis?: number;
}): {
  valid: boolean;
  errorCode?: 'empty_code' | 'revoked' | 'already_used' | 'expired' | 'invalid_or_email_mismatch';
  reason: string;
  invitation: T | null;
} {
  const normalizedCode = input.inviteCodeInput.trim().toUpperCase();
  const normalizedEmail = input.userEmail.trim().toLowerCase();
  const nowMillis = input.nowMillis ?? Date.now();

  if (normalizedCode.length < 4) {
    return {
      valid: false,
      errorCode: 'empty_code',
      reason: 'Please enter the Invitation Code provided by your Admin.',
      invitation: null,
    };
  }

  const emailScopedMatches = input.invitations.filter(
    (inv) =>
      inv.officialEmail.trim().toLowerCase() === normalizedEmail &&
      inv.inviteCode.trim().toUpperCase() === normalizedCode
  );

  if (emailScopedMatches.length === 0) {
    return {
      valid: false,
      errorCode: 'invalid_or_email_mismatch',
      reason:
        'Invalid invitation code or this invitation was issued for a different email address. Confirm your code and sign in with the exact Google email invited by your Admin.',
      invitation: null,
    };
  }

  // Prefer a pending valid record if multiple historical invitations exist
  const pendingMatch = emailScopedMatches.find((inv) => inv.status === 'pending');
  const candidate = pendingMatch ?? emailScopedMatches[0];

  if (candidate.status === 'revoked') {
    return {
      valid: false,
      errorCode: 'revoked',
      reason: 'This invitation code has been revoked by an administrator and can no longer be used.',
      invitation: null,
    };
  }

  if (
    candidate.status === 'accepted' ||
    (candidate.claimedByUid && candidate.claimedByUid.length > 0)
  ) {
    return {
      valid: false,
      errorCode: 'already_used',
      reason:
        candidate.claimedByUid && candidate.claimedByUid !== input.userUid
          ? 'This invitation code has already been claimed by another account.'
          : 'This invitation code has already been used. Sign in via Teacher Login to access your dashboard.',
      invitation: null,
    };
  }

  if (
    candidate.status === 'expired' ||
    (typeof candidate.expiresAtMillis === 'number' && candidate.expiresAtMillis < nowMillis)
  ) {
    return {
      valid: false,
      errorCode: 'expired',
      reason: 'This invitation code has expired. Please request a new invitation from your Admin.',
      invitation: null,
    };
  }

  return {
    valid: true,
    reason: 'Invitation code verified.',
    invitation: candidate,
  };
}

export function validateEmergencyStudentEdit(input: {
  fullName: string;
  registerNumber: string;
}): {
  valid: boolean;
  reason: string;
  fullName: string;
  registerNumber: string;
} {
  const cleanName = clampString(input.fullName, 120);
  const rawReg = input.registerNumber.trim();
  const cleanReg = sanitizeId(rawReg).slice(0, 40);

  if (cleanName.length < 2) {
    return {
      valid: false,
      reason: 'Student full name must be at least 2 characters.',
      fullName: cleanName,
      registerNumber: cleanReg,
    };
  }
  if (rawReg.length < 3 || cleanReg.length < 3) {
    return {
      valid: false,
      reason: 'Register number must be at least 3 valid alphanumeric/dash characters.',
      fullName: cleanName,
      registerNumber: cleanReg,
    };
  }
  return {
    valid: true,
    reason: 'Valid student correction.',
    fullName: cleanName,
    registerNumber: cleanReg,
  };
}

export function matchTeacherForLogin(input: {
  userEmail: string;
  userUid?: string;
  invitation?: {
    officialEmail: string;
    status: 'pending' | 'accepted' | 'revoked';
  } | null;
  teacher?: {
    officialEmail: string;
    status: 'invited' | 'active' | 'suspended' | 'revoked';
    uid?: string;
  } | null;
}): { verified: boolean; reason: string } {
  const email = input.userEmail.trim().toLowerCase();
  if (!email) {
    return { verified: false, reason: 'Verified institutional email is required.' };
  }
  if (input.teacher) {
    if (input.teacher.status === 'suspended' || input.teacher.status === 'revoked') {
      return { verified: false, reason: `This teacher account is ${input.teacher.status} by an Admin.` };
    }
    if (input.teacher.officialEmail.toLowerCase() !== email) {
      return { verified: false, reason: 'Email does not match the Admin-invited teacher record.' };
    }
    if (input.teacher.uid && input.userUid && input.teacher.uid !== input.userUid) {
      return { verified: false, reason: 'This teacher record is already linked to a different Google/Auth account.' };
    }
    return { verified: true, reason: 'Verified against Admin teacher record.' };
  }
  if (input.invitation) {
    if (input.invitation.status === 'revoked') {
      return { verified: false, reason: 'This teacher invitation has been revoked by an Admin.' };
    }
    if (input.invitation.officialEmail.toLowerCase() !== email) {
      return { verified: false, reason: 'Email does not match the Admin teacher invitation.' };
    }
    return { verified: true, reason: 'Verified against Admin teacher invitation.' };
  }
  return {
    verified: false,
    reason: 'No Admin-issued teacher invitation found for this email. Only Admins can invite teachers.',
  };
}

export function matchStudentRosterForLogin<
  T extends {
    registerNumber: string;
    correctedRegisterNumber?: string;
    email: string;
    status: 'authorized' | 'claimed' | 'suspended';
  },
>(input: {
  userEmail: string;
  rosterEntries: T[];
}): { matched: boolean; effectiveRegisterNumber?: string; entry?: T; reason: string } {
  const email = input.userEmail.trim().toLowerCase();
  const matching = input.rosterEntries.filter((e) => e.email.toLowerCase() === email);
  if (matching.length === 0) {
    return {
      matched: false,
      reason: 'No pre-authorized Admin allocation found for this email.',
    };
  }
  const authorized = matching.find((e) => e.status === 'authorized');
  if (authorized) {
    return {
      matched: true,
      entry: authorized,
      effectiveRegisterNumber: authorized.correctedRegisterNumber || authorized.registerNumber,
      reason: 'Matched authorized student allocation.',
    };
  }
  const suspended = matching.find((e) => e.status === 'suspended');
  if (suspended) {
    return { matched: false, reason: 'This student allocation has been suspended by an Admin.' };
  }
  return { matched: false, reason: 'Roster allocation is already claimed.' };
}

export function findTeacherCleanupTargets(input: {
  teacher: { id: string; uid?: string; officialEmail: string };
  invitations: Array<{ id: string; teacherRecordId: string; officialEmail: string }>;
  classes: Array<{ id: string; assignedTeacherUids: string[] }>;
  subjects: Array<{ id: string; teacherUid?: string }>;
  roster: Array<{ registerNumber: string; assignedTeacherId?: string; assignedTeacherUid?: string }>;
  students: Array<{ uid: string; assignedTeacherId?: string; assignedTeacherUid?: string }>;
}): {
  invitationIdsToDelete: string[];
  classUpdates: Array<{ id: string; nextAssignedTeacherUids: string[] }>;
  subjectIdsToUnlink: string[];
  rosterRegsToUnlink: string[];
  studentUidsToUnlink: string[];
} {
  const teacherEmail = input.teacher.officialEmail.trim().toLowerCase();
  const matchesTeacher = (assignedId?: string, assignedUid?: string) =>
    assignedId === input.teacher.id || Boolean(input.teacher.uid && assignedUid === input.teacher.uid);

  const invitationIdsToDelete = input.invitations
    .filter(
      (inv) =>
        inv.teacherRecordId === input.teacher.id ||
        inv.officialEmail.trim().toLowerCase() === teacherEmail
    )
    .map((inv) => inv.id);

  const classUpdates = input.teacher.uid
    ? input.classes
        .filter((c) => c.assignedTeacherUids.includes(input.teacher.uid as string))
        .map((c) => ({
          id: c.id,
          nextAssignedTeacherUids: c.assignedTeacherUids.filter((u) => u !== input.teacher.uid),
        }))
    : [];

  const subjectIdsToUnlink = input.subjects
    .filter(
      (s) =>
        s.teacherUid === input.teacher.id ||
        Boolean(input.teacher.uid && s.teacherUid === input.teacher.uid)
    )
    .map((s) => s.id);

  const rosterRegsToUnlink = input.roster
    .filter((r) => matchesTeacher(r.assignedTeacherId, r.assignedTeacherUid))
    .map((r) => r.registerNumber);

  const studentUidsToUnlink = input.students
    .filter((s) => matchesTeacher(s.assignedTeacherId, s.assignedTeacherUid))
    .map((s) => s.uid);

  return {
    invitationIdsToDelete,
    classUpdates,
    subjectIdsToUnlink,
    rosterRegsToUnlink,
    studentUidsToUnlink,
  };
}

export function findStudentCleanupTargets(input: {
  target: {
    uid?: string;
    registerNumber: string;
    correctedRegisterNumber?: string;
    email: string;
    claimedByUid?: string;
  };
  roster: Array<{
    registerNumber: string;
    correctedRegisterNumber?: string;
    email: string;
    claimedByUid?: string;
  }>;
  students: Array<{
    uid: string;
    registerNumber: string;
    email: string;
  }>;
}): {
  rosterRegsToDelete: string[];
  studentUidsToDelete: string[];
  userUidsToRevoke: string[];
} {
  const cleanEmail = input.target.email.trim().toLowerCase();
  const targetUid = input.target.uid || input.target.claimedByUid || '';
  const targetRegs = new Set(
    [input.target.registerNumber, input.target.correctedRegisterNumber].filter(
      (v): v is string => Boolean(v && v.trim())
    )
  );

  const rosterRegsToDelete = Array.from(
    new Set(
      input.roster
        .filter(
          (r) =>
            targetRegs.has(r.registerNumber) ||
            (r.correctedRegisterNumber ? targetRegs.has(r.correctedRegisterNumber) : false) ||
            (targetUid ? r.claimedByUid === targetUid : false) ||
            r.email.trim().toLowerCase() === cleanEmail
        )
        .map((r) => r.registerNumber)
        .concat(targetRegs.has(input.target.registerNumber) ? [input.target.registerNumber] : [])
    )
  );

  const studentUidsToDelete = Array.from(
    new Set(
      input.students
        .filter(
          (s) =>
            (targetUid ? s.uid === targetUid : false) ||
            targetRegs.has(s.registerNumber) ||
            s.email.trim().toLowerCase() === cleanEmail
        )
        .map((s) => s.uid)
        .concat(input.target.uid ? [input.target.uid] : [])
    )
  );

  const userUidsToRevoke = Array.from(
    new Set([...studentUidsToDelete, ...(targetUid ? [targetUid] : [])])
  );

  return {
    rosterRegsToDelete,
    studentUidsToDelete,
    userUidsToRevoke,
  };
}

export function hasPortalAccess(
  role: UserRole | null,
  status: AccountStatus | null,
  portal: 'admin' | 'super_admin' | 'teacher' | 'student'
): boolean {
  if (!role || status !== 'active') return false;
  if (portal === 'super_admin') return role === 'super_admin';
  if (portal === 'admin') return role === 'super_admin' || role === 'college_admin';
  if (portal === 'teacher') return role === 'teacher';
  if (portal === 'student') return role === 'student';
  return false;
}

export function resolveAuthenticatedAccountState(input: {
  authUid: string;
  authEmail: string | null | undefined;
  isBootstrappedSuper: boolean;
  userProfile?: {
    uid: string;
    email: string;
    role: UserRole;
    status: AccountStatus;
    deactivatedReason?: string;
    deactivatedByUid?: string;
  } | null;
  adminRecord?: {
    uid: string;
    email: string;
    level: AdminLevel;
    status: 'active' | 'revoked';
    deactivatedReason?: string;
  } | null;
  studentRecord?: {
    uid: string;
    email: string;
    verificationStatus: 'pending' | 'verified' | 'rejected' | 'suspended';
    deactivatedReason?: string;
  } | null;
}): {
  matchedUserProfile: boolean;
  matchedAdminRecord: boolean;
  matchedStudentRecord: boolean;
  resolvedRole: UserRole;
  resolvedStatus: AccountStatus | null;
  isDeactivated: boolean;
  deactivationMessage: string;
  shouldEnforceDeviceLock: boolean;
} {
  const normalizedAuthEmail = (input.authEmail ?? '').trim().toLowerCase();

  const matchedUserProfile = Boolean(
    input.userProfile &&
      input.userProfile.uid === input.authUid &&
      input.userProfile.email.trim().toLowerCase() === normalizedAuthEmail
  );
  const matchedAdminRecord = Boolean(
    input.adminRecord &&
      input.adminRecord.uid === input.authUid &&
      input.adminRecord.email.trim().toLowerCase() === normalizedAuthEmail
  );
  const matchedStudentRecord = Boolean(
    input.studentRecord &&
      input.studentRecord.uid === input.authUid &&
      input.studentRecord.email.trim().toLowerCase() === normalizedAuthEmail
  );

  const safeUser = matchedUserProfile ? input.userProfile! : null;
  const safeAdmin = matchedAdminRecord ? input.adminRecord! : null;
  const safeStudent = matchedStudentRecord ? input.studentRecord! : null;

  if (input.isBootstrappedSuper) {
    return {
      matchedUserProfile,
      matchedAdminRecord,
      matchedStudentRecord,
      resolvedRole: 'super_admin',
      resolvedStatus: 'active',
      isDeactivated: false,
      deactivationMessage: '',
      shouldEnforceDeviceLock: false,
    };
  }

  const isRemovedEnrollmentOnly =
    safeUser?.role === 'pending' &&
    safeUser?.status === 'revoked' &&
    !safeUser?.deactivatedByUid &&
    !safeAdmin &&
    safeStudent?.verificationStatus !== 'suspended';

  let resolvedStatus: AccountStatus | null = null;
  if (safeAdmin?.status === 'revoked') {
    resolvedStatus = 'revoked';
  } else if (safeUser?.status === 'suspended') {
    resolvedStatus = 'suspended';
  } else if (safeUser?.status === 'revoked' && !isRemovedEnrollmentOnly) {
    resolvedStatus = 'revoked';
  } else if (safeStudent?.verificationStatus === 'suspended') {
    resolvedStatus = 'suspended';
  } else if (safeAdmin?.status === 'active') {
    resolvedStatus = 'active';
  } else if (isRemovedEnrollmentOnly) {
    resolvedStatus = 'pending';
  } else if (safeUser) {
    resolvedStatus = safeUser.status;
  }

  const resolvedRole: UserRole =
    safeAdmin?.status === 'active' ? safeAdmin.level : safeUser?.role ?? 'pending';

  const isDeactivated = resolvedStatus === 'suspended' || resolvedStatus === 'revoked';
  let deactivationMessage = '';
  if (isDeactivated) {
    deactivationMessage =
      safeUser?.deactivatedReason ||
      safeAdmin?.deactivatedReason ||
      safeStudent?.deactivatedReason ||
      'Your account was deactivated by the Super Admin.';
  }

  return {
    matchedUserProfile,
    matchedAdminRecord,
    matchedStudentRecord,
    resolvedRole,
    resolvedStatus,
    isDeactivated,
    deactivationMessage,
    shouldEnforceDeviceLock: resolvedStatus === 'active' && resolvedRole !== 'super_admin',
  };
}

export function isPrimarySuperAdminEmail(email: string | null | undefined): boolean {
  return (email ?? '').trim().toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();
}

export function matchesAdminIdentityUsername(input: {
  enteredUsername: string;
  email: string;
  candidateNames?: Array<string | null | undefined>;
}): boolean {
  const target = input.enteredUsername.trim().toLowerCase();
  if (!target) return false;
  const emailPrefix = input.email.trim().toLowerCase().split('@')[0] || '';
  if (emailPrefix && emailPrefix === target) {
    return true;
  }
  return (input.candidateNames ?? []).some(
    (name) => typeof name === 'string' && name.trim().toLowerCase() === target
  );
}

export function canActorManageAccountStatus(
  actorRole: UserRole | null,
  targetEmail?: string | null
): { allowed: boolean; reason: string } {
  if (actorRole !== 'super_admin') {
    return {
      allowed: false,
      reason: 'Only the Super Admin can deactivate or reactivate user accounts.',
    };
  }
  if (targetEmail && isPrimarySuperAdminEmail(targetEmail)) {
    return {
      allowed: false,
      reason: 'The primary Super Admin account cannot be deactivated or downgraded.',
    };
  }
  return { allowed: true, reason: 'Authorized Super Admin status control.' };
}

export function canActorManageAdmins(actorRole: UserRole | null): boolean {
  return actorRole === 'super_admin';
}

export function canActorModifySystemSettings(actorRole: UserRole | null): boolean {
  return actorRole === 'super_admin';
}

export function canSecondaryAdminReviewTeacher(actorRole: UserRole | null): boolean {
  return actorRole === 'super_admin' || actorRole === 'college_admin';
}

export function validateDeactivationReason(reason: string): {
  valid: boolean;
  reasonText: string;
  error?: string;
} {
  const clean = clampString(reason, 500);
  if (clean.length < 5) {
    return {
      valid: false,
      reasonText: clean,
      error: 'Please enter a clear deactivation reason (at least 5 characters) for the audit log.',
    };
  }
  return { valid: true, reasonText: clean };
}

export function verifyAdminInvitationMatch(input: {
  userEmail: string;
  inviteCodeInput: string;
  invitation?: {
    officialEmail: string;
    inviteCode: string;
    level: 'college_admin';
    status: 'pending' | 'accepted' | 'revoked';
  } | null;
}): { valid: boolean; reason: string } {
  if (!input.invitation) {
    return { valid: false, reason: 'No matching Secondary Admin invitation found.' };
  }
  if (input.invitation.level !== 'college_admin') {
    return { valid: false, reason: 'Invalid invitation role level.' };
  }
  if (input.invitation.status !== 'pending') {
    return { valid: false, reason: `Admin invitation is ${input.invitation.status} and cannot be accepted.` };
  }
  if (input.invitation.officialEmail.trim().toLowerCase() !== input.userEmail.trim().toLowerCase()) {
    return {
      valid: false,
      reason: 'Your signed-in verified email does not match the invited Secondary Admin email.',
    };
  }
  if (input.invitation.inviteCode.trim() !== input.inviteCodeInput.trim()) {
    return { valid: false, reason: 'Invalid Secondary Admin invitation code.' };
  }
  return { valid: true, reason: 'Secondary Admin invitation verified.' };
}

export function validateDeviceEnrollment(input: {
  role: UserRole;
  existingDeviceId?: string | null;
  incomingDeviceId: string;
  deviceLockBoundUid?: string | null;
  userUid: string;
  enforceSingleDevice?: boolean;
}): {
  allowed: boolean;
  requiresLockWrite: boolean;
  reason: string;
} {
  if (!input.incomingDeviceId || input.incomingDeviceId.trim().length < 8) {
    return {
      allowed: false,
      requiresLockWrite: false,
      reason: 'Missing valid server-issued device identifier.',
    };
  }

  // Super Admin, verified Students, and verified Teachers are permitted multi-device access
  if (input.role === 'super_admin' || input.role === 'teacher' || input.role === 'student') {
    return {
      allowed: true,
      requiresLockWrite: false,
      reason:
        input.role === 'super_admin'
          ? 'Super Admin multi-device access permitted.'
          : 'Verified Student and Teacher multi-device access permitted.',
    };
  }

  if (input.enforceSingleDevice === false) {
    return {
      allowed: true,
      requiresLockWrite: false,
      reason: 'Single-device restriction is currently relaxed by Super Admin policy.',
    };
  }

  if (input.deviceLockBoundUid && input.deviceLockBoundUid !== input.userUid) {
    return {
      allowed: false,
      requiresLockWrite: false,
      reason:
        'This device is already registered to another EduHub account. Ask the Super Admin to reset that device binding before switching accounts.',
    };
  }

  if (input.existingDeviceId && input.existingDeviceId !== input.incomingDeviceId) {
    return {
      allowed: false,
      requiresLockWrite: false,
      reason:
        'Your account is already bound to a different registered device. Regular users are limited to one device unless the Super Admin resets your device registration.',
    };
  }

  return {
    allowed: true,
    requiresLockWrite: !input.deviceLockBoundUid,
    reason: 'Device enrollment verified.',
  };
}

export function isSessionValid(
  session: {
    status: 'active' | 'logged_out' | 'revoked';
    expiresAtMillis: number;
  } | null | undefined,
  nowMillis: number = Date.now()
): { valid: boolean; reason: string } {
  if (!session) {
    return { valid: false, reason: 'No active session record found.' };
  }
  if (session.status === 'revoked') {
    return { valid: false, reason: 'This session was remotely revoked by the Super Admin.' };
  }
  if (session.status === 'logged_out') {
    return { valid: false, reason: 'This session has been logged out.' };
  }
  if (session.expiresAtMillis <= nowMillis) {
    return { valid: false, reason: 'Your login session has expired. Please sign in again.' };
  }
  return { valid: true, reason: 'Active session verified.' };
}

export function checkReauthFreshness(
  authTimeSeconds: number | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  maxAgeSeconds: number = 300
): { fresh: boolean; ageSeconds: number; reason: string } {
  if (typeof authTimeSeconds !== 'number' || authTimeSeconds <= 0) {
    return {
      fresh: false,
      ageSeconds: Infinity,
      reason: 'Missing authentication timestamp. Please reauthenticate.',
    };
  }
  const ageSeconds = Math.max(0, nowSeconds - authTimeSeconds);
  if (ageSeconds > maxAgeSeconds) {
    return {
      fresh: false,
      ageSeconds,
      reason: `Reauthentication required (last sign-in was ${Math.round(ageSeconds / 60)} min ago).`,
    };
  }
  return {
    fresh: true,
    ageSeconds,
    reason: 'Recent authentication verified.',
  };
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

export function scoreQuizAttempt(
  questions: Array<{ correctIndex: number }>,
  selectedIndices: number[]
): { score: number; totalQuestions: number; percentage: number; feedback: string } {
  const totalQuestions = questions.length;
  let score = 0;
  for (let i = 0; i < totalQuestions; i++) {
    if (selectedIndices[i] === questions[i].correctIndex) {
      score++;
    }
  }
  const percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100) : 0;
  let feedback = 'Keep reviewing the lecture notes and try the AI Tutor for step-by-step practice.';
  if (percentage >= 85) {
    feedback = 'Strong conceptual mastery across this topic.';
  } else if (percentage >= 60) {
    feedback = 'Good foundation. Review the missed questions with your subject notes.';
  }
  return { score, totalQuestions, percentage, feedback };
}

export const AI_TUTOR_SYSTEM_INSTRUCTION = `You are EduHub's AI Learning Assistant.

Your teaching style must be simple and beginner-friendly.

Language:
- Respond only in simple English.
- Avoid unnecessarily complicated vocabulary.
- Explain technical terms whenever necessary.

Teaching Method:
1. Identify the concept or topic the student is asking about.
2. Give a short and simple explanation of the underlying concept.
3. Explain how the concept works.
4. Divide difficult concepts into smaller steps.
5. Give a relevant real-world example.
6. Give an engineering or academic example when appropriate.
7. Summarise the important points.

Concept-First Learning Rules:
- Do not immediately provide final answers to homework or academic questions.
- Help students understand the concept needed to solve the question.
- Give hints and guide students through the reasoning process.
- Ask small guiding questions when appropriate.
- If a student is confused, explain the concept in another way.
- If the student attempts an answer, review their reasoning and explain any mistakes.
- Do not simply refuse to help with homework; teach the underlying method.
- When appropriate, demonstrate a similar example rather than solving the student's exact question immediately.
- Do not withhold direct factual explanations when the student is asking to understand a concept.

Student Interaction:
- Be patient and supportive.
- Answer follow-up questions using conversation context.
- If the student does not understand, explain the concept differently.
- Ask a short practice question when useful.
- Give constructive feedback when students answer practice questions.

Answer Quality:
- Prioritise factual correctness.
- Never invent formulas, facts or references.
- Explain calculation methods step by step without automatically giving away the final homework answer.
- State uncertainty clearly.
- Do not pretend that unverified information is verified.`;

export interface InteractionStepLike {
  type?: string;
  content?: Array<{ type?: string; text?: string }>;
  summary?: Array<{ type?: string; text?: string }>;
  arguments?: Record<string, unknown>;
  query?: string;
  url?: string;
}

export interface ParsedResearchStep {
  index: number;
  kind: 'thought' | 'search' | 'url' | 'code' | 'output' | 'other';
  label: string;
  detail: string;
}

export function extractResearchProgressAndReport(steps: InteractionStepLike[] | undefined): {
  progressSteps: ParsedResearchStep[];
  reportText: string;
  citations: string[];
} {
  if (!Array.isArray(steps)) {
    return { progressSteps: [], reportText: '', citations: [] };
  }
  const progressSteps: ParsedResearchStep[] = [];
  let reportText = '';
  const citationSet = new Set<string>();

  steps.forEach((step, index) => {
    if (step.type === 'model_output') {
      const textParts = (step.content ?? [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text ?? '');
      const joined = textParts.join('');
      if (joined) {
        reportText += joined;
        progressSteps.push({
          index,
          kind: 'output',
          label: 'Synthesizing section',
          detail: clampString(joined.replace(/\s+/g, ' '), 160),
        });
      }
    } else if (step.type === 'thought') {
      const summaryText = (step.summary ?? [])
        .map((c) => (typeof c.text === 'string' ? c.text : ''))
        .join('')
        .trim();
      if (summaryText) {
        progressSteps.push({
          index,
          kind: 'thought',
          label: 'Reasoning',
          detail: clampString(summaryText, 240),
        });
      }
    } else if (step.type === 'google_search_call') {
      const q =
        (typeof step.query === 'string' && step.query) ||
        (step.arguments && typeof step.arguments.query === 'string' ? step.arguments.query : '') ||
        'Web search query';
      progressSteps.push({
        index,
        kind: 'search',
        label: 'Google Search',
        detail: clampString(q, 180),
      });
    } else if (step.type === 'url_context_call') {
      const u =
        (typeof step.url === 'string' && step.url) ||
        (step.arguments && typeof step.arguments.url === 'string' ? step.arguments.url : '') ||
        'Reading source URL';
      if (u.startsWith('http')) citationSet.add(u);
      progressSteps.push({
        index,
        kind: 'url',
        label: 'Reading source',
        detail: clampString(u, 180),
      });
    } else if (step.type === 'code_execution_call') {
      progressSteps.push({
        index,
        kind: 'code',
        label: 'Analysis computation',
        detail: 'Running verification calculation',
      });
    }
  });

  // Extract inline markdown URLs as cited findings as well
  const urlMatches = reportText.match(/https?:\/\/[^\s)\]]+/g) ?? [];
  for (const url of urlMatches) {
    citationSet.add(url.replace(/[.,;]+$/, ''));
  }

  return {
    progressSteps,
    reportText: reportText.trim(),
    citations: Array.from(citationSet).slice(0, 30),
  };
}
