import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTeacherCsv,
  parseStudentCsv,
  verifyStudentRosterMatch,
  verifyTeacherInvitationMatch,
  findAndVerifyTeacherInviteByCode,
  validateEmergencyStudentEdit,
  matchTeacherForLogin,
  matchStudentRosterForLogin,
  findTeacherCleanupTargets,
  findStudentCleanupTargets,
  hasPortalAccess,
  isPrimarySuperAdminEmail,
  canActorManageAccountStatus,
  canActorManageAdmins,
  canActorModifySystemSettings,
  canSecondaryAdminReviewTeacher,
  validateDeactivationReason,
  verifyAdminInvitationMatch,
  validateDeviceEnrollment,
  matchesAdminIdentityUsername,
  isSessionValid,
  checkReauthFreshness,
  parseCookieHeader,
  scoreQuizAttempt,
  extractResearchProgressAndReport,
  resolveAuthenticatedAccountState,
} from './eduhubLogic';

test('parseTeacherCsv parses valid rows and flags invalid rows without dropping validation', () => {
  const csv = [
    'fullName,officialEmail,employeeId,departmentId,assignedSubjects,assignedClassIds',
    'Dr. Priya Nair,priya.nair@college.edu,EMP101,dept_cse,CS301;CS302,class_cse_3a',
    'X,bad-email,E,dept_cse',
  ].join('\n');

  const res = parseTeacherCsv(csv);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].officialEmail, 'priya.nair@college.edu');
  assert.deepEqual(res.rows[0].assignedSubjects, ['CS301', 'CS302']);
  assert.equal(res.errors.length, 1);
});

test('parseStudentCsv parses valid rows and rejects malformed emails', () => {
  const csv = [
    'registerNumber,fullName,email,departmentId,classId,assignedTeacherUid,assignedTeacherName',
    'REG2026001,Arjun Kumar,arjun@student.edu,dept_cse,class_cse_3a,t_1,Dr. Priya Nair',
    'REG2026002,Meera,notanemail,dept_cse,class_cse_3a',
  ].join('\n');

  const res = parseStudentCsv(csv);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].registerNumber, 'REG2026001');
  assert.equal(res.errors.length, 1);
});

test('verifyStudentRosterMatch enforces exact email and authorized status', () => {
  const ok = verifyStudentRosterMatch({
    registerNumber: 'REG2026001',
    email: 'ARJUN@student.edu',
    rosterEntry: { registerNumber: 'REG2026001', email: 'arjun@student.edu', status: 'authorized' },
  });
  assert.equal(ok.matched, true);

  const mismatch = verifyStudentRosterMatch({
    registerNumber: 'REG2026001',
    email: 'intruder@student.edu',
    rosterEntry: { registerNumber: 'REG2026001', email: 'arjun@student.edu', status: 'authorized' },
  });
  assert.equal(mismatch.matched, false);

  const alreadyClaimed = verifyStudentRosterMatch({
    registerNumber: 'REG2026001',
    email: 'arjun@student.edu',
    rosterEntry: { registerNumber: 'REG2026001', email: 'arjun@student.edu', status: 'claimed' },
  });
  assert.equal(alreadyClaimed.matched, false);
});

test('verifyTeacherInvitationMatch requires matching pending invite and code', () => {
  const valid = verifyTeacherInvitationMatch({
    userEmail: 'priya@college.edu',
    inviteCodeInput: 'EDU-8921',
    invitation: { officialEmail: 'priya@college.edu', inviteCode: 'EDU-8921', status: 'pending' },
  });
  assert.equal(valid.valid, true);

  const wrongCode = verifyTeacherInvitationMatch({
    userEmail: 'priya@college.edu',
    inviteCodeInput: 'WRONG',
    invitation: { officialEmail: 'priya@college.edu', inviteCode: 'EDU-8921', status: 'pending' },
  });
  assert.equal(wrongCode.valid, false);
});

