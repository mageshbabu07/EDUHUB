import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Mail,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  clampString,
  findAndVerifyTeacherInviteByCode,
  isValidEmail,
  matchStudentRosterForLogin,
  matchTeacherForLogin,
  sanitizeId,
  verifyStudentRosterMatch,
} from '../lib/eduhubLogic';
import {
  AdminRecord,
  StudentRecord,
  StudentRosterEntry,
  TeacherApplication,
  TeacherInvitation,
  TeacherRecord,
  UserProfile,
} from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';

interface AuthViewProps {
  onNavigate: (path: string) => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication > Sign-in method). Use Google Sign-In below or enable Email/Password in Firebase Console.';
  }
  if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
    return 'Incorrect email or password. Please verify your credentials or reset your password.';
  }
  if (msg.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Sign in first, then complete your student or teacher verification.';
  }
  if (msg.includes('auth/popup-closed-by-user')) {
    return 'Google Sign-In popup was closed before finishing.';
  }
  return msg;
}

async function safeGetOwnUserSnap(uid: string) {
  await auth.authStateReady();
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    return null;
  }
  const userRef = doc(db, 'users', uid);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!auth.currentUser || auth.currentUser.uid !== uid) {
      return null;
    }
    try {
      return await getDoc(userRef);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code || '';
      if (attempt < 2 && (code === 'permission-denied' || String(err).includes('Missing or insufficient permissions'))) {
        try {
          await auth.currentUser.getIdToken(true);
        } catch {
          // Ignore refresh failure if signing out
        }
        await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 180 : 350));
        continue;
      }
      throw err;
    }
  }
  return null;
}

async function updateTeacherOnFirstAccess(teacher: TeacherRecord, uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'teachers', teacher.id), {
      uid,
      status: 'active',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if teacher doc is already linked or updated concurrently
  }
}

