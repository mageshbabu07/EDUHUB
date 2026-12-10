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
  Copy,
  FileSpreadsheet,
  History,
  KeyRound,
  Laptop,
  LogOut,
  Menu,
  Plus,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  clampString,
  findStudentCleanupTargets,
  findTeacherCleanupTargets,
  hasPortalAccess,
  isPrimarySuperAdminEmail,
  isValidEmail,
  matchesAdminIdentityUsername,
  parseStudentCsv,
  parseTeacherCsv,
  sanitizeId,
  verifyAdminInvitationMatch,
} from '../lib/eduhubLogic';
import {
  AcademicClass,
  AdminInvitation,
  AdminRecord,
  AuditLog,
  Department,
  DeviceLock,
  StudentRecord,
  StudentRosterEntry,
  Subject,
  TeacherApplication,
  TeacherInvitation,
  TeacherRecord,
  UserDevice,
  UserProfile,
  UserSession,
} from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';
import { SuperAdminSecurityTabs } from './SuperAdminSecurityTabs';

interface AdminPortalProps {
  onNavigate: (path: string) => void;
}

type AdminTab =
  | 'overview'
  | 'teachers'
  | 'verification'
  | 'students'
  | 'academics'
  | 'status_mgmt'
  | 'governance'
  | 'devices'
  | 'sessions'
  | 'audit'
  | 'settings';

