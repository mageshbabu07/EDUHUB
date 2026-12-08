import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTeacherCsv,
  parseStudentCsv,
  verifyStudentRosterMatch,
  verifyTeacherInvitationMatch,
  hasPortalAccess,
  scoreQuizAttempt,
  extractResearchProgressAndReport,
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