export function LoginPage({ onNavigate }: AuthViewProps) {
  const {
    firebaseUser,
    effectiveRole,
    effectiveStatus,
    deviceBindingError,
    sessionTerminatedReason,
    authLoadError,
    clearSecurityNotice,
    signInWithGoogle,
    refreshProfile,
    logout,
  } = useAuth();

  const [roleHint, setRoleHint] = useState<'student' | 'teacher'>('student');
  const [registerNumberInput, setRegisterNumberInput] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const verifyEmailOnBackend = async (user: User, expectedEmail?: string): Promise<boolean> => {
    const token = await user.getIdToken();
    const resp = await fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: (expectedEmail || user.email || '').trim().toLowerCase(),
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.verified) {
      setError(data.error || 'Backend email verification failed.');
      return false;
    }
    return true;
  };

  const verifyAndEnterPortal = async (
    user: User,
    targetPortal: 'student' | 'teacher',
    enteredIdentifier?: string
  ) => {
    if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
      return;
    }
    const lowerEmail = (user.email || '').trim().toLowerCase();
    const normalizedIdInput = (enteredIdentifier || '').trim().toLowerCase();

    // 1. Check Super Admin or active College Admin first
    const isBootstrapped =
      user.emailVerified && lowerEmail === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();
    if (isBootstrapped) {
      onNavigate('/admin-portal');
      return;
    }

    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (adminSnap.exists() && (adminSnap.data() as AdminRecord).status === 'active') {
        onNavigate('/admin-portal');
        return;
      }
    } catch {
      // Not an admin
    }

    if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
      return;
    }

    if (!user.emailVerified) {
      setError('Please verify your email address via Google or your verification link before entering EduHub.');
      return;
    }

    // 2. Backend cryptographic verification of Firebase ID token + verified email
    const backendOk = await verifyEmailOnBackend(user, lowerEmail);
    if (!backendOk) {
      return;
    }

    const userRef = doc(db, 'users', user.uid);
    const existingUserSnap = await safeGetOwnUserSnap(user.uid);
    if (!existingUserSnap) {
      return;
    }
    const existingUser = existingUserSnap.exists() ? (existingUserSnap.data() as UserProfile) : null;

    if (targetPortal === 'teacher') {
      const [invSnap, teacherSnap] = await Promise.all([
        getDocs(query(collection(db, 'teacherInvitations'), where('officialEmail', '==', lowerEmail), limit(5))),
        getDocs(query(collection(db, 'teachers'), where('officialEmail', '==', lowerEmail), limit(5))),
      ]);

      const invitations = invSnap.docs.map((d) => d.data() as TeacherInvitation);
      const pendingInvite = invitations.find((i) => i.status === 'pending') ?? invitations[0] ?? null;
      const teacherList = teacherSnap.docs.map((d) => d.data() as TeacherRecord);
      const matchedTeacher = teacherList[0] ?? null;

      if (normalizedIdInput) {
        const expectedEmp = (matchedTeacher?.employeeId || pendingInvite?.employeeId || '').trim().toLowerCase();
        if (!expectedEmp || expectedEmp !== normalizedIdInput) {
          setError(
            `Register Number / Employee ID "${enteredIdentifier?.trim()}" does not match the Admin-authorized teacher record for ${lowerEmail}.`
          );
          return;
        }
      }

      if (existingUser?.role === 'teacher' && existingUser.status === 'active') {
        if (matchedTeacher && (!matchedTeacher.uid || matchedTeacher.status !== 'active')) {
          await updateTeacherOnFirstAccess(matchedTeacher, user.uid);
        }
        await refreshProfile();
        onNavigate('/teacher');
        return;
      }
      if (existingUser?.role === 'teacher' && (existingUser.status === 'suspended' || existingUser.status === 'revoked')) {
        setError(`Your teacher account is currently ${existingUser.status}. Contact your College Admin.`);
        return;
      }

      const check = matchTeacherForLogin({
        userEmail: lowerEmail,
        userUid: user.uid,
        invitation: pendingInvite,
        teacher: matchedTeacher,
      });

      if (!check.verified) {
        setError(check.reason);
        return;
      }

      if (pendingInvite && pendingInvite.status === 'pending') {
        const teacherRecId = pendingInvite.teacherRecordId || matchedTeacher?.id || '';
        const batch = writeBatch(db);
        batch.update(doc(db, 'teacherInvitations', pendingInvite.id), {
          status: 'accepted',
          claimedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
        if (teacherRecId) {
          batch.update(doc(db, 'teachers', teacherRecId), {
            uid: user.uid,
            status: 'active',
            updatedAt: serverTimestamp(),
          });
        }
        if (existingUserSnap.exists()) {
          batch.update(userRef, {
            fullName: matchedTeacher?.fullName || pendingInvite.fullName,
            role: 'teacher',
            status: 'active',
            departmentId: matchedTeacher?.departmentId || pendingInvite.departmentId,
            invitationId: pendingInvite.id,
            teacherRecordId: teacherRecId,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(userRef, {
            uid: user.uid,
            email: lowerEmail,
            fullName: matchedTeacher?.fullName || pendingInvite.fullName,
            role: 'teacher',
            status: 'active',
            departmentId: matchedTeacher?.departmentId || pendingInvite.departmentId,
            invitationId: pendingInvite.id,
            teacherRecordId: teacherRecId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await refreshProfile();
        onNavigate('/teacher');
        return;
      }

      // Check if teacher submitted a pending Teacher Verification application
      try {
        const appSnap = await getDoc(doc(db, 'teacherApplications', user.uid));
        if (appSnap.exists()) {
          const appData = appSnap.data() as TeacherApplication;
          if (appData.status === 'pending') {
            setNotice('Your Teacher Verification request is pending Admin approval. You will be able to access the Teacher Workspace once an Admin approves it.');
            return;
          }
          if (appData.status === 'rejected') {
            setError(
              `Your Teacher Verification application was rejected.${appData.reviewNotes ? ` Note: ${appData.reviewNotes}` : ''}`
            );
            return;
          }
        }
      } catch {
        // Ignore if no application exists
      }

      setError('No active Admin-issued invitation or approved teacher profile found. Activate your Invitation Code or submit a Teacher Verification application.');
      return;
    }

    // Student Login Verification Flow
    if (existingUser?.role === 'student' && existingUser.status === 'active') {
      if (normalizedIdInput) {
        const sSnap = await getDoc(doc(db, 'students', user.uid));
        const sReg = sSnap.exists()
          ? ((sSnap.data() as StudentRecord).registerNumber || '').trim().toLowerCase()
          : (existingUser.registerNumber || '').trim().toLowerCase();
        if (sReg && sReg !== normalizedIdInput) {
          setError(
            `Register Number "${enteredIdentifier?.trim()}" does not match the student record for ${lowerEmail}.`
          );
          return;
        }
      }
      await refreshProfile();
      onNavigate('/student');
      return;
    }
    if (existingUser?.status === 'suspended') {
      setError(
        existingUser.deactivatedReason ||
          'Your student account was deactivated by the Super Admin. Contact your administrator.'
      );
      return;
    }

    // Auto-verify against Admin-allocated Student Roster by verified email
    let rosterEntries: StudentRosterEntry[] = [];
    try {
      const rSnap = await getDocs(
        query(collection(db, 'studentRoster'), where('email', '==', lowerEmail), limit(5))
      );
      rosterEntries = rSnap.docs.map((d) => d.data() as StudentRosterEntry);
    } catch {
      rosterEntries = [];
    }

    if (normalizedIdInput) {
      const regMatched = rosterEntries.filter((e) => {
        const primary = e.registerNumber.trim().toLowerCase();
        const corrected = (e.correctedRegisterNumber || '').trim().toLowerCase();
        return primary === normalizedIdInput || (corrected && corrected === normalizedIdInput);
      });
      if (rosterEntries.length > 0 && regMatched.length === 0) {
        setError(
          `Register Number "${enteredIdentifier?.trim()}" does not match the Admin-authorized student record for ${lowerEmail}.`
        );
        return;
      }
    }

    const rosterMatch = matchStudentRosterForLogin({
      userEmail: lowerEmail,
      rosterEntries,
    });

    if (
      existingUser?.status === 'revoked' &&
      (Boolean(existingUser.deactivatedByUid) || existingUser.role !== 'pending') &&
      !rosterMatch.matched
    ) {
      setError(
        existingUser.deactivatedReason ||
          'Your access was deactivated by an Administrator. Contact an Admin to reactivate your account.'
      );
      return;
    }

    if (rosterMatch.matched && rosterMatch.entry) {
      const entry = rosterMatch.entry;
      const effectiveReg = rosterMatch.effectiveRegisterNumber || entry.registerNumber;
      const cleanName = clampString(entry.fullName || user.displayName || 'Student', 120);
      const existingStudentSnap = await getDoc(doc(db, 'students', user.uid));

      const batch = writeBatch(db);
      batch.update(doc(db, 'studentRoster', entry.registerNumber), {
        status: 'claimed',
        claimedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
      if (existingUserSnap.exists()) {
        batch.update(userRef, {
          fullName: cleanName,
          role: 'student',
          status: 'active',
          departmentId: entry.departmentId,
          classId: entry.classId,
          registerNumber: effectiveReg,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(userRef, {
          uid: user.uid,
          email: lowerEmail,
          fullName: cleanName,
          role: 'student',
          status: 'active',
          departmentId: entry.departmentId,
          classId: entry.classId,
          registerNumber: effectiveReg,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (existingStudentSnap.exists()) {
        batch.update(doc(db, 'students', user.uid), {
          registerNumber: effectiveReg,
          fullName: cleanName,
          departmentId: entry.departmentId,
          classId: entry.classId,
          assignedTeacherId: entry.assignedTeacherId || '',
          assignedTeacherUid: entry.assignedTeacherUid || '',
          assignedTeacherName: entry.assignedTeacherName || '',
          verificationStatus: 'verified',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'students', user.uid), {
          uid: user.uid,
          registerNumber: effectiveReg,
          fullName: cleanName,
          email: lowerEmail,
          departmentId: entry.departmentId,
          classId: entry.classId,
          assignedTeacherId: entry.assignedTeacherId || '',
          assignedTeacherUid: entry.assignedTeacherUid || '',
          assignedTeacherName: entry.assignedTeacherName || '',
          verificationStatus: 'verified',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await refreshProfile();
      onNavigate('/student');
      return;
    }

    // Check if student already submitted a pending verification request to their Teacher
    try {
      const sSnap = await getDoc(doc(db, 'students', user.uid));
      if (sSnap.exists()) {
        const sRec = sSnap.data() as StudentRecord;
        if (sRec.verificationStatus === 'verified') {
          await refreshProfile();
          onNavigate('/student');
          return;
        }
        if (sRec.verificationStatus === 'suspended') {
          setError(
            sRec.deactivatedReason ||
              'Your student account was deactivated by the Super Admin. Contact your administrator.'
          );
          return;
        }
        setNotice(
          `Your registration (${sRec.registerNumber}) is currently ${sRec.verificationStatus}. Waiting for verification by ${sRec.assignedTeacherName || 'your assigned Teacher'}.`
        );
        return;
      }
    } catch {
      // No existing student doc
    }

    setError(
      'No Admin allocation found for this email yet. Complete Verify & Register below using your Register Number so your Teacher can verify your account.'
    );
  };

  const handleGoogleLogin = async () => {
    setError('');
    setNotice('');
    clearSecurityNotice();
    setBusy(true);
    try {
      const hintEmail = email.trim().toLowerCase() || undefined;
      const signedIn = await signInWithGoogle(hintEmail);
      await verifyAndEnterPortal(signedIn, roleHint, registerNumberInput.trim() || undefined);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleIdentifierEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    clearSecurityNotice();

    const cleanIdentifier = registerNumberInput.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (cleanIdentifier.length < 2) {
      setError(
        roleHint === 'teacher'
          ? 'Please enter your Register Number / Employee ID.'
          : 'Please enter your college Register Number.'
      );
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      setError('Please enter a valid institutional email address.');
      return;
    }

    setBusy(true);
    try {
      let currentUser = auth.currentUser;
      if (!currentUser || (currentUser.email || '').trim().toLowerCase() !== cleanEmail) {
        currentUser = await signInWithGoogle(cleanEmail);
      }
      const signedInEmail = (currentUser.email || '').trim().toLowerCase();
      if (signedInEmail !== cleanEmail) {
        setError(
          `Signed-in verified email (${signedInEmail}) does not match the entered email (${cleanEmail}).`
        );
        return;
      }
      await verifyAndEnterPortal(currentUser, roleHint, cleanIdentifier);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const combinedError = error || deviceBindingError || sessionTerminatedReason || authLoadError;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-6">
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center justify-between mb-6">
          <span className="text-xs font-medium text-slate-500">
            Student &amp; Teacher Portal Access
          </span>
          <button
            type="button"
            onClick={() => onNavigate('/admin-portal')}
            className="text-xs font-medium text-sky-900 hover:underline"
          >
            Admin Portal
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="md" />

          {firebaseUser && (
            <div className="mt-5 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-sm font-medium text-slate-900">
                Signed in as {firebaseUser.email}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Role: {effectiveRole ?? 'Unverified'} · Status: {effectiveStatus ?? 'Needs registration'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(
                      effectiveRole === 'super_admin' || effectiveRole === 'college_admin'
                        ? '/admin-portal'
                        : effectiveRole === 'teacher'
                          ? '/teacher'
                          : effectiveRole === 'student'
                            ? '/student'
                            : '/register'
                    )
                  }
                  className="px-3 py-1.5 text-xs font-medium text-white bg-sky-900 rounded-md hover:bg-sky-800"
                >
                  Continue to Workspace
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {/* Portal Segmented Tabs */}
          <div className="mt-6 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setRoleHint('student');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                roleHint === 'student'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => {
                setRoleHint('teacher');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                roleHint === 'teacher'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Teacher Login
            </button>
          </div>

          <h1 className="mt-5 text-xl font-bold text-slate-900">
            {roleHint === 'teacher' ? 'Faculty Sign In' : 'Student Sign In'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {roleHint === 'teacher'
              ? 'Enter your Register Number / Employee ID and Admin-verified email to access your Teacher workspace across devices.'
              : 'Enter your college Register Number and Admin-verified email to access your Student workspace across devices.'}
          </p>

          {combinedError && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start justify-between gap-2.5 text-sm text-red-800">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{combinedError}</span>
              </div>
              {(deviceBindingError || sessionTerminatedReason) && (
                <button
                  type="button"
                  onClick={clearSecurityNotice}
                  className="text-xs font-medium underline shrink-0"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}

          {notice && (
            <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          <div className="mt-5">
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleLogin}
              className="w-full py-2.5 px-4 bg-white border border-slate-300 rounded-lg text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Mail className="w-4 h-4 text-sky-900" />
              Continue with Google
            </button>
            <div className="my-5 flex items-center gap-3">
              <div className="flex-1 h-px bg-slate-200" />
              <span className="text-xs text-slate-400">or sign in with Register No. &amp; Email</span>
              <div className="flex-1 h-px bg-slate-200" />
            </div>
          </div>

          <form onSubmit={handleIdentifierEmailSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-reg-number" className="block text-sm font-medium text-slate-700">
                {roleHint === 'teacher' ? 'Register Number / Employee ID' : 'Register Number'}
              </label>
              <input
                id="login-reg-number"
                type="text"
                value={registerNumberInput}
                onChange={(e) => setRegisterNumberInput(e.target.value)}
                placeholder={roleHint === 'teacher' ? 'EMP101' : 'REG2026001'}
                required
                className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
              />
            </div>

            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-slate-700">
                Institutional Email
              </label>
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@college.edu"
                required
                className="mt-1.5 w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors disabled:opacity-60"
            >
              {busy ? 'Verifying with Backend...' : 'Verify Email & Sign In'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between text-sm">
            <span className="text-slate-600">
              {roleHint === 'teacher' ? 'Invited or applying faculty?' : 'New student?'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate(roleHint === 'teacher' ? '/register?role=teacher' : '/register')}
              className="font-medium text-sky-900 hover:underline"
            >
              {roleHint === 'teacher' ? 'Activate Invitation Code' : 'Register as Student'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface RegisterPageProps extends AuthViewProps {
  initialRole?: 'student' | 'teacher';
}

export function RegisterPage({ onNavigate, initialRole = 'student' }: RegisterPageProps) {
  const {
    firebaseUser,
    securitySettings,
    authLoadError,
    deviceBindingError,
    sessionTerminatedReason,
    effectiveRole,
    effectiveStatus,
    clearSecurityNotice,
    signInWithGoogle,
    registerWithEmail,
    refreshProfile,
    reloadVerificationStatus,
    logout,
  } = useAuth();

  const [regMode, setRegMode] = useState<'student' | 'teacher'>(initialRole);
  const [teacherSubTab, setTeacherSubTab] = useState<'invite' | 'apply'>('invite');
  const [fullName, setFullName] = useState('');
  const [registerNumber, setRegisterNumber] = useState('');
  const [departmentId, setDepartmentId] = useState('dept_cse');
  const [classId, setClassId] = useState('class_cse_3a');

  // Optional email/password creation if not signed in via Google
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');

  // Teacher invitation claim input (Invitation Code ONLY)
  const [inviteCode, setInviteCode] = useState('');

  // Teacher verification application inputs
  const [employeeId, setEmployeeId] = useState('');
  const [requestedSubjects, setRequestedSubjects] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGoogleConnect = async () => {
    setError('');
    setNotice('');
    clearSecurityNotice();
    setBusy(true);
    try {
      const user = await signInWithGoogle();
      if (user.displayName && !fullName) {
        setFullName(user.displayName);
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setError('');
    setNotice('');
    clearSecurityNotice();
    setBusy(true);
    try {
      await logout();
      const user = await signInWithGoogle();
      if (user.displayName) {
        setFullName(user.displayName);
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEmailAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (fullName.trim().length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (!isValidEmail(emailInput)) {
      setError('Enter a valid email address.');
      return;
    }
    if (passwordInput.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      await registerWithEmail(emailInput, passwordInput, fullName);
      setNotice('Verification email sent. Please check your inbox and verify your email, then return here to complete enrollment.');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!firebaseUser) {
      setError('Please sign in with Google or create and verify your email account first.');
      return;
    }
    if (!firebaseUser.emailVerified) {
      setError('Your email must be verified before student verification can proceed.');
      return;
    }
    const cleanName = clampString(fullName || firebaseUser.displayName || '', 120);
    const cleanReg = sanitizeId(registerNumber);
    if (cleanName.length < 2) {
      setError('Please enter your full legal name.');
      return;
    }
    if (cleanReg.length < 3) {
      setError('Please enter a valid college Register Number (at least 3 characters).');
      return;
    }

    setBusy(true);
    try {
      await auth.authStateReady();
      if (!auth.currentUser || auth.currentUser.uid !== firebaseUser.uid) {
        setBusy(false);
        return;
      }
      await auth.currentUser.getIdToken();
      const userEmail = (firebaseUser.email || '').toLowerCase();
      let rosterEntry: StudentRosterEntry | null = null;
      try {
        const rosterSnap = await getDoc(doc(db, 'studentRoster', cleanReg));
        if (rosterSnap.exists()) {
          rosterEntry = rosterSnap.data() as StudentRosterEntry;
        }
      } catch {
        // Security rules deny reading a roster doc if email does not match
        rosterEntry = null;
      }

      const check = verifyStudentRosterMatch({
        registerNumber: cleanReg,
        email: userEmail,
        rosterEntry,
      });

      const existingUserSnap = await safeGetOwnUserSnap(firebaseUser.uid);
      if (!existingUserSnap) {
        setBusy(false);
        return;
      }
      const existingStudentSnap = await getDoc(doc(db, 'students', firebaseUser.uid));
      const existingUserData = existingUserSnap.exists()
        ? (existingUserSnap.data() as UserProfile)
        : null;
      const existingStudentData = existingStudentSnap.exists()
        ? (existingStudentSnap.data() as StudentRecord)
        : null;

      console.info('[EduHub Registration] Submitting student registration', {
        uid: firebaseUser.uid,
        email: userEmail,
        registerNumber: cleanReg,
        rosterMatched: check.matched,
        hasExistingUserDoc: existingUserSnap.exists(),
        existingUserStatus: existingUserData?.status ?? 'none',
        existingStudentStatus: existingStudentData?.verificationStatus ?? 'none',
      });

      if (existingUserData) {
        if (existingUserData.role === 'super_admin' || existingUserData.role === 'college_admin') {
          setError(
            `You are currently signed in with an Administrator account (${firebaseUser.email}). Use Switch Google Account in Step 1 to register as a student.`
          );
          setBusy(false);
          return;
        }
        if (existingUserData.role === 'teacher' && existingUserData.status === 'active') {
          setError(
            `This account (${firebaseUser.email}) is already active as a Teacher. Use Switch Google Account in Step 1 to register a student account.`
          );
          setBusy(false);
          return;
        }
        if (existingUserData.status === 'suspended') {
          setError(
            existingUserData.deactivatedReason ||
              'Your account was deactivated by the Super Admin. Contact your administrator.'
          );
          setBusy(false);
          return;
        }
      }

      if (existingStudentData?.verificationStatus === 'suspended') {
        setError(
          existingStudentData.deactivatedReason ||
            'Your account was deactivated by the Super Admin. Contact your administrator.'
        );
        setBusy(false);
        return;
      }

      if (
        existingUserData?.role === 'student' &&
        existingUserData.status === 'active' &&
        existingStudentData?.verificationStatus === 'verified'
      ) {
        await refreshProfile();
        onNavigate('/student');
        return;
      }

      if (
        existingUserData?.status === 'revoked' &&
        (Boolean(existingUserData.deactivatedByUid) || existingUserData.role !== 'pending') &&
        !check.matched
      ) {
        setError(
          existingUserData.deactivatedReason ||
            'Your account was deactivated by an Administrator. Contact an Admin before registering.'
        );
        setBusy(false);
        return;
      }

      const batch = writeBatch(db);
      if (check.matched && rosterEntry) {
        const effectiveReg = rosterEntry.correctedRegisterNumber || cleanReg;
        batch.update(doc(db, 'studentRoster', cleanReg), {
          status: 'claimed',
          claimedByUid: firebaseUser.uid,
          updatedAt: serverTimestamp(),
        });
        if (existingUserSnap.exists()) {
          batch.update(doc(db, 'users', firebaseUser.uid), {
            fullName: cleanName,
            role: 'student',
            status: 'active',
            departmentId: rosterEntry.departmentId,
            classId: rosterEntry.classId,
            registerNumber: cleanReg,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'users', firebaseUser.uid), {
            uid: firebaseUser.uid,
            email: userEmail,
            fullName: cleanName,
            role: 'student',
            status: 'active',
            departmentId: rosterEntry.departmentId,
            classId: rosterEntry.classId,
            registerNumber: cleanReg,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (existingStudentSnap.exists()) {
          batch.update(doc(db, 'students', firebaseUser.uid), {
            registerNumber: effectiveReg,
            fullName: cleanName,
            departmentId: rosterEntry.departmentId,
            classId: rosterEntry.classId,
            assignedTeacherId: rosterEntry.assignedTeacherId || '',
            assignedTeacherUid: rosterEntry.assignedTeacherUid || '',
            assignedTeacherName: rosterEntry.assignedTeacherName || '',
            verificationStatus: 'verified',
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'students', firebaseUser.uid), {
            uid: firebaseUser.uid,
            registerNumber: effectiveReg,
            fullName: cleanName,
            email: userEmail,
            departmentId: rosterEntry.departmentId,
            classId: rosterEntry.classId,
            assignedTeacherId: rosterEntry.assignedTeacherId || '',
            assignedTeacherUid: rosterEntry.assignedTeacherUid || '',
            assignedTeacherName: rosterEntry.assignedTeacherName || '',
            verificationStatus: 'verified',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await refreshProfile();
        setNotice('Roster match confirmed! Your Student account is now active.');
        onNavigate('/student');
      } else {
        // Submit pending verification request for Admin review
        const cleanDept = sanitizeId(departmentId);
        const cleanClass = sanitizeId(classId);
        if (existingUserSnap.exists()) {
          if (
            existingUserData?.role === 'pending' &&
            existingUserData?.status === 'revoked' &&
            !existingUserData.deactivatedByUid
          ) {
            batch.update(doc(db, 'users', firebaseUser.uid), {
              fullName: cleanName,
              status: 'pending',
              departmentId: cleanDept,
              classId: cleanClass,
              registerNumber: cleanReg,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(doc(db, 'users', firebaseUser.uid), {
              fullName: cleanName,
              updatedAt: serverTimestamp(),
            });
          }
        } else {
          batch.set(doc(db, 'users', firebaseUser.uid), {
            uid: firebaseUser.uid,
            email: userEmail,
            fullName: cleanName,
            role: 'pending',
            status: 'pending',
            departmentId: cleanDept,
            classId: cleanClass,
            registerNumber: cleanReg,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (existingStudentSnap.exists()) {
          batch.update(doc(db, 'students', firebaseUser.uid), {
            fullName: cleanName,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'students', firebaseUser.uid), {
            uid: firebaseUser.uid,
            registerNumber: cleanReg,
            fullName: cleanName,
            email: userEmail,
            departmentId: cleanDept,
            classId: cleanClass,
            verificationStatus: 'pending',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await refreshProfile();
        setNotice(
          `${check.reason} Your verification request has been recorded and sent to the College Admin queue.`
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'studentRoster/students');
    } finally {
      setBusy(false);
    }
  };

  const handleTeacherClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!firebaseUser) {
      setError('Please sign in with your invited official Google/email account first.');
      return;
    }
    if (!firebaseUser.emailVerified) {
      setError('Your official email must be verified before claiming a teacher invitation.');
      return;
    }

    const normalizedCode = inviteCode.trim().toUpperCase();
    if (normalizedCode.length < 4) {
      setError('Please enter the Invitation Code provided by your Admin.');
      return;
    }

    setBusy(true);
    try {
      await firebaseUser.getIdToken();
      const lowerEmail = (firebaseUser.email || '').trim().toLowerCase();

      // Securely query ONLY invitations scoped to the signed-in user's verified email
      const invSnap = await getDocs(
        query(
          collection(db, 'teacherInvitations'),
          where('officialEmail', '==', lowerEmail),
          limit(25)
        )
      );

      const candidateInvites = invSnap.docs.map((d) => {
        const raw = d.data() as TeacherInvitation & {
          expiresAt?: { toMillis?: () => number };
        };
        return {
          ...raw,
          expiresAtMillis: raw.expiresAt?.toMillis?.(),
        };
      });

      const check = findAndVerifyTeacherInviteByCode({
        userEmail: lowerEmail,
        userUid: firebaseUser.uid,
        inviteCodeInput: normalizedCode,
        invitations: candidateInvites,
      });

      if (!check.valid || !check.invitation) {
        setError(check.reason);
        setBusy(false);
        return;
      }

      const invite = check.invitation;
      const inviteRef = doc(db, 'teacherInvitations', invite.id);
      const teacherRef = doc(db, 'teachers', invite.teacherRecordId);

      // Retrieve full teacher record automatically (Employee ID, department, status, uid binding)
      const [teacherSnap, existingUserSnap] = await Promise.all([
        getDoc(teacherRef),
        safeGetOwnUserSnap(firebaseUser.uid),
      ]);
      if (!existingUserSnap) {
        setBusy(false);
        return;
      }

      const linkedTeacher = teacherSnap.exists() ? (teacherSnap.data() as TeacherRecord) : null;
      if (!linkedTeacher) {
        setError('Linked faculty record was not found. Ask your Admin to re-issue your teacher invitation.');
        setBusy(false);
        return;
      }
      if (linkedTeacher.status === 'suspended' || linkedTeacher.status === 'revoked') {
        setError(`Your faculty record is currently ${linkedTeacher.status}. Contact your College Admin.`);
        setBusy(false);
        return;
      }
      if (linkedTeacher.uid && linkedTeacher.uid !== firebaseUser.uid) {
        setError('This invitation has already been claimed by another account.');
        setBusy(false);
        return;
      }

      if (existingUserSnap.exists()) {
        const existingRole = (existingUserSnap.data() as { role?: string }).role;
        if (existingRole === 'super_admin' || existingRole === 'college_admin') {
          setError(
            `You are currently signed in with an Administrator account (${firebaseUser.email}). Sign out in Step 1 and sign in with the invited teacher email (${invite.officialEmail}).`
          );
          setBusy(false);
          return;
        }
        if (existingRole === 'student') {
          setError(
            `This account (${firebaseUser.email}) is already registered as a Student. Sign out in Step 1 and sign in with your invited faculty Google email.`
          );
          setBusy(false);
          return;
        }
      }

      const resolvedName = linkedTeacher.fullName || invite.fullName;
      const resolvedEmpId = linkedTeacher.employeeId || invite.employeeId;
      const resolvedDept = linkedTeacher.departmentId || invite.departmentId;

      const batch = writeBatch(db);
      batch.update(inviteRef, {
        status: 'accepted',
        claimedByUid: firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
      batch.update(teacherRef, {
        uid: firebaseUser.uid,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
      if (existingUserSnap.exists()) {
        batch.update(doc(db, 'users', firebaseUser.uid), {
          fullName: resolvedName,
          role: 'teacher',
          status: 'active',
          departmentId: resolvedDept,
          invitationId: invite.id,
          teacherRecordId: invite.teacherRecordId,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'users', firebaseUser.uid), {
          uid: firebaseUser.uid,
          email: lowerEmail,
          fullName: resolvedName,
          role: 'teacher',
          status: 'active',
          departmentId: resolvedDept,
          invitationId: invite.id,
          teacherRecordId: invite.teacherRecordId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await refreshProfile();
      setNotice(
        `Invitation verified! Welcome ${resolvedName} (Employee ID: ${resolvedEmpId}). Redirecting to your Teacher Dashboard.`
      );
      onNavigate('/teacher');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        setError(
          'Permission denied while verifying invitation. Ensure you are signed in with the exact verified Google email listed on the invitation, and that the code has not already been used or revoked.'
        );
      } else {
        setError(
          msg ||
            'Could not verify invitation. Ensure you are signed in with the exact official email that was invited.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTeacherApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!securitySettings.allowTeacherApplications) {
      setError('Self-service teacher verification applications are currently disabled by the Super Admin. Ask an Admin for a direct invitation.');
      return;
    }
    if (!firebaseUser) {
      setError('Please sign in with your official institutional Google/email account first.');
      return;
    }
    if (!firebaseUser.emailVerified) {
      setError('Please verify your email address before submitting a Teacher Verification application.');
      return;
    }
    const cleanName = clampString(fullName || firebaseUser.displayName || '', 120);
    const cleanEmp = clampString(employeeId, 40);
    const cleanDept = sanitizeId(departmentId);
    if (cleanName.length < 2 || cleanEmp.length < 2) {
      setError('Full name and Employee ID (min 2 characters) are required.');
      return;
    }

    setBusy(true);
    try {
      await auth.authStateReady();
      if (!auth.currentUser || auth.currentUser.uid !== firebaseUser.uid) {
        setBusy(false);
        return;
      }
      await auth.currentUser.getIdToken();
      const userEmail = (firebaseUser.email || '').toLowerCase();
      const existingUserSnap = await safeGetOwnUserSnap(firebaseUser.uid);
      if (!existingUserSnap) {
        setBusy(false);
        return;
      }
      if (existingUserSnap.exists()) {
        const existingRole = (existingUserSnap.data() as { role?: string }).role;
        if (existingRole === 'super_admin' || existingRole === 'college_admin') {
          setError('Administrator accounts cannot submit a teacher verification application.');
          setBusy(false);
          return;
        }
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'teacherApplications', firebaseUser.uid), {
        uid: firebaseUser.uid,
        fullName: cleanName,
        officialEmail: userEmail,
        employeeId: cleanEmp,
        departmentId: cleanDept,
        requestedSubjects: clampString(requestedSubjects, 300),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (!existingUserSnap.exists()) {
        batch.set(doc(db, 'users', firebaseUser.uid), {
          uid: firebaseUser.uid,
          email: userEmail,
          fullName: cleanName,
          role: 'pending',
          status: 'pending',
          departmentId: cleanDept,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await refreshProfile();
      setNotice('Teacher Verification application submitted! An authorized Admin will review and approve or reject your request before Faculty Workspace access is granted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit Teacher Verification application.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-6">
      <div className="max-w-xl mx-auto">
          <div className="flex items-center justify-between mb-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Sign In
          </button>
          <span className="text-xs text-slate-400">
            {regMode === 'student' ? 'Student Verification' : 'Faculty Verification'}
          </span>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="md" />

          <h1 className="mt-5 text-2xl font-bold text-slate-900">
            {regMode === 'student' ? 'Student Registration' : 'Faculty Registration'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {regMode === 'student'
              ? 'Register using your official college details to verify against existing student records. Users cannot self-assign privileged roles.'
              : 'Sign in with your invited official email and enter your Invitation Code. Your Employee ID and profile details are retrieved automatically.'}
          </p>

          {/* Identity Verification Step */}
          <div className="mt-6 p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Step 1 · Verify Your Identity
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  {firebaseUser
                    ? `Signed in as ${firebaseUser.email} (${firebaseUser.emailVerified ? 'Verified' : 'Unverified'})`
                    : 'Connect your institutional Google account or register with email.'}
                </p>
              </div>
              {!firebaseUser ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleConnect}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 whitespace-nowrap"
                >
                  Sign In with Google
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {!firebaseUser.emailVerified && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setError('');
                        const verified = await reloadVerificationStatus();
                        if (verified) {
                          setNotice('Email verification confirmed! You can now complete registration.');
                        } else {
                          setError('Email is still unverified. Click the link in your inbox, then refresh again.');
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 whitespace-nowrap"
                    >
                      Refresh Verification
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSwitchGoogleAccount}
                    className="px-3 py-1.5 text-xs font-medium text-sky-900 bg-white border border-sky-200 rounded-lg hover:bg-sky-50 whitespace-nowrap"
                  >
                    Switch Google Account
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setError('');
                      setNotice('');
                      clearSecurityNotice();
                      await logout();
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                  >
                    Sign Out
                  </button>
                </div>
              )}
            </div>

            {firebaseUser && regMode === 'student' && (effectiveRole === 'super_admin' || effectiveRole === 'college_admin' || effectiveRole === 'teacher') && (
              <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                Preview retained your {effectiveRole === 'teacher' ? 'Teacher' : 'Administrator'} session ({firebaseUser.email}). Click <strong>Switch Google Account</strong> above to register with a different student Gmail account.
              </p>
            )}

            {!firebaseUser && (
              <form onSubmit={handleCreateEmailAccount} className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  aria-label="Full Name"
                  placeholder="Full Name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
                />
                <input
                  type="email"
                  aria-label="Email Address"
                  placeholder="Email address"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
                />
                <input
                  type="password"
                  aria-label="Password"
                  placeholder="Password (min 6 chars)"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                >
                  Create Email Account
                </button>
              </form>
            )}
          </div>

          {/* Registration Option Selector: Students see only "Student"; Faculty view shows Invite / Application */}
          {regMode === 'student' ? (
            <div className="mt-6 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <div className="flex-1 py-2 text-center text-xs font-medium rounded-md bg-white text-slate-900 shadow-sm">
                Student
              </div>
            </div>
          ) : (
            <div className="mt-6 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setTeacherSubTab('invite');
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  teacherSubTab === 'invite'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Teacher Invite
              </button>
              <button
                type="button"
                onClick={() => {
                  setTeacherSubTab('apply');
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  teacherSubTab === 'apply'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Apply as Teacher
              </button>
            </div>
          )}

          {(error || authLoadError || deviceBindingError || sessionTerminatedReason) && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start justify-between gap-2.5 text-sm text-red-800">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {error || authLoadError || deviceBindingError || sessionTerminatedReason}
                </span>
              </div>
              {(deviceBindingError || sessionTerminatedReason) && (
                <button
                  type="button"
                  onClick={clearSecurityNotice}
                  className="text-xs font-medium underline shrink-0"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}

          {notice && (
            <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {regMode === 'student' ? (
            <form onSubmit={handleStudentSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="reg-fullname" className="block text-sm font-medium text-slate-700">
                  Student Full Name
                </label>
                <input
                  id="reg-fullname"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your official name"
                  required
                  className="mt-1.5 w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="reg-number" className="block text-sm font-medium text-slate-700">
                    Register Number
                  </label>
                  <input
                    id="reg-number"
                    type="text"
                    value={registerNumber}
                    onChange={(e) => setRegisterNumber(e.target.value)}
                    placeholder="e.g. REG2026001"
                    required
                    className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="reg-dept" className="block text-sm font-medium text-slate-700">
                    Department ID
                  </label>
                  <input
                    id="reg-dept"
                    type="text"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    placeholder="dept_cse"
                    required
                    className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="reg-class" className="block text-sm font-medium text-slate-700">
                    Class / Section ID
                  </label>
                  <input
                    id="reg-class"
                    type="text"
                    value={classId}
                    onChange={(e) => setClassId(e.target.value)}
                    placeholder="class_cse_3a"
                    required
                    className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <UserCheck className="w-4 h-4" />
                {busy ? 'Verifying Student Details...' : 'Verify & Activate Student Account'}
              </button>
            </form>
          ) : teacherSubTab === 'invite' ? (
            <form onSubmit={handleTeacherClaim} className="mt-5 space-y-4">
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                Enter only the <strong>Invitation Code</strong> issued to your official Google email. Your Employee ID, department, and assigned classes are retrieved automatically from your verified invitation.
              </p>
              <div>
                <label htmlFor="invite-code" className="block text-sm font-medium text-slate-700">
                  Invitation Code
                </label>
                <input
                  id="invite-code"
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="EDU-XXXXXX"
                  required
                  className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <KeyRound className="w-4 h-4" />
                {busy ? 'Verifying Invitation Code...' : 'Verify Invitation Code & Activate'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleTeacherApply} className="mt-5 space-y-4">
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                Submit your institutional details for Admin verification. Teachers cannot self-approve; workspace access unlocks only after an authorized Admin approves your application.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="t-apply-name" className="block text-sm font-medium text-slate-700">
                    Faculty Full Name
                  </label>
                  <input
                    id="t-apply-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Dr. Priya Nair"
                    required
                    className="mt-1.5 w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="t-apply-emp" className="block text-sm font-medium text-slate-700">
                    Employee ID
                  </label>
                  <input
                    id="t-apply-emp"
                    type="text"
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="EMP101"
                    required
                    className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="t-apply-dept" className="block text-sm font-medium text-slate-700">
                    Department ID
                  </label>
                  <input
                    id="t-apply-dept"
                    type="text"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    placeholder="dept_cse"
                    required
                    className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="t-apply-subs" className="block text-sm font-medium text-slate-700">
                    Requested Subjects
                  </label>
                  <input
                    id="t-apply-subs"
                    type="text"
                    value={requestedSubjects}
                    onChange={(e) => setRequestedSubjects(e.target.value)}
                    placeholder="CS301, CS302"
                    className="mt-1.5 w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <UserCheck className="w-4 h-4" />
                {busy ? 'Submitting Application...' : 'Submit Teacher Verification Request'}
              </button>
            </form>
          )}

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              {regMode === 'student' ? 'Invited faculty member?' : 'Registering as a student?'}
            </span>
            <button
              type="button"
              onClick={() => {
                setRegMode(regMode === 'student' ? 'teacher' : 'student');
                setTeacherSubTab('invite');
                setError('');
                setNotice('');
              }}
              className="font-medium text-sky-900 hover:underline"
            >
              {regMode === 'student' ? 'Teacher Registration' : 'Student Registration'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