test('findAndVerifyTeacherInviteByCode verifies code-only input, extracts employee details, and rejects invalid/revoked/used/expired/wrong-email invites', () => {
  const baseInvite = {
    id: 'inv_EMP101_1',
    teacherRecordId: 't_EMP101',
    officialEmail: 'priya.nair@college.edu',
    fullName: 'Dr. Priya Nair',
    employeeId: 'EMP101',
    departmentId: 'dept_cse',
    inviteCode: 'EDU-A1B2C3',
    status: 'pending' as const,
  };

  // Valid case-insensitive & trimmed code retrieves Employee ID automatically
  const ok = findAndVerifyTeacherInviteByCode({
    userEmail: 'PRIYA.NAIR@college.edu',
    userUid: 'uid_priya',
    inviteCodeInput: '  edu-a1b2c3  ',
    invitations: [baseInvite],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.invitation?.employeeId, 'EMP101');
  assert.equal(ok.invitation?.teacherRecordId, 't_EMP101');

  // Wrong email or unknown code rejected
  const wrongEmail = findAndVerifyTeacherInviteByCode({
    userEmail: 'other@college.edu',
    userUid: 'uid_other',
    inviteCodeInput: 'EDU-A1B2C3',
    invitations: [baseInvite],
  });
  assert.equal(wrongEmail.valid, false);
  assert.equal(wrongEmail.errorCode, 'invalid_or_email_mismatch');

  // Revoked code rejected
  const revoked = findAndVerifyTeacherInviteByCode({
    userEmail: 'priya.nair@college.edu',
    userUid: 'uid_priya',
    inviteCodeInput: 'EDU-A1B2C3',
    invitations: [{ ...baseInvite, status: 'revoked' }],
  });
  assert.equal(revoked.valid, false);
  assert.equal(revoked.errorCode, 'revoked');

  // Already-used code rejected (including claimed by another account)
  const usedByOther = findAndVerifyTeacherInviteByCode({
    userEmail: 'priya.nair@college.edu',
    userUid: 'uid_intruder',
    inviteCodeInput: 'EDU-A1B2C3',
    invitations: [{ ...baseInvite, status: 'accepted', claimedByUid: 'uid_priya' }],
  });
  assert.equal(usedByOther.valid, false);
  assert.equal(usedByOther.errorCode, 'already_used');

  // Expired code rejected
  const expired = findAndVerifyTeacherInviteByCode({
    userEmail: 'priya.nair@college.edu',
    userUid: 'uid_priya',
    inviteCodeInput: 'EDU-A1B2C3',
    invitations: [{ ...baseInvite, expiresAtMillis: 1000 }],
    nowMillis: 2000,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.errorCode, 'expired');
});

test('validateEmergencyStudentEdit enforces valid fullName and registerNumber', () => {
  const ok = validateEmergencyStudentEdit({ fullName: '  Arjun K. Nair  ', registerNumber: 'REG-2026-009' });
  assert.equal(ok.valid, true);
  assert.equal(ok.fullName, 'Arjun K. Nair');
  assert.equal(ok.registerNumber, 'REG-2026-009');

  const badName = validateEmergencyStudentEdit({ fullName: 'A', registerNumber: 'REG001' });
  assert.equal(badName.valid, false);

  const badReg = validateEmergencyStudentEdit({ fullName: 'Arjun Nair', registerNumber: '12' });
  assert.equal(badReg.valid, false);
});

test('matchTeacherForLogin allows Admin-invited active teachers and blocks uninvited or suspended emails', () => {
  const activeOk = matchTeacherForLogin({
    userEmail: 'PRIYA@college.edu',
    userUid: 'u_teacher_1',
    teacher: { officialEmail: 'priya@college.edu', status: 'active' },
  });
  assert.equal(activeOk.verified, true);

  const suspended = matchTeacherForLogin({
    userEmail: 'priya@college.edu',
    teacher: { officialEmail: 'priya@college.edu', status: 'suspended' },
  });
  assert.equal(suspended.verified, false);

  const uninvited = matchTeacherForLogin({
    userEmail: 'stranger@college.edu',
    teacher: null,
    invitation: null,
  });
  assert.equal(uninvited.verified, false);
});

test('matchStudentRosterForLogin resolves effective register number including teacher emergency fix', () => {
  const matched = matchStudentRosterForLogin({
    userEmail: 'ARJUN@student.edu',
    rosterEntries: [
      {
        registerNumber: 'REG2026001_TYPO',
        correctedRegisterNumber: 'REG2026001',
        email: 'arjun@student.edu',
        status: 'authorized',
      },
    ],
  });
  assert.equal(matched.matched, true);
  assert.equal(matched.effectiveRegisterNumber, 'REG2026001');
});

test('hasPortalAccess enforces strict RBAC and active status', () => {
  assert.equal(hasPortalAccess('super_admin', 'active', 'admin'), true);
  assert.equal(hasPortalAccess('super_admin', 'active', 'super_admin'), true);
  assert.equal(hasPortalAccess('college_admin', 'active', 'admin'), true);
  assert.equal(hasPortalAccess('college_admin', 'active', 'super_admin'), false);
  assert.equal(hasPortalAccess('college_admin', 'revoked', 'admin'), false);
  assert.equal(hasPortalAccess('teacher', 'active', 'admin'), false);
  assert.equal(hasPortalAccess('student', 'active', 'teacher'), false);
  assert.equal(hasPortalAccess('student', 'active', 'student'), true);
});

test('Master Admin exclusivity: only Super Admin can deactivate/reactivate or manage admins/settings, and primary Super Admin is immutable', () => {
  assert.equal(isPrimarySuperAdminEmail('MageshBabu079@gmail.com'), true);
  assert.equal(isPrimarySuperAdminEmail('other@college.edu'), false);

  // Super Admin can deactivate/reactivate regular users and secondary admins
  assert.equal(canActorManageAccountStatus('super_admin', 'teacher@college.edu').allowed, true);
  assert.equal(canActorManageAccountStatus('super_admin', 'secondary@college.edu').allowed, true);
  // Super Admin cannot deactivate the primary Super Admin account itself
  assert.equal(canActorManageAccountStatus('super_admin', 'mageshbabu079@gmail.com').allowed, false);

  // Secondary Admin, Teacher, Student CANNOT deactivate or reactivate any account
  assert.equal(canActorManageAccountStatus('college_admin', 'student@college.edu').allowed, false);
  assert.equal(canActorManageAccountStatus('teacher', 'student@college.edu').allowed, false);
  assert.equal(canActorManageAccountStatus('student', 'student@college.edu').allowed, false);

  // Admin & security settings management is Super Admin only
  assert.equal(canActorManageAdmins('super_admin'), true);
  assert.equal(canActorManageAdmins('college_admin'), false);
  assert.equal(canActorModifySystemSettings('super_admin'), true);
  assert.equal(canActorModifySystemSettings('college_admin'), false);

  // Teacher verification review is allowed for both Super Admin and Secondary Admin
  assert.equal(canSecondaryAdminReviewTeacher('super_admin'), true);
  assert.equal(canSecondaryAdminReviewTeacher('college_admin'), true);
  assert.equal(canSecondaryAdminReviewTeacher('teacher'), false);
});

test('validateDeactivationReason enforces mandatory audit reason', () => {
  assert.equal(validateDeactivationReason('').valid, false);
  assert.equal(validateDeactivationReason('no').valid, false);
  const ok = validateDeactivationReason('  Account compromised; rotated by IT. ');
  assert.equal(ok.valid, true);
  assert.equal(ok.reasonText, 'Account compromised; rotated by IT.');
});

test('verifyAdminInvitationMatch enforces invited official email, pending status, and invite code', () => {
  const ok = verifyAdminInvitationMatch({
    userEmail: 'Admin2@College.Edu',
    inviteCodeInput: 'ADM-4421',
    invitation: {
      officialEmail: 'admin2@college.edu',
      inviteCode: 'ADM-4421',
      level: 'college_admin',
      status: 'pending',
    },
  });
  assert.equal(ok.valid, true);

  const emailMismatch = verifyAdminInvitationMatch({
    userEmail: 'intruder@gmail.com',
    inviteCodeInput: 'ADM-4421',
    invitation: {
      officialEmail: 'admin2@college.edu',
      inviteCode: 'ADM-4421',
      level: 'college_admin',
      status: 'pending',
    },
  });
  assert.equal(emailMismatch.valid, false);

  const revoked = verifyAdminInvitationMatch({
    userEmail: 'admin2@college.edu',
    inviteCodeInput: 'ADM-4421',
    invitation: {
      officialEmail: 'admin2@college.edu',
      inviteCode: 'ADM-4421',
      level: 'college_admin',
      status: 'revoked',
    },
  });
  assert.equal(revoked.valid, false);
});

test('validateDeviceEnrollment allows multi-device for verified students, teachers, and Super Admin while keeping single-device lock for Secondary Admins', () => {
  // Student accessing from multiple devices using the same Admin-verified email is permitted
  const studentSecondDevice = validateDeviceEnrollment({
    role: 'student',
    existingDeviceId: 'dev_abc12345',
    incomingDeviceId: 'dev_xyz99999',
    deviceLockBoundUid: 'u_other_user',
    userUid: 'u_stu_1',
  });
  assert.equal(studentSecondDevice.allowed, true);
  assert.equal(studentSecondDevice.requiresLockWrite, false);

  // Teacher accessing from multiple devices using the same Admin-verified email is permitted
  const teacherSecondDevice = validateDeviceEnrollment({
    role: 'teacher',
    existingDeviceId: 'dev_abc12345',
    incomingDeviceId: 'dev_xyz99999',
    deviceLockBoundUid: 'u_other_user',
    userUid: 'u_teacher_1',
  });
  assert.equal(teacherSecondDevice.allowed, true);
  assert.equal(teacherSecondDevice.requiresLockWrite, false);

  // First-time Secondary Admin enrollment binds device lock
  const firstSecondaryAdmin = validateDeviceEnrollment({
    role: 'college_admin',
    existingDeviceId: null,
    incomingDeviceId: 'dev_abc12345',
    deviceLockBoundUid: null,
    userUid: 'u_admin_1',
  });
  assert.equal(firstSecondaryAdmin.allowed, true);
  assert.equal(firstSecondaryAdmin.requiresLockWrite, true);

  // Secondary Admin trying a different device fails
  const secondAdminDevice = validateDeviceEnrollment({
    role: 'college_admin',
    existingDeviceId: 'dev_abc12345',
    incomingDeviceId: 'dev_xyz99999',
    deviceLockBoundUid: null,
    userUid: 'u_admin_1',
  });
  assert.equal(secondAdminDevice.allowed, false);

  // Unauthorized account switch on already bound Secondary Admin device fails
  const switchAccount = validateDeviceEnrollment({
    role: 'college_admin',
    existingDeviceId: null,
    incomingDeviceId: 'dev_abc12345',
    deviceLockBoundUid: 'u_admin_1',
    userUid: 'u_admin_2',
  });
  assert.equal(switchAccount.allowed, false);

  // Super Admin allowed on multiple devices without device lock write
  const superMulti = validateDeviceEnrollment({
    role: 'super_admin',
    existingDeviceId: 'dev_laptop_1',
    incomingDeviceId: 'dev_mobile_2',
    deviceLockBoundUid: 'u_stu_1',
    userUid: 'u_super',
  });
  assert.equal(superMulti.allowed, true);
  assert.equal(superMulti.requiresLockWrite, false);
});

test('matchesAdminIdentityUsername matches email prefix or Admin record display name case-insensitively', () => {
  assert.equal(
    matchesAdminIdentityUsername({
      enteredUsername: 'MageshBabu079',
      email: 'mageshbabu079@gmail.com',
      candidateNames: ['Developer Super Admin'],
    }),
    true
  );
  assert.equal(
    matchesAdminIdentityUsername({
      enteredUsername: 'developer super admin',
      email: 'mageshbabu079@gmail.com',
      candidateNames: ['Developer Super Admin'],
    }),
    true
  );
  assert.equal(
    matchesAdminIdentityUsername({
      enteredUsername: 'wrong_user',
      email: 'mageshbabu079@gmail.com',
      candidateNames: ['Developer Super Admin'],
    }),
    false
  );
});

test('isSessionValid & checkReauthFreshness & parseCookieHeader enforce session revocation, expiry, and reauth windows', () => {
  const now = 1_700_000_000_000;
  assert.equal(isSessionValid({ status: 'active', expiresAtMillis: now + 60_000 }, now).valid, true);
  assert.equal(isSessionValid({ status: 'revoked', expiresAtMillis: now + 60_000 }, now).valid, false);
  assert.equal(isSessionValid({ status: 'logged_out', expiresAtMillis: now + 60_000 }, now).valid, false);
  assert.equal(isSessionValid({ status: 'active', expiresAtMillis: now - 1 }, now).valid, false);

  const sec = 1_700_000_000;
  assert.equal(checkReauthFreshness(sec - 60, sec, 300).fresh, true);
  assert.equal(checkReauthFreshness(sec - 600, sec, 300).fresh, false);

  const cookies = parseCookieHeader('foo=bar; eduhub_device_id=dev_1234.sig; empty=');
  assert.equal(cookies.eduhub_device_id, 'dev_1234.sig');
  assert.equal(cookies.foo, 'bar');
});

test('scoreQuizAttempt calculates score and feedback', () => {
  const res = scoreQuizAttempt(
    [{ correctIndex: 0 }, { correctIndex: 2 }, { correctIndex: 1 }],
    [0, 2, 0]
  );
  assert.equal(res.score, 2);
  assert.equal(res.totalQuestions, 3);
  assert.equal(res.percentage, 67);
});

test('extractResearchProgressAndReport combines all model_output steps and citations', () => {
  const parsed = extractResearchProgressAndReport([
    { type: 'thought', summary: [{ type: 'text', text: 'Planning search on Dijkstra algorithm.' }] },
    { type: 'google_search_call', arguments: { query: 'Dijkstra shortest path complexity' } },
    { type: 'url_context_call', arguments: { url: 'https://en.wikipedia.org/wiki/Dijkstra%27s_algorithm' } },
    { type: 'model_output', content: [{ type: 'text', text: 'Part 1. ' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'Part 2 see https://arxiv.org/abs/1234.5678.' }] },
  ]);
  assert.equal(parsed.reportText, 'Part 1. Part 2 see https://arxiv.org/abs/1234.5678.');
  assert.equal(parsed.progressSteps.length, 5);
  assert.equal(parsed.citations.includes('https://en.wikipedia.org/wiki/Dijkstra%27s_algorithm'), true);
  assert.equal(parsed.citations.includes('https://arxiv.org/abs/1234.5678'), true);
});

test('findTeacherCleanupTargets identifies invitations, classes, subjects, roster, and students linked to a teacher', () => {
  const res = findTeacherCleanupTargets({
    teacher: { id: 't_EMP101', uid: 'u_t1', officialEmail: 'Priya@college.edu' },
    invitations: [
      { id: 'inv_1', teacherRecordId: 't_EMP101', officialEmail: 'priya@college.edu' },
      { id: 'inv_2', teacherRecordId: 't_EMP102', officialEmail: 'other@college.edu' },
    ],
    classes: [
      { id: 'class_a', assignedTeacherUids: ['u_t1', 'u_t2'] },
      { id: 'class_b', assignedTeacherUids: ['u_t2'] },
    ],
    subjects: [
      { id: 'sub_1', teacherUid: 'u_t1' },
      { id: 'sub_2', teacherUid: 't_EMP101' },
      { id: 'sub_3', teacherUid: 'u_t2' },
    ],
    roster: [
      { registerNumber: 'REG1', assignedTeacherId: 't_EMP101' },
      { registerNumber: 'REG2', assignedTeacherUid: 'u_t1' },
      { registerNumber: 'REG3', assignedTeacherId: 't_EMP102' },
    ],
    students: [
      { uid: 'stu_1', assignedTeacherId: 't_EMP101', assignedTeacherUid: 'u_t1' },
      { uid: 'stu_2', assignedTeacherId: 't_EMP102', assignedTeacherUid: 'u_t2' },
    ],
  });

  assert.deepEqual(res.invitationIdsToDelete, ['inv_1']);
  assert.deepEqual(res.classUpdates, [{ id: 'class_a', nextAssignedTeacherUids: ['u_t2'] }]);
  assert.deepEqual(res.subjectIdsToUnlink, ['sub_1', 'sub_2']);
  assert.deepEqual(res.rosterRegsToUnlink, ['REG1', 'REG2']);
  assert.deepEqual(res.studentUidsToUnlink, ['stu_1']);
});

test('findStudentCleanupTargets resolves linked roster, student record, and user uid across corrections', () => {
  const res = findStudentCleanupTargets({
    target: {
      registerNumber: 'REG_OLD',
      correctedRegisterNumber: 'REG_NEW',
      email: 'Arjun@student.edu',
      claimedByUid: 'u_stu_1',
    },
    roster: [
      { registerNumber: 'REG_OLD', correctedRegisterNumber: 'REG_NEW', email: 'arjun@student.edu', claimedByUid: 'u_stu_1' },
      { registerNumber: 'REG_OTHER', email: 'meera@student.edu' },
    ],
    students: [
      { uid: 'u_stu_1', registerNumber: 'REG_NEW', email: 'arjun@student.edu' },
      { uid: 'u_stu_2', registerNumber: 'REG_OTHER', email: 'meera@student.edu' },
    ],
  });

  assert.deepEqual(res.rosterRegsToDelete, ['REG_OLD']);
  assert.deepEqual(res.studentUidsToDelete, ['u_stu_1']);
  assert.deepEqual(res.userUidsToRevoke, ['u_stu_1']);
});

test('resolveAuthenticatedAccountState isolates accounts, allows unregistered/pending students, and enforces deactivation only for matched UID/email', () => {
  // 1. Brand-new student Gmail has no records -> NOT deactivated and device lock not enforced yet
  const brandNewStudent = resolveAuthenticatedAccountState({
    authUid: 'uid_bob',
    authEmail: 'Bob@gmail.com',
    isBootstrappedSuper: false,
    userProfile: null,
    adminRecord: null,
    studentRecord: null,
  });
  assert.equal(brandNewStudent.isDeactivated, false);
  assert.equal(brandNewStudent.resolvedStatus, null);
  assert.equal(brandNewStudent.resolvedRole, 'pending');
  assert.equal(brandNewStudent.shouldEnforceDeviceLock, false);

  // 2. Mismatched record from an earlier deactivated student never affects another student
  const leakedDeactivatedRecord = resolveAuthenticatedAccountState({
    authUid: 'uid_bob',
    authEmail: 'bob@gmail.com',
    isBootstrappedSuper: false,
    userProfile: {
      uid: 'uid_alice',
      email: 'alice@gmail.com',
      role: 'student',
      status: 'suspended',
      deactivatedReason: 'Left college',
    },
    adminRecord: null,
    studentRecord: {
      uid: 'uid_alice',
      email: 'alice@gmail.com',
      verificationStatus: 'suspended',
    },
  });
  assert.equal(leakedDeactivatedRecord.matchedUserProfile, false);
  assert.equal(leakedDeactivatedRecord.matchedStudentRecord, false);
  assert.equal(leakedDeactivatedRecord.isDeactivated, false);
  assert.equal(leakedDeactivatedRecord.resolvedStatus, null);

  // 3. Pending verification student is allowed to stay signed in without deactivation or device-lock kickout
  const pendingStudent = resolveAuthenticatedAccountState({
    authUid: 'uid_bob',
    authEmail: 'bob@gmail.com',
    isBootstrappedSuper: false,
    userProfile: {
      uid: 'uid_bob',
      email: 'bob@gmail.com',
      role: 'pending',
      status: 'pending',
    },
    adminRecord: null,
    studentRecord: {
      uid: 'uid_bob',
      email: 'bob@gmail.com',
      verificationStatus: 'pending',
    },
  });
  assert.equal(pendingStudent.isDeactivated, false);
  assert.equal(pendingStudent.resolvedStatus, 'pending');
  assert.equal(pendingStudent.shouldEnforceDeviceLock, false);

  // 4. Genuinely deactivated student (matched UID + email) is blocked with their reason
  const deactivatedAlice = resolveAuthenticatedAccountState({
    authUid: 'uid_alice',
    authEmail: 'alice@gmail.com',
    isBootstrappedSuper: false,
    userProfile: {
      uid: 'uid_alice',
      email: 'alice@gmail.com',
      role: 'student',
      status: 'suspended',
      deactivatedByUid: 'uid_super',
      deactivatedReason: 'Graduated / suspended by Super Admin',
    },
    adminRecord: null,
    studentRecord: {
      uid: 'uid_alice',
      email: 'alice@gmail.com',
      verificationStatus: 'suspended',
    },
  });
  assert.equal(deactivatedAlice.isDeactivated, true);
  assert.equal(deactivatedAlice.deactivationMessage, 'Graduated / suspended by Super Admin');

  // 5. Active Secondary Admin resolves independently of Super Admin session
  const secondaryAdmin = resolveAuthenticatedAccountState({
    authUid: 'uid_sec_admin',
    authEmail: 'admin2@college.edu',
    isBootstrappedSuper: false,
    userProfile: {
      uid: 'uid_sec_admin',
      email: 'admin2@college.edu',
      role: 'college_admin',
      status: 'active',
    },
    adminRecord: {
      uid: 'uid_sec_admin',
      email: 'admin2@college.edu',
      level: 'college_admin',
      status: 'active',
    },
    studentRecord: null,
  });
  assert.equal(secondaryAdmin.isDeactivated, false);
  assert.equal(secondaryAdmin.resolvedRole, 'college_admin');
  assert.equal(secondaryAdmin.resolvedStatus, 'active');
  assert.equal(secondaryAdmin.shouldEnforceDeviceLock, true);

  // 6. Bootstrapped Super Admin always active without single-device lock
  const superAdmin = resolveAuthenticatedAccountState({
    authUid: 'uid_super',
    authEmail: 'MageshBabu079@gmail.com',
    isBootstrappedSuper: true,
    userProfile: null,
    adminRecord: null,
    studentRecord: null,
  });
  assert.equal(superAdmin.isDeactivated, false);
  assert.equal(superAdmin.resolvedRole, 'super_admin');
  assert.equal(superAdmin.resolvedStatus, 'active');
  assert.equal(superAdmin.shouldEnforceDeviceLock, false);

  // 7. Student whose old enrollment was removed (role pending, status revoked, no deactivatedByUid) can sign in to re-register or claim new roster entry
  const removedEnrollment = resolveAuthenticatedAccountState({
    authUid: 'uid_removed',
    authEmail: 'student2@gmail.com',
    isBootstrappedSuper: false,
    userProfile: {
      uid: 'uid_removed',
      email: 'student2@gmail.com',
      role: 'pending',
      status: 'revoked',
    },
    adminRecord: null,
    studentRecord: null,
  });
  assert.equal(removedEnrollment.isDeactivated, false);
  assert.equal(removedEnrollment.resolvedRole, 'pending');
  assert.equal(removedEnrollment.resolvedStatus, 'pending');
  assert.equal(removedEnrollment.shouldEnforceDeviceLock, false);
});

