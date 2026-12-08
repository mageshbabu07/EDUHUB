import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  BookMarked,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  History,
  KeyRound,
  LogOut,
  Menu,
  Plus,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  clampString,
  hasPortalAccess,
  isValidEmail,
  parseStudentCsv,
  parseTeacherCsv,
  sanitizeId,
} from '../lib/eduhubLogic';
import {
  AcademicClass,
  AdminRecord,
  AuditLog,
  Department,
  StudentRecord,
  StudentRosterEntry,
  Subject,
  TeacherInvitation,
  TeacherRecord,
} from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';

interface AdminPortalProps {
  onNavigate: (path: string) => void;
}

type AdminTab =
  | 'overview'
  | 'teachers'
  | 'students'
  | 'academics'
  | 'governance'
  | 'audit';

export function AdminPortal({ onNavigate }: AdminPortalProps) {
  const {
    authReady,
    firebaseUser,
    effectiveRole,
    effectiveStatus,
    signInWithGoogle,
    signInWithEmail,
    logout,
    getIdToken,
    refreshProfile,
  } = useAuth();

  const [backendVerified, setBackendVerified] = useState<{
    checked: boolean;
    authorized: boolean;
    adminLevel: string | null;
    verificationSource: string | null;
    error?: string;
  }>({ checked: false, authorized: false, adminLevel: null, verificationSource: null });

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Data state
  const [loadingData, setLoadingData] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');

  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [invitations, setInvitations] = useState<TeacherInvitation[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [roster, setRoster] = useState<StudentRosterEntry[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [classes, setClasses] = useState<AcademicClass[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Forms
  const [tName, setTName] = useState('');
  const [tEmail, setTEmail] = useState('');
  const [tEmpId, setTEmpId] = useState('');
  const [tDept, setTDept] = useState('dept_cse');
  const [tSubjects, setTSubjects] = useState('');
  const [tClasses, setTClasses] = useState('class_cse_3a');
  const [teacherCsvText, setTeacherCsvText] = useState('');

  const [studentCsvText, setStudentCsvText] = useState('');
  const [rosterReg, setRosterReg] = useState('');
  const [rosterName, setRosterName] = useState('');
  const [rosterEmail, setRosterEmail] = useState('');
  const [rosterDept, setRosterDept] = useState('dept_cse');
  const [rosterClass, setRosterClass] = useState('class_cse_3a');
  const [rosterTeacherUid, setRosterTeacherUid] = useState('');

  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptHead, setDeptHead] = useState('');

  const [className, setClassName] = useState('');
  const [classSection, setClassSection] = useState('A');
  const [classSemester, setClassSemester] = useState('Semester 5');
  const [classDeptId, setClassDeptId] = useState('dept_cse');

  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subDeptId, setSubDeptId] = useState('dept_cse');
  const [subClassId, setSubClassId] = useState('class_cse_3a');
  const [subTeacherUid, setSubTeacherUid] = useState('');

  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminLevel, setNewAdminLevel] = useState<'college_admin' | 'super_admin'>('college_admin');

  const isClientAdmin = hasPortalAccess(effectiveRole, effectiveStatus, 'admin');
  const isSuperAdmin = hasPortalAccess(effectiveRole, effectiveStatus, 'super_admin');

  // Verify backend Admin session via /api/admin/verify-session
  useEffect(() => {
    let cancelled = false;
    async function verifyBackend() {
      if (!authReady || !firebaseUser) {
        setBackendVerified({ checked: true, authorized: false, adminLevel: null, verificationSource: null });
        return;
      }
      try {
        const token = await getIdToken();
        if (!token) return;
        const resp = await fetch('/api/admin/verify-session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        });
        const data = await resp.json();
        if (!cancelled) {
          setBackendVerified({
            checked: true,
            authorized: resp.ok && Boolean(data.authorized),
            adminLevel: data.adminLevel ?? null,
            verificationSource: data.verificationSource ?? null,
            error: resp.ok ? undefined : data.error,
          });
        }
      } catch {
        if (!cancelled) {
          setBackendVerified({
            checked: true,
            authorized: false,
            adminLevel: null,
            verificationSource: null,
            error: 'Could not reach backend admin verification endpoint.',
          });
        }
      }
    }
    verifyBackend();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, getIdToken]);

  const recordAudit = useCallback(
    async (action: string, targetType: string, targetId: string, summary: string) => {
      if (!firebaseUser) return;
      const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: firebaseUser.uid,
        actorEmail: (firebaseUser.email || '').toLowerCase(),
        action: clampString(action, 120),
        targetType: clampString(targetType, 60),
        targetId: sanitizeId(targetId),
        summary: clampString(summary, 500),
        createdAt: serverTimestamp(),
      });
    },
    [firebaseUser]
  );

  const loadAllAdminData = useCallback(async () => {
    if (!firebaseUser || !isClientAdmin) return;
    setLoadingData(true);
    try {
      const [tSnap, invSnap, sSnap, rSnap, dSnap, cSnap, subSnap] = await Promise.all([
        getDocs(query(collection(db, 'teachers'), limit(200))),
        getDocs(query(collection(db, 'teacherInvitations'), limit(200))),
        getDocs(query(collection(db, 'students'), limit(200))),
        getDocs(query(collection(db, 'studentRoster'), limit(200))),
        getDocs(query(collection(db, 'departments'), limit(200))),
        getDocs(query(collection(db, 'classes'), limit(200))),
        getDocs(query(collection(db, 'subjects'), limit(200))),
      ]);

      setTeachers(tSnap.docs.map((d) => d.data() as TeacherRecord));
      setInvitations(invSnap.docs.map((d) => d.data() as TeacherInvitation));
      setStudents(sSnap.docs.map((d) => d.data() as StudentRecord));
      setRoster(rSnap.docs.map((d) => d.data() as StudentRosterEntry));
      setDepartments(dSnap.docs.map((d) => d.data() as Department));
      setClasses(cSnap.docs.map((d) => d.data() as AcademicClass));
      setSubjects(subSnap.docs.map((d) => d.data() as Subject));

      const admSnap = await getDocs(query(collection(db, 'admins'), limit(100)));
      setAdmins(admSnap.docs.map((d) => d.data() as AdminRecord));

      if (isSuperAdmin) {
        const logSnap = await getDocs(query(collection(db, 'auditLogs'), limit(200)));
        const logs = logSnap.docs.map((d) => d.data() as AuditLog);
        logs.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setAuditLogs(logs.slice(0, 100));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'admin-collections');
    } finally {
      setLoadingData(false);
    }
  }, [firebaseUser, isClientAdmin, isSuperAdmin]);

  useEffect(() => {
    if (authReady && firebaseUser && isClientAdmin) {
      loadAllAdminData();
    }
  }, [authReady, firebaseUser, isClientAdmin, loadAllAdminData]);

  const handleAdminGoogleLogin = async () => {
    setLoginError('');
    setLoginBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleAdminEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginBusy(true);
    try {
      await signInWithEmail(loginEmail, loginPassword);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoginBusy(false);
    }
  };

  // --- Admin Mutations ---
  const handleAddTeacherAndInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    if (!firebaseUser) return;
    if (tName.trim().length < 2 || !isValidEmail(tEmail) || tEmpId.trim().length < 2) {
      setActionError('Provide valid full name, official email, and employee ID.');
      return;
    }

    const teacherId = sanitizeId(`t_${tEmpId}`);
    const inviteId = sanitizeId(`inv_${tEmpId}_${Date.now().toString(36)}`);
    const inviteCode = `EDU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'teachers', teacherId), {
        id: teacherId,
        employeeId: clampString(tEmpId, 40),
        fullName: clampString(tName, 120),
        officialEmail: tEmail.trim().toLowerCase(),
        departmentId: sanitizeId(tDept),
        assignedSubjects: tSubjects
          .split(',')
          .map((s) => clampString(s, 80))
          .filter(Boolean)
          .slice(0, 20),
        assignedClassIds: tClasses
          .split(',')
          .map((c) => sanitizeId(c))
          .filter(Boolean)
          .slice(0, 20),
        status: 'invited',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'teacherInvitations', inviteId), {
        id: inviteId,
        teacherRecordId: teacherId,
        officialEmail: tEmail.trim().toLowerCase(),
        fullName: clampString(tName, 120),
        employeeId: clampString(tEmpId, 40),
        departmentId: sanitizeId(tDept),
        inviteCode,
        status: 'pending',
        createdByUid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await recordAudit(
        'INVITE_TEACHER',
        'teacher',
        teacherId,
        `Added teacher ${tName} (${tEmail.trim().toLowerCase()}) and issued invitation ${inviteId}`
      );
      setTName('');
      setTEmail('');
      setTEmpId('');
      setTSubjects('');
      setActionMsg(`Teacher added and invitation created. ID: ${inviteId} · Code: ${inviteCode}`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to invite teacher.');
    }
  };

  const handleTeacherCsvImport = async () => {
    setActionError('');
    setActionMsg('');
    if (!firebaseUser) return;
    const parsed = parseTeacherCsv(teacherCsvText);
    if (parsed.rows.length === 0) {
      setActionError(parsed.errors.join(' ') || 'No valid rows found.');
      return;
    }

    try {
      const batch = writeBatch(db);
      for (const row of parsed.rows.slice(0, 50)) {
        const teacherId = sanitizeId(`t_${row.employeeId}`);
        const inviteId = sanitizeId(`inv_${row.employeeId}`);
        const inviteCode = `EDU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        batch.set(doc(db, 'teachers', teacherId), {
          id: teacherId,
          employeeId: row.employeeId,
          fullName: row.fullName,
          officialEmail: row.officialEmail,
          departmentId: row.departmentId,
          assignedSubjects: row.assignedSubjects,
          assignedClassIds: row.assignedClassIds,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'teacherInvitations', inviteId), {
          id: inviteId,
          teacherRecordId: teacherId,
          officialEmail: row.officialEmail,
          fullName: row.fullName,
          employeeId: row.employeeId,
          departmentId: row.departmentId,
          inviteCode,
          status: 'pending',
          createdByUid: firebaseUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await recordAudit(
        'IMPORT_TEACHERS_CSV',
        'teacher',
        'batch',
        `Imported ${parsed.rows.length} teacher records via CSV`
      );
      setTeacherCsvText('');
      setActionMsg(
        `Imported ${parsed.rows.length} teachers.${parsed.errors.length ? ` Skipped ${parsed.errors.length} invalid rows.` : ''}`
      );
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Teacher CSV import failed.');
    }
  };

  const handleTeacherStatusChange = async (
    teacher: TeacherRecord,
    nextStatus: 'active' | 'suspended' | 'revoked'
  ) => {
    setActionError('');
    setActionMsg('');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'teachers', teacher.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      if (teacher.uid) {
        batch.update(doc(db, 'users', teacher.uid), {
          status: nextStatus === 'active' ? 'active' : nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await recordAudit(
        'UPDATE_TEACHER_STATUS',
        'teacher',
        teacher.id,
        `Changed teacher ${teacher.fullName} status to ${nextStatus}`
      );
      setActionMsg(`Teacher ${teacher.fullName} marked as ${nextStatus}.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleAddStudentRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    const reg = sanitizeId(rosterReg);
    if (reg.length < 3 || rosterName.trim().length < 2 || !isValidEmail(rosterEmail)) {
      setActionError('Provide valid register number, student name, and email.');
      return;
    }

    const matchedTeacher = teachers.find((t) => (t.uid || t.id) === rosterTeacherUid);
    try {
      await setDoc(doc(db, 'studentRoster', reg), {
        registerNumber: reg,
        fullName: clampString(rosterName, 120),
        email: rosterEmail.trim().toLowerCase(),
        departmentId: sanitizeId(rosterDept),
        classId: sanitizeId(rosterClass),
        assignedTeacherUid: matchedTeacher?.uid || rosterTeacherUid || '',
        assignedTeacherName: matchedTeacher?.fullName || '',
        status: 'authorized',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'ADD_STUDENT_ROSTER',
        'studentRoster',
        reg,
        `Added ${rosterName} (${reg}) to authorized student roster`
      );
      setRosterReg('');
      setRosterName('');
      setRosterEmail('');
      setActionMsg(`Authorized roster entry ${reg} saved.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save roster entry.');
    }
  };

  const handleStudentCsvImport = async () => {
    setActionError('');
    setActionMsg('');
    const parsed = parseStudentCsv(studentCsvText);
    if (parsed.rows.length === 0) {
      setActionError(parsed.errors.join(' ') || 'No valid student rows found.');
      return;
    }
    try {
      const batch = writeBatch(db);
      for (const row of parsed.rows.slice(0, 100)) {
        batch.set(doc(db, 'studentRoster', row.registerNumber), {
          registerNumber: row.registerNumber,
          fullName: row.fullName,
          email: row.email,
          departmentId: row.departmentId,
          classId: row.classId,
          assignedTeacherUid: row.assignedTeacherUid || '',
          assignedTeacherName: row.assignedTeacherName || '',
          status: 'authorized',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await recordAudit(
        'IMPORT_STUDENT_ROSTER_CSV',
        'studentRoster',
        'batch',
        `Imported ${parsed.rows.length} student roster entries via CSV`
      );
      setStudentCsvText('');
      setActionMsg(`Imported ${parsed.rows.length} student roster records.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Student CSV import failed.');
    }
  };

  const handleVerifyStudent = async (
    student: StudentRecord,
    decision: 'verified' | 'rejected' | 'suspended'
  ) => {
    setActionError('');
    setActionMsg('');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'students', student.uid), {
        verificationStatus: decision,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', student.uid), {
        role: decision === 'verified' ? 'student' : 'pending',
        status: decision === 'verified' ? 'active' : decision === 'suspended' ? 'suspended' : 'pending',
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await recordAudit(
        'VERIFY_STUDENT',
        'student',
        student.uid,
        `Updated student ${student.fullName} (${student.registerNumber}) to ${decision}`
      );
      setActionMsg(`Student ${student.fullName} updated to ${decision}.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update student verification.');
    }
  };

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    if (deptCode.trim().length < 2 || deptName.trim().length < 2) {
      setActionError('Department code and name are required.');
      return;
    }
    const id = sanitizeId(`dept_${deptCode.toLowerCase()}`);
    try {
      await setDoc(doc(db, 'departments', id), {
        id,
        code: clampString(deptCode.toUpperCase(), 20),
        name: clampString(deptName, 120),
        headName: clampString(deptHead, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit('CREATE_DEPARTMENT', 'department', id, `Created department ${deptName} (${deptCode})`);
      setDeptCode('');
      setDeptName('');
      setDeptHead('');
      setActionMsg(`Department ${id} created.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create department.');
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    if (className.trim().length < 2) {
      setActionError('Class name is required.');
      return;
    }
    const id = sanitizeId(`class_${className.toLowerCase()}_${classSection.toLowerCase()}`);
    const deptTeachers = teachers
      .filter((t) => t.uid && t.departmentId === sanitizeId(classDeptId) && t.status === 'active')
      .map((t) => t.uid as string)
      .slice(0, 20);
    try {
      await setDoc(doc(db, 'classes', id), {
        id,
        departmentId: sanitizeId(classDeptId),
        name: clampString(className, 100),
        section: clampString(classSection, 20),
        semester: clampString(classSemester, 40),
        assignedTeacherUids: deptTeachers,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit('CREATE_CLASS', 'class', id, `Created class ${className} Section ${classSection}`);
      setClassName('');
      setActionMsg(`Class ${id} created.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create class.');
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    if (subCode.trim().length < 2 || subName.trim().length < 2) {
      setActionError('Subject code and name are required.');
      return;
    }
    const id = sanitizeId(`sub_${subCode.toLowerCase()}_${subClassId}`);
    const matchedTeacher = teachers.find((t) => (t.uid || t.id) === subTeacherUid);
    try {
      await setDoc(doc(db, 'subjects', id), {
        id,
        code: clampString(subCode.toUpperCase(), 24),
        name: clampString(subName, 120),
        departmentId: sanitizeId(subDeptId),
        classId: sanitizeId(subClassId),
        teacherUid: matchedTeacher?.uid || subTeacherUid || '',
        teacherName: matchedTeacher?.fullName || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Ensure teacher UID is added to class assignedTeacherUids so rules permit teaching materials
      if (matchedTeacher?.uid) {
        const cls = classes.find((c) => c.id === sanitizeId(subClassId));
        if (cls && !cls.assignedTeacherUids.includes(matchedTeacher.uid)) {
          await updateDoc(doc(db, 'classes', cls.id), {
            assignedTeacherUids: [...cls.assignedTeacherUids, matchedTeacher.uid].slice(0, 20),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await recordAudit('CREATE_SUBJECT', 'subject', id, `Created subject ${subCode} — ${subName}`);
      setSubCode('');
      setSubName('');
      setActionMsg(`Subject ${subCode} created.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create subject.');
    }
  };

  const handleAppointAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    if (!firebaseUser || !isSuperAdmin) return;
    const uid = sanitizeId(newAdminUid);
    if (!uid || !isValidEmail(newAdminEmail) || newAdminName.trim().length < 2) {
      setActionError('Provide valid Firebase UID, verified email, and full name.');
      return;
    }
    try {
      const existingUserSnap = await getDoc(doc(db, 'users', uid));
      const batch = writeBatch(db);
      batch.set(doc(db, 'admins', uid), {
        uid,
        email: newAdminEmail.trim().toLowerCase(),
        fullName: clampString(newAdminName, 120),
        level: newAdminLevel,
        adminType: 'college_appointed',
        status: 'active',
        appointedByUid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (existingUserSnap.exists()) {
        batch.update(doc(db, 'users', uid), {
          email: newAdminEmail.trim().toLowerCase(),
          fullName: clampString(newAdminName, 120),
          role: newAdminLevel,
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'users', uid), {
          uid,
          email: newAdminEmail.trim().toLowerCase(),
          fullName: clampString(newAdminName, 120),
          role: newAdminLevel,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await recordAudit(
        'APPOINT_ADMIN',
        'admin',
        uid,
        `Appointed ${newAdminName} (${newAdminEmail}) as ${newAdminLevel}`
      );
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminName('');
      setActionMsg(`Appointed ${newAdminName} as ${newAdminLevel}.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to appoint administrator.');
    }
  };

  const handleToggleAdminStatus = async (admin: AdminRecord) => {
    if (!isSuperAdmin || !firebaseUser) return;
    if (admin.uid === firebaseUser.uid) {
      setActionError('You cannot revoke your own active Super Admin session.');
      return;
    }
    const nextStatus = admin.status === 'active' ? 'revoked' : 'active';
    try {
      await updateDoc(doc(db, 'admins', admin.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        nextStatus === 'revoked' ? 'REVOKE_ADMIN' : 'RESTORE_ADMIN',
        'admin',
        admin.uid,
        `${nextStatus === 'revoked' ? 'Revoked' : 'Restored'} admin access for ${admin.email}`
      );
      setActionMsg(`Admin ${admin.email} is now ${nextStatus}.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update admin status.');
    }
  };

  // --- Gate 1: Loading ---
  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Verifying Administrator session...</p>
      </div>
    );
  }

  // --- Gate 2: Dedicated Admin Login Screen (when signed out) ---
  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col justify-center py-12 px-6">
        <div className="max-w-md w-full mx-auto bg-slate-800 border border-slate-700 rounded-xl p-7">
          <EduHubLogo showTagline size="md" darkSurface />

          <div className="mt-6 flex items-center gap-2 text-amber-400 text-xs font-medium">
            <KeyRound className="w-4 h-4" />
            <span>Restricted Institutional Administration</span>
          </div>
          <h1 className="mt-2 text-2xl font-bold text-white">
            EduHub Admin Portal
          </h1>
          <p className="mt-1.5 text-sm text-slate-300">
            Sign in with a provisioned Super Admin or College Admin account. Public admin registration is disabled.
          </p>

          {loginError && (
            <div className="mt-4 p-3 bg-red-950/70 border border-red-800 rounded-lg text-sm text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={loginBusy}
            onClick={handleAdminGoogleLogin}
            className="mt-6 w-full py-2.5 px-4 bg-white text-slate-900 text-sm font-semibold rounded-lg hover:bg-slate-100 transition-colors disabled:opacity-60"
          >
            Sign In with Authorized Google Account
          </button>

          <form onSubmit={handleAdminEmailLogin} className="mt-5 pt-5 border-t border-slate-700 space-y-3.5">
            <div>
              <label htmlFor="admin-email" className="block text-xs font-medium text-slate-300">
                Admin Email
              </label>
              <input
                id="admin-email"
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="admin@college.edu"
                required
                className="mt-1 w-full px-3.5 py-2 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white placeholder-slate-500"
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="block text-xs font-medium text-slate-300">
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter password"
                required
                className="mt-1 w-full px-3.5 py-2 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white placeholder-slate-500"
              />
            </div>
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 px-4 bg-sky-700 hover:bg-sky-600 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60"
            >
              {loginBusy ? 'Verifying...' : 'Sign In to Admin Portal'}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between text-xs text-slate-400">
            <button type="button" onClick={() => onNavigate('/')} className="hover:text-white">
              Return to EduHub Home
            </button>
            <button type="button" onClick={() => onNavigate('/login')} className="hover:text-white">
              Student / Teacher Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Gate 3: Access Denied for Non-Admins (checked both client Firestore & backend ID token) ---
  const isBackendOrFirestoreAdmin = isClientAdmin || backendVerified.authorized;
  if (!isBackendOrFirestoreAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <div className="w-10 h-10 rounded-lg bg-red-50 text-red-700 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Access Denied
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            The account <span className="font-mono text-slate-800">{firebaseUser.email}</span> does not hold active Super Admin or College Admin privileges.
          </p>
          {backendVerified.error && (
            <p className="mt-2 text-xs text-red-700">{backendVerified.error}</p>
          )}
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  effectiveRole === 'teacher'
                    ? '/teacher'
                    : effectiveRole === 'student'
                      ? '/student'
                      : '/'
                )
              }
              className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
            >
              Go to Permitted Portal
            </button>
            <button
              type="button"
              onClick={logout}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Authorized Admin Console ---
  const pendingInvites = invitations.filter((i) => i.status === 'pending');
  const pendingStudents = students.filter((s) => s.verificationStatus === 'pending');
  const activeTeachers = teachers.filter((t) => t.status === 'active');

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode; superOnly?: boolean }> = [
    { id: 'overview', label: 'Overview', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'teachers', label: 'Teachers', icon: <Users className="w-4 h-4" /> },
    { id: 'students', label: 'Students & Roster', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'academics', label: 'Departments & Classes', icon: <Building2 className="w-4 h-4" /> },
    { id: 'governance', label: 'Admin Hierarchy', icon: <KeyRound className="w-4 h-4" />, superOnly: true },
    { id: 'audit', label: 'Audit Logs', icon: <History className="w-4 h-4" />, superOnly: true },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside
        className={`${
          mobileMenuOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 shrink-0`}
      >
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <button type="button" onClick={() => onNavigate('/')} className="text-left">
            <EduHubLogo showTagline size="sm" />
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-500"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-100">
          <p className="text-xs font-medium text-sky-900">
            {isSuperAdmin ? 'Super Admin' : 'College Admin'}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
            {firebaseUser.displayName || firebaseUser.email}
          </p>
          <p className="text-xs text-slate-500 truncate">{firebaseUser.email}</p>
        </div>

        <nav className="p-3 space-y-1">
          {navItems
            .filter((item) => !item.superOnly || isSuperAdmin)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                  activeTab === item.id
                    ? 'bg-sky-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {item.icon}
                <span className="whitespace-nowrap">{item.label}</span>
              </button>
            ))}
        </nav>

        <div className="p-4 border-t border-slate-200 mt-auto space-y-2">
          <button
            type="button"
            onClick={logout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 border border-slate-200 rounded-lg"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Admin Portal · {navItems.find((n) => n.id === activeTab)?.label}
              </h1>
              <p className="text-xs text-slate-500">
                {backendVerified.authorized
                  ? `Session verified (${backendVerified.verificationSource === 'custom_claim' ? 'Custom Claim' : 'Developer Bootstrap'})`
                  : 'Verified via Firestore Admins Registry'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              refreshProfile();
              loadAllAdminData();
            }}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            {loadingData ? 'Refreshing...' : 'Refresh Data'}
          </button>
        </header>

        <main className="p-6 max-w-6xl w-full mx-auto space-y-6">
          {actionError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}
          {actionMsg && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionMsg}</span>
            </div>
          )}

          {/* OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Approved Teachers</p>
                  <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
                    {activeTeachers.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {teachers.length} total faculty records
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Registered Students</p>
                  <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
                    {students.filter((s) => s.verificationStatus === 'verified').length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {roster.length} authorized roster entries
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Departments &amp; Classes</p>
                  <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
                    {departments.length} / {classes.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {subjects.length} active subjects
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Pending Teacher Invitations</p>
                  <p className="mt-2 text-3xl font-bold text-amber-700 tabular-nums">
                    {pendingInvites.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Awaiting faculty claim</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Pending Student Requests</p>
                  <p className="mt-2 text-3xl font-bold text-amber-700 tabular-nums">
                    {pendingStudents.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Awaiting verification review</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Active Administrators</p>
                  <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
                    {admins.filter((a) => a.status === 'active').length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Super Admin &amp; College Admins</p>
                </div>
              </div>
            </div>
          )}

          {/* TEACHERS */}
          {activeTab === 'teachers' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleAddTeacherAndInvite}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-sky-900" />
                    Add &amp; Invite Teacher
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Full Name"
                      value={tName}
                      onChange={(e) => setTName(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="email"
                      placeholder="Official Email"
                      value={tEmail}
                      onChange={(e) => setTEmail(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Employee ID (e.g. EMP101)"
                      value={tEmpId}
                      onChange={(e) => setTEmpId(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Department ID (e.g. dept_cse)"
                      value={tDept}
                      onChange={(e) => setTDept(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Subjects (comma-separated)"
                      value={tSubjects}
                      onChange={(e) => setTSubjects(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Class IDs (comma-separated)"
                      value={tClasses}
                      onChange={(e) => setTClasses(e.target.value)}
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Create Teacher &amp; Generate Invite
                  </button>
                </form>

                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-sky-900" />
                    Bulk Import Teachers (CSV)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Format: <span className="font-mono">fullName,officialEmail,employeeId,departmentId,subjects(;),classIds(;)</span>
                  </p>
                  <textarea
                    rows={4}
                    value={teacherCsvText}
                    onChange={(e) => setTeacherCsvText(e.target.value)}
                    placeholder="Dr. Priya Nair,priya@college.edu,EMP102,dept_cse,CS301;CS302,class_cse_3a"
                    className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handleTeacherCsvImport}
                    className="px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                  >
                    Import Teacher CSV
                  </button>
                </div>
              </div>

              {/* Teacher Directory */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">Faculty Directory &amp; Invitations</h2>
                </div>
                {teachers.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">No teacher records yet. Add or import teachers above.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                        <tr>
                          <th className="py-3 px-4 font-medium">Employee ID</th>
                          <th className="py-3 px-4 font-medium">Teacher</th>
                          <th className="py-3 px-4 font-medium">Department</th>
                          <th className="py-3 px-4 font-medium">Subjects / Classes</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {teachers.map((t) => {
                          const inv = invitations.find((i) => i.teacherRecordId === t.id);
                          return (
                            <tr key={t.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4 font-mono text-xs tabular-nums">{t.employeeId}</td>
                              <td className="py-3 px-4">
                                <p className="font-medium text-slate-900">{t.fullName}</p>
                                <p className="text-xs text-slate-500">{t.officialEmail}</p>
                                {inv && inv.status === 'pending' && (
                                  <p className="text-xs font-mono text-sky-900 mt-0.5">
                                    Invite: {inv.id} · Code: {inv.inviteCode}
                                  </p>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs">{t.departmentId}</td>
                              <td className="py-3 px-4 text-xs text-slate-600">
                                {t.assignedSubjects.join(', ') || 'None'} · {t.assignedClassIds.join(', ') || 'No classes'}
                              </td>
                              <td className="py-3 px-4 text-xs font-medium">
                                <span
                                  className={
                                    t.status === 'active'
                                      ? 'text-emerald-700'
                                      : t.status === 'invited'
                                        ? 'text-amber-700'
                                        : 'text-red-700'
                                  }
                                >
                                  {t.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleTeacherStatusChange(t, 'active')}
                                  className="text-xs font-medium text-emerald-700 hover:underline"
                                >
                                  Activate
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTeacherStatusChange(t, 'suspended')}
                                  className="text-xs font-medium text-amber-700 hover:underline"
                                >
                                  Suspend
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTeacherStatusChange(t, 'revoked')}
                                  className="text-xs font-medium text-red-700 hover:underline"
                                >
                                  Revoke
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STUDENTS & ROSTER */}
          {activeTab === 'students' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleAddStudentRoster}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <h2 className="text-base font-semibold text-slate-900">
                    Add Authorized Student Roster Entry
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Register Number (e.g. REG2026001)"
                      value={rosterReg}
                      onChange={(e) => setRosterReg(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Student Full Name"
                      value={rosterName}
                      onChange={(e) => setRosterName(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="email"
                      placeholder="Official Student Email"
                      value={rosterEmail}
                      onChange={(e) => setRosterEmail(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Department ID"
                      value={rosterDept}
                      onChange={(e) => setRosterDept(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Class ID"
                      value={rosterClass}
                      onChange={(e) => setRosterClass(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <select
                      value={rosterTeacherUid}
                      onChange={(e) => setRosterTeacherUid(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Assign Mentor Teacher (optional)</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.uid || t.id}>
                          {t.fullName} ({t.employeeId})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Save Roster Entry
                  </button>
                </form>

                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h2 className="text-base font-semibold text-slate-900">
                    Bulk Import Student Roster (CSV)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Format: <span className="font-mono">registerNumber,fullName,email,departmentId,classId,assignedTeacherUid,assignedTeacherName</span>
                  </p>
                  <textarea
                    rows={4}
                    value={studentCsvText}
                    onChange={(e) => setStudentCsvText(e.target.value)}
                    placeholder="REG2026001,Arjun Kumar,arjun@student.edu,dept_cse,class_cse_3a"
                    className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handleStudentCsvImport}
                    className="px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                  >
                    Import Student CSV
                  </button>
                </div>
              </div>

              {/* Pending & Verified Student Accounts */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">
                    Student Accounts &amp; Verification Queue
                  </h2>
                </div>
                {students.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">No student accounts registered yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                        <tr>
                          <th className="py-3 px-4 font-medium">Register No.</th>
                          <th className="py-3 px-4 font-medium">Student</th>
                          <th className="py-3 px-4 font-medium">Class / Dept</th>
                          <th className="py-3 px-4 font-medium">Verification</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {students.map((s) => (
                          <tr key={s.uid} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono text-xs tabular-nums">{s.registerNumber}</td>
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-900">{s.fullName}</p>
                              <p className="text-xs text-slate-500">{s.email}</p>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs">
                              {s.classId} · {s.departmentId}
                            </td>
                            <td className="py-3 px-4 text-xs font-medium">
                              <span
                                className={
                                  s.verificationStatus === 'verified'
                                    ? 'text-emerald-700'
                                    : s.verificationStatus === 'pending'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {s.verificationStatus}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleVerifyStudent(s, 'verified')}
                                className="text-xs font-medium text-emerald-700 hover:underline"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleVerifyStudent(s, 'suspended')}
                                className="text-xs font-medium text-amber-700 hover:underline"
                              >
                                Suspend
                              </button>
                              <button
                                type="button"
                                onClick={() => handleVerifyStudent(s, 'rejected')}
                                className="text-xs font-medium text-red-700 hover:underline"
                              >
                                Reject
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* DEPARTMENTS, CLASSES & SUBJECTS */}
          {activeTab === 'academics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <form
                  onSubmit={handleCreateDepartment}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <h2 className="text-base font-semibold text-slate-900">Create Department</h2>
                  <input
                    type="text"
                    placeholder="Code (e.g. CSE)"
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Department Name"
                    value={deptName}
                    onChange={(e) => setDeptName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Department Head (optional)"
                    value={deptHead}
                    onChange={(e) => setDeptHead(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Add Department
                  </button>
                </form>

                <form
                  onSubmit={handleCreateClass}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <h2 className="text-base font-semibold text-slate-900">Create Class &amp; Section</h2>
                  <input
                    type="text"
                    placeholder="Class Name (e.g. B.Tech CSE 3)"
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Section (e.g. A)"
                      value={classSection}
                      onChange={(e) => setClassSection(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Semester"
                      value={classSemester}
                      onChange={(e) => setClassSemester(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Department ID (e.g. dept_cse)"
                    value={classDeptId}
                    onChange={(e) => setClassDeptId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Add Class &amp; Section
                  </button>
                </form>

                <form
                  onSubmit={handleCreateSubject}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <BookMarked className="w-4 h-4 text-sky-900" />
                    Create Subject
                  </h2>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Code (e.g. CS301)"
                      value={subCode}
                      onChange={(e) => setSubCode(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Class ID"
                      value={subClassId}
                      onChange={(e) => setSubClassId(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Subject Name"
                    value={subName}
                    onChange={(e) => setSubName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Department ID"
                    value={subDeptId}
                    onChange={(e) => setSubDeptId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                  <select
                    value={subTeacherUid}
                    onChange={(e) => setSubTeacherUid(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Assign Subject Teacher (optional)</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.uid || t.id}>
                        {t.fullName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="w-full py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Add Subject
                  </button>
                </form>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Departments</h3>
                  {departments.length === 0 ? (
                    <p className="text-xs text-slate-500">No departments created yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-sm">
                      {departments.map((d) => (
                        <li key={d.id} className="py-2.5 flex items-center justify-between">
                          <div>
                            <p className="font-medium text-slate-900">{d.name}</p>
                            <p className="text-xs font-mono text-slate-500">
                              {d.id} · {d.code}
                            </p>
                          </div>
                          {d.headName && <span className="text-xs text-slate-500">{d.headName}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Classes &amp; Subjects</h3>
                  {classes.length === 0 && subjects.length === 0 ? (
                    <p className="text-xs text-slate-500">No classes or subjects configured yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-sm">
                      {classes.map((c) => (
                        <li key={c.id} className="py-2.5">
                          <p className="font-medium text-slate-900">
                            {c.name} · Section {c.section}
                          </p>
                          <p className="text-xs font-mono text-slate-500">
                            {c.id} · {c.semester} · {c.assignedTeacherUids.length} teachers
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* GOVERNANCE (SUPER ADMIN ONLY) */}
          {activeTab === 'governance' && isSuperAdmin && (
            <div className="space-y-6">
              <form
                onSubmit={handleAppointAdmin}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <h2 className="text-base font-semibold text-slate-900">
                  Appoint College Admin or Transfer Super Admin
                </h2>
                <p className="text-xs text-slate-600">
                  Only the Super Admin can appoint or revoke College Administrators. Developer maintenance accounts and college-appointed administrators are explicitly tracked.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    placeholder="Firebase User UID"
                    value={newAdminUid}
                    onChange={(e) => setNewAdminUid(e.target.value)}
                    required
                    className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                  <input
                    type="email"
                    placeholder="Verified Admin Email"
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    required
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Full Name"
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    required
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <select
                    value={newAdminLevel}
                    onChange={(e) =>
                      setNewAdminLevel(e.target.value as 'college_admin' | 'super_admin')
                    }
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="college_admin">College Admin</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                >
                  Appoint Administrator
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">
                    Administrator Registry
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="py-3 px-4 font-medium">Administrator</th>
                        <th className="py-3 px-4 font-medium">Level</th>
                        <th className="py-3 px-4 font-medium">Classification</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                        <th className="py-3 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {admins.map((a) => (
                        <tr key={a.uid} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{a.fullName}</p>
                            <p className="text-xs text-slate-500">{a.email}</p>
                          </td>
                          <td className="py-3 px-4 text-xs font-mono">{a.level}</td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {a.adminType === 'developer_maintenance'
                              ? 'Developer Maintenance'
                              : 'College Appointed'}
                          </td>
                          <td className="py-3 px-4 text-xs font-medium">
                            <span className={a.status === 'active' ? 'text-emerald-700' : 'text-red-700'}>
                              {a.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleToggleAdminStatus(a)}
                              className="text-xs font-medium text-sky-900 hover:underline"
                            >
                              {a.status === 'active' ? 'Revoke Access' : 'Restore Access'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* AUDIT LOGS (SUPER ADMIN ONLY) */}
          {activeTab === 'audit' && isSuperAdmin && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-base font-semibold text-slate-900">
                  Immutable Administrative Audit Logs
                </h2>
              </div>
              {auditLogs.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No administrative actions logged yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="py-3 px-4 font-medium">Action</th>
                        <th className="py-3 px-4 font-medium">Actor</th>
                        <th className="py-3 px-4 font-medium">Summary</th>
                        <th className="py-3 px-4 font-medium">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono text-xs text-sky-900">{log.action}</td>
                          <td className="py-3 px-4 text-xs text-slate-700">{log.actorEmail}</td>
                          <td className="py-3 px-4 text-xs text-slate-600">{log.summary}</td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                            {log.createdAt?.toDate().toLocaleString() ?? 'Pending'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