export function AdminPortal({ onNavigate }: AdminPortalProps) {
  const {
    authReady,
    profileLoading,
    firebaseUser,
    securitySettings,
    deviceBindingError,
    sessionTerminatedReason,
    effectiveRole,
    effectiveStatus,
    signInWithGoogle,
    logout,
    getIdToken,
    refreshProfile,
    verifyOrReauthenticateSensitive,
  } = useAuth();

  const [backendVerified, setBackendVerified] = useState<{
    checked: boolean;
    authorized: boolean;
    adminLevel: string | null;
    verificationSource: string | null;
    error?: string;
  }>({ checked: false, authorized: false, adminLevel: null, verificationSource: null });

  const [adminUsername, setAdminUsername] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  // Secondary Admin invitation claim inputs on /admin-portal Gate 3
  const [adminInviteId, setAdminInviteId] = useState('');
  const [adminInviteCode, setAdminInviteCode] = useState('');
  const [adminClaimError, setAdminClaimError] = useState('');
  const [adminClaimBusy, setAdminClaimBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Data state
  const [loadingData, setLoadingData] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');

  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [invitations, setInvitations] = useState<TeacherInvitation[]>([]);
  const [teacherApplications, setTeacherApplications] = useState<TeacherApplication[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [roster, setRoster] = useState<StudentRosterEntry[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [classes, setClasses] = useState<AcademicClass[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [adminInvitations, setAdminInvitations] = useState<AdminInvitation[]>([]);
  const [userDevices, setUserDevices] = useState<UserDevice[]>([]);
  const [deviceLocks, setDeviceLocks] = useState<DeviceLock[]>([]);
  const [userSessions, setUserSessions] = useState<UserSession[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [reviewNotesMap, setReviewNotesMap] = useState<Record<string, string>>({});

  // Forms
  const [tName, setTName] = useState('');
  const [tEmail, setTEmail] = useState('');
  const [tEmpId, setTEmpId] = useState('');
  const [tDept, setTDept] = useState('dept_cse');
  const [tSubjects, setTSubjects] = useState('');
  const [tClasses, setTClasses] = useState('class_cse_3a');
  const [teacherCsvText, setTeacherCsvText] = useState('');

  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [showTeacherCsv, setShowTeacherCsv] = useState(false);
  const [showStudentCsv, setShowStudentCsv] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<{
    kind: 'teacher' | 'student' | 'roster';
    id: string;
  } | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);

  const [studentCsvText, setStudentCsvText] = useState('');
  const [rosterReg, setRosterReg] = useState('');
  const [rosterName, setRosterName] = useState('');
  const [rosterEmail, setRosterEmail] = useState('');
  const [rosterDept, setRosterDept] = useState('dept_cse');
  const [rosterClass, setRosterClass] = useState('class_cse_3a');
  const [rosterTeacherId, setRosterTeacherId] = useState('');

  // Quick per-teacher allocation form inputs
  const [allocReg, setAllocReg] = useState('');
  const [allocName, setAllocName] = useState('');
  const [allocEmail, setAllocEmail] = useState('');
  const [allocClassId, setAllocClassId] = useState('class_cse_3a');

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

  const isClientAdmin = hasPortalAccess(effectiveRole, effectiveStatus, 'admin');
  const isSuperAdmin = hasPortalAccess(effectiveRole, effectiveStatus, 'super_admin');

  // Reset activeTab if the signed-in account switches or loses Super Admin privileges
  useEffect(() => {
    const superOnlyTabs: AdminTab[] = [
      'status_mgmt',
      'governance',
      'devices',
      'sessions',
      'audit',
      'settings',
    ];
    if (!isSuperAdmin && superOnlyTabs.includes(activeTab)) {
      setActiveTab('overview');
    }
  }, [isSuperAdmin, activeTab]);

  useEffect(() => {
    setActiveTab('overview');
    setActionError('');
    setActionMsg('');
  }, [firebaseUser?.uid]);

  // Verify backend Admin session via /api/admin/verify-session
  useEffect(() => {
    let cancelled = false;
    async function verifyBackend() {
      if (!authReady) {
        return;
      }
      if (!firebaseUser) {
        setBackendVerified({ checked: true, authorized: false, adminLevel: null, verificationSource: null });
        return;
      }
      setBackendVerified((prev) => ({
        ...prev,
        checked: false,
        error: undefined,
      }));
      try {
        const token = await getIdToken();
        if (!token) {
          if (!cancelled) {
            setBackendVerified({
              checked: true,
              authorized: false,
              adminLevel: null,
              verificationSource: 'firestore_registry_required',
            });
          }
          return;
        }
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
      const [tSnap, invSnap, appSnap, sSnap, rSnap, dSnap, cSnap, subSnap] = await Promise.all([
        getDocs(query(collection(db, 'teachers'), limit(200))),
        getDocs(query(collection(db, 'teacherInvitations'), limit(200))),
        getDocs(query(collection(db, 'teacherApplications'), limit(200))),
        getDocs(query(collection(db, 'students'), limit(200))),
        getDocs(query(collection(db, 'studentRoster'), limit(200))),
        getDocs(query(collection(db, 'departments'), limit(200))),
        getDocs(query(collection(db, 'classes'), limit(200))),
        getDocs(query(collection(db, 'subjects'), limit(200))),
      ]);

      setTeachers(tSnap.docs.map((d) => d.data() as TeacherRecord));
      setInvitations(invSnap.docs.map((d) => d.data() as TeacherInvitation));
      setTeacherApplications(appSnap.docs.map((d) => d.data() as TeacherApplication));
      setStudents(sSnap.docs.map((d) => d.data() as StudentRecord));
      setRoster(rSnap.docs.map((d) => d.data() as StudentRosterEntry));
      setDepartments(dSnap.docs.map((d) => d.data() as Department));
      setClasses(cSnap.docs.map((d) => d.data() as AcademicClass));
      setSubjects(subSnap.docs.map((d) => d.data() as Subject));

      if (isSuperAdmin) {
        const [uSnap, admSnap, admInvSnap, devSnap, lockSnap, sessSnap, logSnap] = await Promise.all([
          getDocs(query(collection(db, 'users'), limit(250))),
          getDocs(query(collection(db, 'admins'), limit(100))),
          getDocs(query(collection(db, 'adminInvitations'), limit(100))),
          getDocs(query(collection(db, 'userDevices'), limit(250))),
          getDocs(query(collection(db, 'deviceLocks'), limit(250))),
          getDocs(query(collection(db, 'userSessions'), limit(250))),
          getDocs(query(collection(db, 'auditLogs'), limit(200))),
        ]);

        setUsersList(uSnap.docs.map((d) => d.data() as UserProfile));
        setAdmins(admSnap.docs.map((d) => d.data() as AdminRecord));
        setAdminInvitations(admInvSnap.docs.map((d) => d.data() as AdminInvitation));
        setUserDevices(devSnap.docs.map((d) => d.data() as UserDevice));
        setDeviceLocks(lockSnap.docs.map((d) => d.data() as DeviceLock));

        const sessions = sessSnap.docs.map((d) => d.data() as UserSession);
        sessions.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setUserSessions(sessions);

        const logs = logSnap.docs.map((d) => d.data() as AuditLog);
        logs.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setAuditLogs(logs.slice(0, 150));
      } else {
        setAdmins([]);
        setUsersList([]);
        setAdminInvitations([]);
        setUserDevices([]);
        setDeviceLocks([]);
        setUserSessions([]);
        setAuditLogs([]);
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
      await signInWithGoogle(loginEmail.trim().toLowerCase() || undefined);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleAdminIdentityLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const cleanUsername = adminUsername.trim();
    const cleanEmail = loginEmail.trim().toLowerCase();

    if (cleanUsername.length < 2) {
      setLoginError('Please enter your Administrator username or full name.');
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      setLoginError('Please enter a valid Administrator email address.');
      return;
    }

    setLoginBusy(true);
    try {
      let signedIn = auth.currentUser;
      if (!signedIn || (signedIn.email || '').trim().toLowerCase() !== cleanEmail) {
        signedIn = await signInWithGoogle(cleanEmail);
      }
      const verifiedEmail = (signedIn.email || '').trim().toLowerCase();
      if (verifiedEmail !== cleanEmail) {
        await logout();
        setLoginError(
          `Signed-in account (${verifiedEmail}) does not match the entered Admin email (${cleanEmail}).`
        );
        return;
      }

      const token = await signedIn.getIdToken();
      const verifyResp = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const verifyData = await verifyResp.json().catch(() => ({}));
      if (!verifyResp.ok || !verifyData.verified) {
        await logout();
        setLoginError(verifyData.error || 'Backend email verification failed.');
        return;
      }

      const [adminSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'admins', signedIn.uid)),
        getDoc(doc(db, 'users', signedIn.uid)).catch(() => null),
      ]);
      const adminData = adminSnap.exists() ? (adminSnap.data() as AdminRecord) : null;
      const userData = userSnap && userSnap.exists() ? (userSnap.data() as UserProfile) : null;

      const isBootstrappedSuper = signedIn.emailVerified && isPrimarySuperAdminEmail(cleanEmail);
      const hasActiveAdminRecord =
        Boolean(adminData && adminData.status === 'active' && adminData.email.trim().toLowerCase() === cleanEmail);

      if (!isBootstrappedSuper && !hasActiveAdminRecord) {
        await logout();
        setLoginError(
          `Access denied: ${cleanEmail} is not registered as an active Administrator in EduHub.`
        );
        return;
      }

      const usernameMatched = matchesAdminIdentityUsername({
        enteredUsername: cleanUsername,
        email: cleanEmail,
        candidateNames: [
          adminData?.fullName,
          userData?.fullName,
          signedIn.displayName,
          isBootstrappedSuper ? 'Developer Super Admin' : undefined,
        ],
      });

      if (!usernameMatched) {
        await logout();
        setLoginError(
          `Admin verification failed: username "${cleanUsername}" does not match the Admin Portal record for ${cleanEmail}.`
        );
        return;
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Admin verification failed.');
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
    const cleanEmail = tEmail.trim().toLowerCase();
    const cleanSubjects = tSubjects
      .split(',')
      .map((s) => clampString(s, 80))
      .filter(Boolean)
      .slice(0, 20);
    const cleanClasses = tClasses
      .split(',')
      .map((c) => sanitizeId(c))
      .filter(Boolean)
      .slice(0, 20);

    try {
      const existingTeacherSnap = await getDoc(doc(db, 'teachers', teacherId));
      const batch = writeBatch(db);
      if (existingTeacherSnap.exists()) {
        const prevTeacher = existingTeacherSnap.data() as TeacherRecord;
        const prevStatus = prevTeacher.status;
        batch.update(doc(db, 'teachers', teacherId), {
          employeeId: clampString(tEmpId, 40),
          fullName: clampString(tName, 120),
          officialEmail: cleanEmail,
          departmentId: sanitizeId(tDept),
          assignedSubjects: cleanSubjects,
          assignedClassIds: cleanClasses,
          status:
            prevStatus === 'suspended' || prevStatus === 'revoked'
              ? prevStatus
              : prevTeacher.uid
                ? 'active'
                : 'invited',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'teachers', teacherId), {
          id: teacherId,
          employeeId: clampString(tEmpId, 40),
          fullName: clampString(tName, 120),
          officialEmail: cleanEmail,
          departmentId: sanitizeId(tDept),
          assignedSubjects: cleanSubjects,
          assignedClassIds: cleanClasses,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(doc(db, 'teacherInvitations', inviteId), {
        id: inviteId,
        teacherRecordId: teacherId,
        officialEmail: cleanEmail,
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
        `Authorised teacher ${tName} (${cleanEmail}) and issued invitation ${inviteId}`
      );
      setTName('');
      setTEmail('');
      setTEmpId('');
      setTSubjects('');
      setSelectedTeacherId(teacherId);
      setActionMsg(
        `Teacher ${tName} is authorised and invited (becomes Active once they access EduHub). Share Invitation Code: ${inviteCode}`
      );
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
      const stamp = Date.now().toString(36);
      const limitedRows = parsed.rows.slice(0, 50);
      const existingSnaps = await Promise.all(
        limitedRows.map((row) => getDoc(doc(db, 'teachers', sanitizeId(`t_${row.employeeId}`))))
      );

      limitedRows.forEach((row, idx) => {
        const teacherId = sanitizeId(`t_${row.employeeId}`);
        const inviteId = sanitizeId(`inv_${row.employeeId}_${stamp}_${idx}`);
        const inviteCode = `EDU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        if (existingSnaps[idx].exists()) {
          const prevTeacher = existingSnaps[idx].data() as TeacherRecord;
          const prevStatus = prevTeacher.status;
          batch.update(doc(db, 'teachers', teacherId), {
            employeeId: row.employeeId,
            fullName: row.fullName,
            officialEmail: row.officialEmail,
            departmentId: row.departmentId,
            assignedSubjects: row.assignedSubjects,
            assignedClassIds: row.assignedClassIds,
            status:
              prevStatus === 'suspended' || prevStatus === 'revoked'
                ? prevStatus
                : prevTeacher.uid
                  ? 'active'
                  : 'invited',
            updatedAt: serverTimestamp(),
          });
        } else {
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
        }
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
      });
      await batch.commit();
      await recordAudit(
        'IMPORT_TEACHERS_CSV',
        'teacher',
        'batch',
        `Imported ${limitedRows.length} teacher records via CSV`
      );
      setTeacherCsvText('');
      setActionMsg(
        `Imported ${limitedRows.length} teachers.${parsed.errors.length ? ` Skipped ${parsed.errors.length} invalid rows.` : ''}`
      );
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Teacher CSV import failed.');
    }
  };

  const handleTeacherStatusChange = async (
    teacher: TeacherRecord,
    nextStatus: 'invited' | 'active' | 'suspended' | 'revoked'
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
        const userSnap = await getDoc(doc(db, 'users', teacher.uid));
        if (userSnap.exists()) {
          batch.update(doc(db, 'users', teacher.uid), {
            status: nextStatus === 'active' || nextStatus === 'invited' ? 'active' : nextStatus,
            updatedAt: serverTimestamp(),
          });
        }
        if (nextStatus === 'active') {
          for (const clsId of teacher.assignedClassIds) {
            const cls = classes.find((c) => c.id === clsId);
            if (cls && !cls.assignedTeacherUids.includes(teacher.uid)) {
              batch.update(doc(db, 'classes', cls.id), {
                assignedTeacherUids: [...cls.assignedTeacherUids, teacher.uid].slice(0, 20),
                updatedAt: serverTimestamp(),
              });
            }
          }
        }
      }
      await batch.commit();
      await recordAudit(
        'AUTHORISE_TEACHER',
        'teacher',
        teacher.id,
        `Authorised teacher ${teacher.fullName} (${nextStatus})`
      );
      setActionMsg(
        !teacher.uid
          ? `Teacher ${teacher.fullName} authorised. Status will become Active once they sign in and access EduHub.`
          : `Teacher ${teacher.fullName} is now ${nextStatus}.`
      );
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleAuthoriseRoster = async (entry: StudentRosterEntry) => {
    setActionError('');
    setActionMsg('');
    try {
      const targetStatus = entry.claimedByUid ? 'claimed' : 'authorized';
      await updateDoc(doc(db, 'studentRoster', entry.registerNumber), {
        status: targetStatus,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'AUTHORISE_STUDENT_ROSTER',
        'studentRoster',
        entry.registerNumber,
        `Authorised student roster entry ${entry.fullName} (${entry.registerNumber})`
      );
      setActionMsg(
        entry.claimedByUid
          ? `Student ${entry.fullName} authorised and Active.`
          : `Student ${entry.fullName} authorised. They will show as Active once they access EduHub.`
      );
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to authorise student roster entry.');
    }
  };

  const commitBatchOps = async (
    ops: Array<(batch: ReturnType<typeof writeBatch>) => void>
  ) => {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((fn) => fn(batch));
      await batch.commit();
    }
  };

  const handleRemoveTeacher = async (teacher: TeacherRecord) => {
    setActionError('');
    setActionMsg('');
    const opKey = `teacher:${teacher.id}`;
    setRemovingKey(opKey);
    try {
      const cleanup = findTeacherCleanupTargets({
        teacher,
        invitations,
        classes,
        subjects,
        roster,
        students,
      });

      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      ops.push((b) => b.delete(doc(db, 'teachers', teacher.id)));

      for (const invId of cleanup.invitationIdsToDelete) {
        ops.push((b) => b.delete(doc(db, 'teacherInvitations', invId)));
      }
      for (const clsUpdate of cleanup.classUpdates) {
        ops.push((b) =>
          b.update(doc(db, 'classes', clsUpdate.id), {
            assignedTeacherUids: clsUpdate.nextAssignedTeacherUids,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const subId of cleanup.subjectIdsToUnlink) {
        ops.push((b) =>
          b.update(doc(db, 'subjects', subId), {
            teacherUid: '',
            teacherName: '',
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const reg of cleanup.rosterRegsToUnlink) {
        ops.push((b) =>
          b.update(doc(db, 'studentRoster', reg), {
            assignedTeacherId: '',
            assignedTeacherUid: '',
            assignedTeacherName: '',
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const stuUid of cleanup.studentUidsToUnlink) {
        ops.push((b) =>
          b.update(doc(db, 'students', stuUid), {
            assignedTeacherId: '',
            assignedTeacherUid: '',
            assignedTeacherName: '',
            updatedAt: serverTimestamp(),
          })
        );
      }

      if (teacher.uid) {
        const isActiveAdminAccount = admins.some(
          (a) => a.uid === teacher.uid && a.status === 'active'
        );
        if (!isActiveAdminAccount) {
          const userSnap = await getDoc(doc(db, 'users', teacher.uid));
          if (userSnap.exists()) {
            const role = userSnap.data()?.role;
            if (role !== 'super_admin' && role !== 'college_admin') {
              ops.push((b) =>
                b.update(doc(db, 'users', teacher.uid as string), {
                  role: 'pending',
                  status: 'pending',
                  teacherRecordId: '',
                  invitationId: '',
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }
        }
      }

      await commitBatchOps(ops);
      await recordAudit(
        'REMOVE_TEACHER',
        'teacher',
        teacher.id,
        `Removed teacher ${teacher.fullName} (${teacher.officialEmail}) and cleaned up ${cleanup.invitationIdsToDelete.length} invitation(s)`
      );
      if (selectedTeacherId === teacher.id) {
        setSelectedTeacherId('');
      }
      setConfirmRemove(null);
      setActionMsg(`Removed teacher ${teacher.fullName} and unlinked their assigned records.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to remove teacher.');
    } finally {
      setRemovingKey(null);
    }
  };

  const handleRemoveStudent = async (params: {
    student?: StudentRecord;
    rosterEntry?: StudentRosterEntry;
  }) => {
    setActionError('');
    setActionMsg('');
    const target = params.student
      ? {
          uid: params.student.uid,
          registerNumber: params.student.registerNumber,
          email: params.student.email,
        }
      : params.rosterEntry
        ? {
            registerNumber: params.rosterEntry.registerNumber,
            correctedRegisterNumber: params.rosterEntry.correctedRegisterNumber,
            email: params.rosterEntry.email,
            claimedByUid: params.rosterEntry.claimedByUid,
          }
        : null;

    if (!target) return;
    const label = params.student?.fullName || params.rosterEntry?.fullName || target.registerNumber;
    const opKey = params.student ? `student:${params.student.uid}` : `roster:${target.registerNumber}`;
    setRemovingKey(opKey);

    try {
      const cleanup = findStudentCleanupTargets({ target, roster, students });
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

      for (const reg of cleanup.rosterRegsToDelete) {
        ops.push((b) => b.delete(doc(db, 'studentRoster', reg)));
      }
      for (const stuUid of cleanup.studentUidsToDelete) {
        const stuSnap = await getDoc(doc(db, 'students', stuUid));
        if (stuSnap.exists()) {
          ops.push((b) => b.delete(doc(db, 'students', stuUid)));
        }
      }
      for (const userUid of cleanup.userUidsToRevoke) {
        const isActiveAdminAccount = admins.some(
          (a) => a.uid === userUid && a.status === 'active'
        );
        if (!isActiveAdminAccount) {
          const userSnap = await getDoc(doc(db, 'users', userUid));
          if (userSnap.exists()) {
            const role = userSnap.data()?.role;
            if (role !== 'super_admin' && role !== 'college_admin' && role !== 'teacher') {
              ops.push((b) =>
                b.update(doc(db, 'users', userUid), {
                  role: 'pending',
                  status: 'pending',
                  registerNumber: '',
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }
        }
      }

      await commitBatchOps(ops);
      await recordAudit(
        'REMOVE_STUDENT',
        params.student ? 'student' : 'studentRoster',
        params.student?.uid || target.registerNumber,
        `Removed student ${label} (${target.registerNumber})`
      );
      setConfirmRemove(null);
      setActionMsg(`Removed student ${label} (${target.registerNumber}) from EduHub.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to remove student.');
    } finally {
      setRemovingKey(null);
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

    const matchedTeacher = teachers.find(
      (t) => t.id === rosterTeacherId || (t.uid && t.uid === rosterTeacherId)
    );
    try {
      await setDoc(doc(db, 'studentRoster', reg), {
        registerNumber: reg,
        fullName: clampString(rosterName, 120),
        email: rosterEmail.trim().toLowerCase(),
        departmentId: sanitizeId(rosterDept),
        classId: sanitizeId(rosterClass),
        assignedTeacherId: matchedTeacher?.id || '',
        assignedTeacherUid: matchedTeacher?.uid || '',
        assignedTeacherName: matchedTeacher?.fullName || '',
        status: 'authorized',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'ADD_STUDENT_ROSTER',
        'studentRoster',
        reg,
        `Allocated ${rosterName} (${reg}) to ${matchedTeacher?.fullName || 'unassigned'}`
      );
      setRosterReg('');
      setRosterName('');
      setRosterEmail('');
      setActionMsg(`Authorized roster allocation ${reg} saved.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save roster entry.');
    }
  };

  const handleAllocateStudentToSelectedTeacher = async (
    e: React.FormEvent,
    teacher: TeacherRecord
  ) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    const reg = sanitizeId(allocReg);
    if (reg.length < 3 || allocName.trim().length < 2 || !isValidEmail(allocEmail)) {
      setActionError('Provide a valid register number, student full name, and official email.');
      return;
    }
    const targetClass = sanitizeId(allocClassId || teacher.assignedClassIds[0] || 'class_cse_3a');
    try {
      await setDoc(doc(db, 'studentRoster', reg), {
        registerNumber: reg,
        fullName: clampString(allocName, 120),
        email: allocEmail.trim().toLowerCase(),
        departmentId: teacher.departmentId,
        classId: targetClass,
        assignedTeacherId: teacher.id,
        assignedTeacherUid: teacher.uid || '',
        assignedTeacherName: teacher.fullName,
        status: 'authorized',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'ALLOCATE_STUDENT_TO_TEACHER',
        'studentRoster',
        reg,
        `Allocated student ${allocName} (${reg}) to teacher ${teacher.fullName}`
      );
      setAllocReg('');
      setAllocName('');
      setAllocEmail('');
      setActionMsg(`Allocated ${allocName} (${reg}) to ${teacher.fullName}. They can now log in and be verified.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to allocate student.');
    }
  };

  const handleReassignStudentTeacher = async (
    student: StudentRecord,
    teacherId: string
  ) => {
    setActionError('');
    setActionMsg('');
    const matchedTeacher = teachers.find((t) => t.id === teacherId);
    if (!matchedTeacher) return;
    try {
      await updateDoc(doc(db, 'students', student.uid), {
        assignedTeacherId: matchedTeacher.id,
        assignedTeacherUid: matchedTeacher.uid || '',
        assignedTeacherName: matchedTeacher.fullName,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'REASSIGN_STUDENT_TEACHER',
        'student',
        student.uid,
        `Allocated student ${student.fullName} (${student.registerNumber}) to ${matchedTeacher.fullName}`
      );
      setActionMsg(`Allocated ${student.fullName} to ${matchedTeacher.fullName}.`);
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to allocate student to teacher.');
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
        const matchedTeacher = teachers.find(
          (t) =>
            (row.assignedTeacherUid &&
              (t.uid === row.assignedTeacherUid || t.id === row.assignedTeacherUid || t.employeeId === row.assignedTeacherUid)) ||
            (row.assignedTeacherName && t.fullName.toLowerCase() === row.assignedTeacherName.toLowerCase())
        );
        batch.set(doc(db, 'studentRoster', row.registerNumber), {
          registerNumber: row.registerNumber,
          fullName: row.fullName,
          email: row.email,
          departmentId: row.departmentId,
          classId: row.classId,
          assignedTeacherId: matchedTeacher?.id || row.assignedTeacherUid || '',
          assignedTeacherUid: matchedTeacher?.uid || '',
          assignedTeacherName: matchedTeacher?.fullName || row.assignedTeacherName || '',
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

  const handleReviewTeacherApplication = async (
    app: TeacherApplication,
    decision: 'approved' | 'rejected'
  ) => {
    if (!firebaseUser) return;
    setActionError('');
    setActionMsg('');
    const note = clampString(reviewNotesMap[app.uid] || '', 400);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'teacherApplications', app.uid), {
        status: decision,
        reviewedByUid: firebaseUser.uid,
        reviewNotes: note,
        updatedAt: serverTimestamp(),
      });

      if (decision === 'approved') {
        const teacherId = sanitizeId(`t_${app.employeeId}`);
        const parsedSubjects = (app.requestedSubjects || '')
          .split(',')
          .map((s) => clampString(s, 80))
          .filter(Boolean)
          .slice(0, 20);
        const existingTSnap = await getDoc(doc(db, 'teachers', teacherId));
        if (existingTSnap.exists()) {
          batch.update(doc(db, 'teachers', teacherId), {
            uid: app.uid,
            fullName: app.fullName,
            officialEmail: app.officialEmail,
            departmentId: app.departmentId,
            status: 'active',
            verificationStatus: 'approved',
            verifiedByUid: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'teachers', teacherId), {
            id: teacherId,
            uid: app.uid,
            employeeId: app.employeeId,
            fullName: app.fullName,
            officialEmail: app.officialEmail,
            departmentId: app.departmentId,
            assignedSubjects: parsedSubjects,
            assignedClassIds: [],
            status: 'active',
            verificationStatus: 'approved',
            verifiedByUid: firebaseUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const userSnap = await getDoc(doc(db, 'users', app.uid));
        if (userSnap.exists()) {
          batch.update(doc(db, 'users', app.uid), {
            fullName: app.fullName,
            role: 'teacher',
            status: 'active',
            departmentId: app.departmentId,
            teacherRecordId: teacherId,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'users', app.uid), {
            uid: app.uid,
            email: app.officialEmail,
            fullName: app.fullName,
            role: 'teacher',
            status: 'active',
            departmentId: app.departmentId,
            teacherRecordId: teacherId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      await recordAudit(
        decision === 'approved' ? 'APPROVE_TEACHER_VERIFICATION' : 'REJECT_TEACHER_VERIFICATION',
        'teacherApplication',
        app.uid,
        `${decision === 'approved' ? 'Approved' : 'Rejected'} teacher application for ${app.fullName} (${app.officialEmail})${note ? ` · Note: ${note}` : ''}`
      );
      setActionMsg(
        `Teacher verification application for ${app.fullName} has been ${decision}.`
      );
      await loadAllAdminData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to review teacher application.');
    }
  };

  const handleClaimAdminInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setAdminClaimError('');
    if (!firebaseUser.emailVerified) {
      setAdminClaimError('Please verify your institutional email before claiming a Secondary Admin invitation.');
      return;
    }
    const cleanId = sanitizeId(adminInviteId);
    if (!cleanId || adminInviteCode.trim().length < 4) {
      setAdminClaimError('Enter both your Invitation ID and Invitation Code issued by the Super Admin.');
      return;
    }

    setAdminClaimBusy(true);
    try {
      const invRef = doc(db, 'adminInvitations', cleanId);
      const invSnap = await getDoc(invRef);
      const inv = invSnap.exists() ? (invSnap.data() as AdminInvitation) : null;

      const check = verifyAdminInvitationMatch({
        userEmail: firebaseUser.email || '',
        inviteCodeInput: adminInviteCode,
        invitation: inv,
      });
      if (!check.valid || !inv) {
        setAdminClaimError(check.reason);
        setAdminClaimBusy(false);
        return;
      }

      const existingUserSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
      const batch = writeBatch(db);
      batch.update(invRef, {
        status: 'accepted',
        claimedByUid: firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'admins', firebaseUser.uid), {
        uid: firebaseUser.uid,
        email: (firebaseUser.email || '').toLowerCase(),
        fullName: inv.fullName,
        level: 'college_admin',
        adminType: 'college_appointed',
        status: 'active',
        appointedByUid: inv.createdByUid,
        invitationId: inv.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (existingUserSnap.exists()) {
        batch.update(doc(db, 'users', firebaseUser.uid), {
          fullName: inv.fullName,
          role: 'college_admin',
          status: 'active',
          invitationId: inv.id,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'users', firebaseUser.uid), {
          uid: firebaseUser.uid,
          email: (firebaseUser.email || '').toLowerCase(),
          fullName: inv.fullName,
          role: 'college_admin',
          status: 'active',
          invitationId: inv.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await refreshProfile();
    } catch (err) {
      setAdminClaimError(
        err instanceof Error
          ? err.message
          : 'Could not verify Secondary Admin invitation. Confirm you signed in with the exact invited email.'
      );
    } finally {
      setAdminClaimBusy(false);
    }
  };

  // --- Gate 1: Loading (wait for Auth, Firestore role record, and backend token check) ---
  if (!authReady || profileLoading || (Boolean(firebaseUser) && !backendVerified.checked)) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Verifying Administrator session and Firestore role...</p>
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
            Verify your Administrator username and email against EduHub Admin Portal records before entering.
          </p>

          {loginError && (
            <div className="mt-4 p-3 bg-red-950/70 border border-red-800 rounded-lg text-sm text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleAdminIdentityLogin} className="mt-5 space-y-3.5">
            <div>
              <label htmlFor="admin-username" className="block text-xs font-medium text-slate-300">
                Admin Username
              </label>
              <input
                id="admin-username"
                type="text"
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value)}
                placeholder="Enter your Admin Portal username"
                required
                className="mt-1 w-full px-3.5 py-2 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white placeholder-slate-500"
              />
            </div>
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
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 px-4 bg-sky-700 hover:bg-sky-600 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60"
            >
              {loginBusy ? 'Verifying Admin Email & Username...' : 'Verify & Enter EduHub Admin Portal'}
            </button>
          </form>

          <button
            type="button"
            disabled={loginBusy}
            onClick={handleAdminGoogleLogin}
            className="mt-4 w-full py-2.5 px-4 bg-white text-slate-900 text-sm font-semibold rounded-lg hover:bg-slate-100 transition-colors disabled:opacity-60"
          >
            Quick Sign In with Authorized Google Account
          </button>

          <div className="mt-5 flex items-center justify-between text-xs text-slate-400">
            <button type="button" onClick={() => onNavigate('/')} className="hover:text-white">
              Student / Teacher Login
            </button>
            <button type="button" onClick={() => onNavigate('/register')} className="hover:text-white">
              Verify &amp; Register
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Gate 3: Access Denied for Non-Admins (checked both client Firestore & backend ID token) ---
  const isBackendOrFirestoreAdmin =
    isClientAdmin || (backendVerified.authorized && effectiveStatus !== 'suspended' && effectiveStatus !== 'revoked');
  if (!isBackendOrFirestoreAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm space-y-5">
          <div className="w-10 h-10 rounded-lg bg-red-50 text-red-700 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Admin Portal Access Denied
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {deviceBindingError ||
                sessionTerminatedReason ||
                `The account ${firebaseUser.email} does not hold active Super Admin or Secondary Admin privileges.`}
            </p>
            {backendVerified.error && !isClientAdmin && (
              <p className="mt-2 text-xs text-red-700">{backendVerified.error}</p>
            )}
          </div>

          <form onSubmit={handleClaimAdminInvitation} className="pt-4 border-t border-slate-200 space-y-3">
            <p className="text-xs font-semibold text-slate-800">
              Invited Secondary Admin? Claim Your Official Invitation
            </p>
            {adminClaimError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
                {adminClaimError}
              </p>
            )}
            <input
              type="text"
              placeholder="Admin Invitation ID (adm_inv_...)"
              value={adminInviteId}
              onChange={(e) => setAdminInviteId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Invitation Code (ADM-...)"
              value={adminInviteCode}
              onChange={(e) => setAdminInviteCode(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={adminClaimBusy}
              className="w-full py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              {adminClaimBusy ? 'Verifying Invitation...' : 'Verify & Activate Secondary Admin'}
            </button>
          </form>

          <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-100">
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
  const pendingTeacherApps = teacherApplications.filter((a) => a.status === 'pending');
  const pendingStudents = students.filter((s) => s.verificationStatus === 'pending');
  const activeTeachers = teachers.filter((t) => t.status === 'active' && Boolean(t.uid));

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode; superOnly?: boolean }> = [
    { id: 'overview', label: 'Overview', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'teachers', label: 'Teachers', icon: <Users className="w-4 h-4" /> },
    {
      id: 'verification',
      label: `Teacher Verification${pendingTeacherApps.length ? ` (${pendingTeacherApps.length})` : ''}`,
      icon: <UserCheck className="w-4 h-4" />,
    },
    { id: 'students', label: 'Students & Roster', icon: <Users className="w-4 h-4" /> },
    { id: 'academics', label: 'Departments & Classes', icon: <Building2 className="w-4 h-4" /> },
    { id: 'status_mgmt', label: 'User Status', icon: <UserCog className="w-4 h-4" />, superOnly: true },
    { id: 'governance', label: 'Admin Management', icon: <KeyRound className="w-4 h-4" />, superOnly: true },
    { id: 'devices', label: 'Device Management', icon: <Laptop className="w-4 h-4" />, superOnly: true },
    { id: 'sessions', label: 'Active Sessions', icon: <Radio className="w-4 h-4" />, superOnly: true },
    { id: 'audit', label: 'Activity Logs', icon: <History className="w-4 h-4" />, superOnly: true },
    { id: 'settings', label: 'Security Settings', icon: <Sliders className="w-4 h-4" />, superOnly: true },
  ];

  const coreNav = navItems.filter((i) => !i.superOnly);
  const superNav = navItems.filter((i) => i.superOnly);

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
          <p className="text-xs font-semibold text-sky-900">
            {isSuperAdmin ? 'Super Admin (Primary Owner)' : 'Secondary Admin'}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
            {firebaseUser.displayName || firebaseUser.email}
          </p>
          <p className="text-xs text-slate-500 truncate">{firebaseUser.email}</p>
        </div>

        <nav className="p-3 space-y-1">
          {coreNav.map((item) => (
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

          {isSuperAdmin && (
            <div className="pt-3 mt-3 border-t border-slate-200 space-y-1">
              <p className="px-3 pb-1 text-[11px] font-semibold text-slate-400">
                Super Admin Security
              </p>
              {superNav.map((item) => (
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
            </div>
          )}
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
          {!isSuperAdmin && (
            <div className="p-3.5 bg-slate-100 border border-slate-200 rounded-lg text-xs text-slate-700">
              Signed in as <strong>Secondary Admin</strong>. You can manage teachers, approve/reject teacher verification requests, and manage student allocations. Account deactivation, admin management, device resets, session revocation, and system security settings are reserved exclusively for the Super Admin.
            </div>
          )}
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
                    {isSuperAdmin ? admins.filter((a) => a.status === 'active').length : 'Verified'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {isSuperAdmin ? 'Super Admin & College Admins' : 'Secondary Admin Session Active'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TEACHERS & PER-TEACHER STUDENT ALLOCATION */}
          {activeTab === 'teachers' && (() => {
            const selectedTeacher =
              teachers.find((t) => t.id === selectedTeacherId) ?? teachers[0] ?? null;

            const teacherAllocatedRoster = selectedTeacher
              ? roster.filter(
                  (r) =>
                    r.assignedTeacherId === selectedTeacher.id ||
                    (selectedTeacher.uid && r.assignedTeacherUid === selectedTeacher.uid)
                )
              : [];
            const teacherAllocatedStudents = selectedTeacher
              ? students.filter(
                  (s) =>
                    s.assignedTeacherId === selectedTeacher.id ||
                    (selectedTeacher.uid && s.assignedTeacherUid === selectedTeacher.uid)
                )
              : [];

            return (
              <div className="space-y-6">
                {/* Clean Invite Form + Optional CSV Toggle */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                        <Plus className="w-4 h-4 text-sky-900" />
                        Authorise &amp; Invite Teacher
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Only Admins can authorise and invite teachers. A teacher shows as Active only after they sign in and access EduHub.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTeacherCsv((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      {showTeacherCsv ? 'Hide CSV Import' : 'Bulk Import CSV'}
                    </button>
                  </div>

                  <form onSubmit={handleAddTeacherAndInvite} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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
                      Authorise &amp; Invite Teacher
                    </button>
                  </form>

                  {showTeacherCsv && (
                    <div className="pt-4 border-t border-slate-200 space-y-2">
                      <p className="text-xs text-slate-500">
                        CSV Format: <span className="font-mono">fullName,officialEmail,employeeId,departmentId,subjects(;),classIds(;)</span>
                      </p>
                      <textarea
                        rows={3}
                        value={teacherCsvText}
                        onChange={(e) => setTeacherCsvText(e.target.value)}
                        placeholder="Dr. Priya Nair,priya@college.edu,EMP102,dept_cse,CS301;CS302,class_cse_3a"
                        className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={handleTeacherCsvImport}
                        className="px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                      >
                        Import Teacher CSV
                      </button>
                    </div>
                  )}
                </div>

                {/* Clean Teacher Directory */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">Faculty Directory</h2>
                      <p className="text-xs text-slate-500">
                        Select a teacher to inspect or allocate their students.
                      </p>
                    </div>
                  </div>
                  {teachers.length === 0 ? (
                    <p className="p-6 text-sm text-slate-500">No teacher records yet. Invite a teacher above.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                          <tr>
                            <th className="py-3 px-4 font-medium">Employee ID</th>
                            <th className="py-3 px-4 font-medium">Teacher</th>
                            <th className="py-3 px-4 font-medium">Department</th>
                            <th className="py-3 px-4 font-medium">Allocated Students</th>
                            <th className="py-3 px-4 font-medium">Status</th>
                            <th className="py-3 px-4 font-medium text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {teachers.map((t) => {
                            const inv = invitations.find((i) => i.teacherRecordId === t.id);
                            const isSelected = selectedTeacher?.id === t.id;
                            const allocatedCount = roster.filter(
                              (r) => r.assignedTeacherId === t.id || (t.uid && r.assignedTeacherUid === t.uid)
                            ).length;
                            return (
                              <tr
                                key={t.id}
                                className={isSelected ? 'bg-sky-50/60' : 'hover:bg-slate-50'}
                              >
                                <td className="py-3 px-4 font-mono text-xs tabular-nums">{t.employeeId}</td>
                                <td className="py-3 px-4">
                                  <p className="font-medium text-slate-900">{t.fullName}</p>
                                  <p className="text-xs text-slate-500">{t.officialEmail}</p>
                                  {inv && inv.status === 'pending' && (
                                    <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-sky-900">
                                      <span>Invitation Code: {inv.inviteCode}</span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          navigator.clipboard
                                            ?.writeText(inv.inviteCode)
                                            .then(() => {
                                              setCopiedCodeId(inv.id);
                                              setTimeout(() => setCopiedCodeId(null), 1800);
                                            })
                                            .catch(() => undefined);
                                        }}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-sky-50 border border-sky-200 rounded text-[10px] hover:bg-sky-100"
                                      >
                                        <Copy className="w-3 h-3" />
                                        {copiedCodeId === inv.id ? 'Copied' : 'Copy Code'}
                                      </button>
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-4 font-mono text-xs">{t.departmentId}</td>
                                <td className="py-3 px-4 text-xs tabular-nums">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTeacherId(t.id)}
                                    className="font-medium text-sky-900 hover:underline"
                                  >
                                    {allocatedCount} allocated · Manage
                                  </button>
                                </td>
                                <td className="py-3 px-4 text-xs font-medium">
                                  {t.status === 'suspended' || t.status === 'revoked' ? (
                                    <span className="text-red-700">{t.status}</span>
                                  ) : t.status === 'active' && Boolean(t.uid) ? (
                                    <span className="text-emerald-700">Active</span>
                                  ) : (
                                    <span className="text-amber-700">Authorised · Pending Access</span>
                                  )}
                                  <p className="text-[11px] font-normal text-slate-500 mt-0.5">
                                    {t.status === 'active' && t.uid
                                      ? 'Accessed EduHub'
                                      : 'Becomes Active on access'}
                                  </p>
                                </td>
                                <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                                  {(t.status !== 'active' || !t.uid) &&
                                    (isSuperAdmin || (t.status !== 'suspended' && t.status !== 'revoked')) && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleTeacherStatusChange(t, t.uid ? 'active' : 'invited')
                                        }
                                        className="text-xs font-medium text-emerald-700 hover:underline"
                                      >
                                        Authorise
                                      </button>
                                    )}
                                  {isSuperAdmin ? (
                                    confirmRemove?.kind === 'teacher' && confirmRemove.id === t.id ? (
                                      <span className="inline-flex items-center gap-1.5 ml-1">
                                        <button
                                          type="button"
                                          disabled={removingKey === `teacher:${t.id}`}
                                          onClick={() => handleRemoveTeacher(t)}
                                          aria-label={`Confirm delete teacher ${t.fullName}`}
                                          className="px-2 py-1 text-xs font-medium text-white bg-red-700 rounded hover:bg-red-800 disabled:opacity-60"
                                        >
                                          {removingKey === `teacher:${t.id}` ? 'Deleting...' : 'Confirm'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmRemove(null)}
                                          aria-label={`Cancel delete teacher ${t.fullName}`}
                                          className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                        >
                                          Cancel
                                        </button>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRemove({ kind: 'teacher', id: t.id })}
                                        aria-label={`Delete teacher ${t.fullName}`}
                                        className="text-xs font-medium text-red-700 hover:underline"
                                      >
                                        Delete
                                      </button>
                                    )
                                  ) : (
                                    <span className="text-[11px] text-slate-400">
                                      Delete (Super Admin only)
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Per-Teacher Student Allocation Panel */}
                {selectedTeacher && (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">
                          Students Allocated to {selectedTeacher.fullName}
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Only Admins can allocate students to this teacher. {selectedTeacher.fullName} verifies them and can edit names or register numbers in emergencies.
                        </p>
                      </div>
                      <span className="text-xs font-mono text-slate-500">
                        {selectedTeacher.employeeId} · {selectedTeacher.departmentId}
                      </span>
                    </div>

                    <form
                      onSubmit={(e) => handleAllocateStudentToSelectedTeacher(e, selectedTeacher)}
                      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                    >
                      <input
                        type="text"
                        placeholder="Register No. (e.g. REG2026001)"
                        value={allocReg}
                        onChange={(e) => setAllocReg(e.target.value)}
                        required
                        className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="text"
                        placeholder="Student Full Name"
                        value={allocName}
                        onChange={(e) => setAllocName(e.target.value)}
                        required
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                      <input
                        type="email"
                        placeholder="Student Email"
                        value={allocEmail}
                        onChange={(e) => setAllocEmail(e.target.value)}
                        required
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                      <input
                        type="text"
                        placeholder="Class ID"
                        value={allocClassId}
                        onChange={(e) => setAllocClassId(e.target.value)}
                        required
                        className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 whitespace-nowrap"
                      >
                        Allocate Student
                      </button>
                    </form>

                    {teacherAllocatedRoster.length === 0 && teacherAllocatedStudents.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        No students allocated to {selectedTeacher.fullName} yet. Use the form above to allocate students.
                      </p>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                            <tr>
                              <th className="py-2.5 px-4 font-medium">Register No.</th>
                              <th className="py-2.5 px-4 font-medium">Student</th>
                              <th className="py-2.5 px-4 font-medium">Class</th>
                              <th className="py-2.5 px-4 font-medium">Status</th>
                              <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {teacherAllocatedRoster.map((r) => (
                              <tr key={`roster-${r.registerNumber}`}>
                                <td className="py-2.5 px-4 font-mono text-xs tabular-nums">
                                  {r.correctedRegisterNumber || r.registerNumber}
                                </td>
                                <td className="py-2.5 px-4">
                                  <p className="font-medium text-slate-900">{r.fullName}</p>
                                  <p className="text-xs text-slate-500">{r.email}</p>
                                </td>
                                <td className="py-2.5 px-4 font-mono text-xs">{r.classId}</td>
                                <td className="py-2.5 px-4 text-xs font-medium">
                                  <span
                                    className={
                                      r.status === 'claimed'
                                        ? 'text-emerald-700'
                                        : r.status === 'authorized'
                                          ? 'text-amber-700'
                                          : 'text-red-700'
                                    }
                                  >
                                    {r.status === 'claimed'
                                      ? 'Active'
                                      : r.status === 'authorized'
                                        ? 'Authorised · Pending Access'
                                        : 'Deactivated'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                                  {r.status === 'suspended' && isSuperAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => handleAuthoriseRoster(r)}
                                      className="text-xs font-medium text-emerald-700 hover:underline"
                                    >
                                      Authorise
                                    </button>
                                  )}
                                  {isSuperAdmin ? (
                                    confirmRemove?.kind === 'roster' && confirmRemove.id === r.registerNumber ? (
                                      <span className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={removingKey === `roster:${r.registerNumber}`}
                                          onClick={() => handleRemoveStudent({ rosterEntry: r })}
                                          aria-label={`Confirm delete student ${r.fullName}`}
                                          className="px-2 py-1 text-xs font-medium text-white bg-red-700 rounded hover:bg-red-800 disabled:opacity-60"
                                        >
                                          {removingKey === `roster:${r.registerNumber}` ? 'Deleting...' : 'Confirm'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmRemove(null)}
                                          aria-label={`Cancel delete student ${r.fullName}`}
                                          className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                        >
                                          Cancel
                                        </button>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRemove({ kind: 'roster', id: r.registerNumber })}
                                        aria-label={`Delete student ${r.fullName}`}
                                        className="text-xs font-medium text-red-700 hover:underline"
                                      >
                                        Delete
                                      </button>
                                    )
                                  ) : (
                                    <span className="text-[11px] text-slate-400">Delete (Super Admin only)</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                            {teacherAllocatedStudents
                              .filter(
                                (s) =>
                                  !teacherAllocatedRoster.some(
                                    (r) =>
                                      r.registerNumber === s.registerNumber ||
                                      r.correctedRegisterNumber === s.registerNumber
                                  )
                              )
                              .map((s) => (
                                <tr key={`student-${s.uid}`}>
                                  <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{s.registerNumber}</td>
                                  <td className="py-2.5 px-4">
                                    <p className="font-medium text-slate-900">{s.fullName}</p>
                                    <p className="text-xs text-slate-500">{s.email}</p>
                                  </td>
                                  <td className="py-2.5 px-4 font-mono text-xs">{s.classId}</td>
                                  <td className="py-2.5 px-4 text-xs font-medium">
                                    <span
                                      className={
                                        s.verificationStatus === 'verified'
                                          ? 'text-emerald-700'
                                          : s.verificationStatus === 'pending'
                                            ? 'text-amber-700'
                                            : 'text-red-700'
                                      }
                                    >
                                      {s.verificationStatus === 'verified'
                                        ? 'Active'
                                        : s.verificationStatus === 'pending'
                                          ? 'Pending Access Verification'
                                          : s.verificationStatus}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                                    {s.verificationStatus !== 'verified' &&
                                      (isSuperAdmin || s.verificationStatus !== 'suspended') && (
                                        <button
                                          type="button"
                                          onClick={() => handleVerifyStudent(s, 'verified')}
                                          className="text-xs font-medium text-emerald-700 hover:underline"
                                        >
                                          Authorise
                                        </button>
                                      )}
                                    {isSuperAdmin && (
                                      confirmRemove?.kind === 'student' && confirmRemove.id === s.uid ? (
                                        <span className="inline-flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            disabled={removingKey === `student:${s.uid}`}
                                            onClick={() => handleRemoveStudent({ student: s })}
                                            aria-label={`Confirm delete student ${s.fullName}`}
                                            className="px-2 py-1 text-xs font-medium text-white bg-red-700 rounded hover:bg-red-800 disabled:opacity-60"
                                          >
                                            {removingKey === `student:${s.uid}` ? 'Deleting...' : 'Confirm'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmRemove(null)}
                                            aria-label={`Cancel delete student ${s.fullName}`}
                                            className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                          >
                                            Cancel
                                          </button>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmRemove({ kind: 'student', id: s.uid })}
                                          aria-label={`Delete student ${s.fullName}`}
                                          className="text-xs font-medium text-red-700 hover:underline"
                                        >
                                          Delete
                                        </button>
                                      )
                                    )}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* TEACHER VERIFICATION APPLICATIONS (SUPER ADMIN & SECONDARY ADMIN) */}
          {activeTab === 'verification' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">
                    Teacher Verification Queue ({teacherApplications.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Review self-submitted faculty applications. Only authorized Admins (Super Admin or Secondary Admin) can approve or reject applications; teachers cannot approve their own accounts.
                  </p>
                </div>
                {teacherApplications.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">
                    No teacher verification applications submitted yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                        <tr>
                          <th className="py-3 px-4 font-medium">Applicant</th>
                          <th className="py-3 px-4 font-medium">Employee &amp; Dept</th>
                          <th className="py-3 px-4 font-medium">Subjects</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium">Review Note &amp; Decision</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {teacherApplications.map((app) => (
                          <tr key={app.uid} className="hover:bg-slate-50">
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-900">{app.fullName}</p>
                              <p className="text-xs text-slate-500">{app.officialEmail}</p>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs">
                              <p>{app.employeeId}</p>
                              <p className="text-slate-500">{app.departmentId}</p>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-700">
                              {app.requestedSubjects || 'General'}
                            </td>
                            <td className="py-3 px-4 text-xs font-medium">
                              <span
                                className={
                                  app.status === 'approved'
                                    ? 'text-emerald-700'
                                    : app.status === 'pending'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {app.status}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              {app.status === 'pending' ? (
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    placeholder="Optional review note"
                                    value={reviewNotesMap[app.uid] || ''}
                                    onChange={(e) =>
                                      setReviewNotesMap((prev) => ({
                                        ...prev,
                                        [app.uid]: e.target.value,
                                      }))
                                    }
                                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-md"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleReviewTeacherApplication(app, 'approved')}
                                    className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleReviewTeacherApplication(app, 'rejected')}
                                    className="px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100"
                                  >
                                    Reject
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-500">
                                  {app.reviewNotes || `Reviewed (${app.status})`}
                                </span>
                              )}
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

          {/* STUDENTS & ADMIN-ONLY ALLOCATION */}
          {activeTab === 'students' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Admin-Only Student Roster &amp; Teacher Allocation
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Allocate students to an invited Teacher. Student verification and emergency Name/Register Number edits happen within that Teacher&apos;s workspace.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowStudentCsv((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    {showStudentCsv ? 'Hide CSV Import' : 'Bulk Import CSV'}
                  </button>
                </div>

                <form onSubmit={handleAddStudentRoster} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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
                      value={rosterTeacherId}
                      onChange={(e) => setRosterTeacherId(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select Allocated Teacher</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.fullName} ({t.employeeId})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Save &amp; Allocate Student
                  </button>
                </form>

                {showStudentCsv && (
                  <div className="pt-4 border-t border-slate-200 space-y-2">
                    <p className="text-xs text-slate-500">
                      CSV Format: <span className="font-mono">registerNumber,fullName,email,departmentId,classId,assignedTeacherId,assignedTeacherName</span>
                    </p>
                    <textarea
                      rows={3}
                      value={studentCsvText}
                      onChange={(e) => setStudentCsvText(e.target.value)}
                      placeholder="REG2026001,Arjun Kumar,arjun@student.edu,dept_cse,class_cse_3a,t_EMP101,Dr. Priya Nair"
                      className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={handleStudentCsvImport}
                      className="px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                    >
                      Import Student CSV
                    </button>
                  </div>
                )}
              </div>

              {/* Student Allocations Overview */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">
                    Registered Student Accounts &amp; Teacher Allocation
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
                          <th className="py-3 px-4 font-medium">Allocated Teacher</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {students.map((s) => (
                          <tr key={s.uid} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono text-xs tabular-nums">{s.registerNumber}</td>
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-900">{s.fullName}</p>
                              <p className="text-xs text-slate-500">
                                {s.email} · {s.classId}
                              </p>
                            </td>
                            <td className="py-3 px-4">
                              <select
                                aria-label={`Allocate teacher for ${s.fullName}`}
                                value={s.assignedTeacherId || ''}
                                onChange={(e) => handleReassignStudentTeacher(s, e.target.value)}
                                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                              >
                                <option value="">Unallocated</option>
                                {teachers.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.fullName} ({t.employeeId})
                                  </option>
                                ))}
                              </select>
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
                                {s.verificationStatus === 'verified'
                                  ? 'Active'
                                  : s.verificationStatus === 'pending'
                                    ? 'Pending Access Verification'
                                    : s.verificationStatus}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                              {s.verificationStatus !== 'verified' &&
                                (isSuperAdmin || s.verificationStatus !== 'suspended') && (
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyStudent(s, 'verified')}
                                    className="text-xs font-medium text-emerald-700 hover:underline"
                                  >
                                    Authorise
                                  </button>
                                )}
                              {isSuperAdmin && (
                                confirmRemove?.kind === 'student' && confirmRemove.id === s.uid ? (
                                  <span className="inline-flex items-center gap-1.5 ml-1">
                                    <button
                                      type="button"
                                      disabled={removingKey === `student:${s.uid}`}
                                      onClick={() => handleRemoveStudent({ student: s })}
                                      aria-label={`Confirm delete student ${s.fullName}`}
                                      className="px-2 py-1 text-xs font-medium text-white bg-red-700 rounded hover:bg-red-800 disabled:opacity-60"
                                    >
                                      {removingKey === `student:${s.uid}` ? 'Deleting...' : 'Confirm'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRemove(null)}
                                      aria-label={`Cancel delete student ${s.fullName}`}
                                      className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemove({ kind: 'student', id: s.uid })}
                                    aria-label={`Delete student ${s.fullName}`}
                                    className="text-xs font-medium text-red-700 hover:underline"
                                  >
                                    Delete
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Authorized Student Roster */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">
                    Authorized Student Roster Entries
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Students show as Active here only after they verify and access EduHub.
                  </p>
                </div>
                {roster.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">No student roster entries added yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                        <tr>
                          <th className="py-3 px-4 font-medium">Register No.</th>
                          <th className="py-3 px-4 font-medium">Student</th>
                          <th className="py-3 px-4 font-medium">Class</th>
                          <th className="py-3 px-4 font-medium">Allocated Teacher</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {roster.map((r) => (
                          <tr key={r.registerNumber} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono text-xs tabular-nums">
                              {r.correctedRegisterNumber || r.registerNumber}
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-900">{r.fullName}</p>
                              <p className="text-xs text-slate-500">{r.email}</p>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs">{r.classId}</td>
                            <td className="py-3 px-4 text-xs text-slate-700">
                              {r.assignedTeacherName || 'Unallocated'}
                            </td>
                            <td className="py-3 px-4 text-xs font-medium">
                              <span
                                className={
                                  r.status === 'claimed'
                                    ? 'text-emerald-700'
                                    : r.status === 'authorized'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {r.status === 'claimed'
                                  ? 'Active'
                                  : r.status === 'authorized'
                                    ? 'Authorised · Pending Access'
                                    : 'Deactivated'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                              {r.status === 'suspended' && isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleAuthoriseRoster(r)}
                                  className="text-xs font-medium text-emerald-700 hover:underline"
                                >
                                  Authorise
                                </button>
                              )}
                              {isSuperAdmin ? (
                                confirmRemove?.kind === 'roster' && confirmRemove.id === r.registerNumber ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={removingKey === `roster:${r.registerNumber}`}
                                      onClick={() => handleRemoveStudent({ rosterEntry: r })}
                                      aria-label={`Confirm delete roster student ${r.fullName}`}
                                      className="px-2 py-1 text-xs font-medium text-white bg-red-700 rounded hover:bg-red-800 disabled:opacity-60"
                                    >
                                      {removingKey === `roster:${r.registerNumber}` ? 'Deleting...' : 'Confirm'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRemove(null)}
                                      aria-label={`Cancel delete roster student ${r.fullName}`}
                                      className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemove({ kind: 'roster', id: r.registerNumber })}
                                    aria-label={`Delete roster student ${r.fullName}`}
                                    className="text-xs font-medium text-red-700 hover:underline"
                                  >
                                    Delete
                                  </button>
                                )
                              ) : (
                                <span className="text-[11px] text-slate-400">Super Admin delete</span>
                              )}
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

          {/* SUPER ADMIN SECURITY SYSTEM TABS */}
          {(activeTab === 'status_mgmt' ||
            activeTab === 'governance' ||
            activeTab === 'devices' ||
            activeTab === 'sessions' ||
            activeTab === 'settings') &&
            isSuperAdmin && (
              <SuperAdminSecurityTabs
                activeTab={activeTab}
                currentUid={firebaseUser.uid}
                currentEmail={firebaseUser.email || ''}
                users={usersList}
                admins={admins}
                adminInvitations={adminInvitations}
                teachers={teachers}
                students={students}
                userDevices={userDevices}
                deviceLocks={deviceLocks}
                userSessions={userSessions}
                securitySettings={securitySettings}
                verifyOrReauthenticateSensitive={() => verifyOrReauthenticateSensitive()}
                recordAudit={recordAudit}
                onReload={loadAllAdminData}
                onActionSuccess={(msg) => setActionMsg(msg)}
                onActionError={(msg) => setActionError(msg)}
              />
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
