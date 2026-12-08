import React, { useState } from 'react';
import {
  doc,
  getDoc,
  serverTimestamp,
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
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  clampString,
  isValidEmail,
  sanitizeId,
  verifyStudentRosterMatch,
  verifyTeacherInvitationMatch,
} from '../lib/eduhubLogic';
import { StudentRosterEntry, TeacherInvitation } from '../types/eduhub';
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

export function LoginPage({ onNavigate }: AuthViewProps) {
  const {
    firebaseUser,
    effectiveRole,
    effectiveStatus,
    signInWithGoogle,
    signInWithEmail,
    sendPasswordReset,
    logout,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [roleHint, setRoleHint] = useState<'student' | 'teacher'>('student');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGoogleLogin = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await signInWithGoogle();
      onNavigate(roleHint === 'teacher' ? '/teacher' : '/student');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!isValidEmail(email)) {
      setError('Please enter a valid institutional email address.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'reset') {
        await sendPasswordReset(email);
        setNotice('Password reset instructions have been sent to your email address.');
      } else {
        if (password.length < 6) {
          setError('Password must be at least 6 characters.');
          setBusy(false);
          return;
        }
        await signInWithEmail(email, password);
        onNavigate(roleHint === 'teacher' ? '/teacher' : '/student');
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-6">
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center justify-between mb-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            Home
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin-portal')}
            className="text-sm font-medium text-sky-900 hover:text-sky-700"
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
              onClick={() => setRoleHint('student')}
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
              onClick={() => setRoleHint('teacher')}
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
            {mode === 'login'
              ? roleHint === 'teacher'
                ? 'Faculty Sign In'
                : 'Student Sign In'
              : 'Reset Your Password'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {mode === 'login'
              ? 'Sign in with your verified college Google account or registered email.'
              : 'Enter your registered email address to receive a password reset link.'}
          </p>

          {error && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {mode === 'login' && (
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
                <span className="text-xs text-slate-400">or email credentials</span>
                <div className="flex-1 h-px bg-slate-200" />
              </div>
            </div>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-4">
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

            {mode === 'login' && (
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setError('');
                      setNotice('');
                    }}
                    className="text-xs font-medium text-sky-900 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  required
                  className="mt-1.5 w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors disabled:opacity-60"
            >
              {busy
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : 'Send Reset Link'}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className="w-full py-2 text-sm font-medium text-slate-600 hover:text-slate-900"
              >
                Back to Sign In
              </button>
            )}
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between text-sm">
            <span className="text-slate-600">New student or invited teacher?</span>
            <button
              type="button"
              onClick={() => onNavigate('/register')}
              className="font-medium text-sky-900 hover:underline"
            >
              Verify &amp; Register
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function RegisterPage({ onNavigate }: AuthViewProps) {
  const {
    firebaseUser,
    signInWithGoogle,
    registerWithEmail,
    refreshProfile,
  } = useAuth();

  const [tab, setTab] = useState<'student' | 'teacher'>('student');
  const [fullName, setFullName] = useState('');
  const [registerNumber, setRegisterNumber] = useState('');
  const [departmentId, setDepartmentId] = useState('dept_cse');
  const [classId, setClassId] = useState('class_cse_3a');

  // Optional email/password creation if not signed in via Google
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');

  // Teacher invitation claim inputs
  const [invitationId, setInvitationId] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGoogleConnect = async () => {
    setError('');
    setNotice('');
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
      setError('Your email must be verified before roster verification can proceed.');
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

      const batch = writeBatch(db);
      if (check.matched && rosterEntry) {
        batch.update(doc(db, 'studentRoster', cleanReg), {
          status: 'claimed',
          claimedByUid: firebaseUser.uid,
          updatedAt: serverTimestamp(),
        });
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
        batch.set(doc(db, 'students', firebaseUser.uid), {
          uid: firebaseUser.uid,
          registerNumber: cleanReg,
          fullName: cleanName,
          email: userEmail,
          departmentId: rosterEntry.departmentId,
          classId: rosterEntry.classId,
          assignedTeacherUid: rosterEntry.assignedTeacherUid || '',
          assignedTeacherName: rosterEntry.assignedTeacherName || '',
          verificationStatus: 'verified',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        await refreshProfile();
        setNotice('Roster match confirmed! Your Student account is now active.');
        onNavigate('/student');
      } else {
        // Submit pending verification request for Admin review
        const cleanDept = sanitizeId(departmentId);
        const cleanClass = sanitizeId(classId);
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

    const cleanInviteId = sanitizeId(invitationId);
    if (!cleanInviteId || inviteCode.trim().length < 4) {
      setError('Enter both your Invitation ID and Invitation Code provided by your Admin.');
      return;
    }

    setBusy(true);
    try {
      const inviteRef = doc(db, 'teacherInvitations', cleanInviteId);
      const inviteSnap = await getDoc(inviteRef);
      const invite = inviteSnap.exists() ? (inviteSnap.data() as TeacherInvitation) : null;

      const check = verifyTeacherInvitationMatch({
        userEmail: firebaseUser.email || '',
        inviteCodeInput: inviteCode,
        invitation: invite,
      });

      if (!check.valid || !invite) {
        setError(check.reason);
        setBusy(false);
        return;
      }

      const batch = writeBatch(db);
      batch.update(inviteRef, {
        status: 'accepted',
        claimedByUid: firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'teachers', invite.teacherRecordId), {
        uid: firebaseUser.uid,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', firebaseUser.uid), {
        uid: firebaseUser.uid,
        email: (firebaseUser.email || '').toLowerCase(),
        fullName: invite.fullName,
        role: 'teacher',
        status: 'active',
        departmentId: invite.departmentId,
        invitationId: invite.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await refreshProfile();
      setNotice('Teacher invitation verified! Redirecting to your Teacher Portal.');
      onNavigate('/teacher');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not verify invitation. Ensure you are signed in with the exact official email that was invited.'
      );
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
            Home
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="text-sm font-medium text-sky-900 hover:underline"
          >
            Already registered? Sign In
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="md" />

          <h1 className="mt-5 text-2xl font-bold text-slate-900">
            Account Verification &amp; Registration
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Roles are verified against your college roster or an official Admin invitation. Users cannot self-assign privileged roles.
          </p>

          {/* Identity Verification Step */}
          <div className="mt-6 p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="flex items-center justify-between gap-4">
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
              {!firebaseUser && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleConnect}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 whitespace-nowrap"
                >
                  Sign In with Google
                </button>
              )}
            </div>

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

          {/* Role Verification Tabs */}
          <div className="mt-6 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setTab('student');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                tab === 'student'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Student Roster Registration
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('teacher');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                tab === 'teacher'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Claim Teacher Invitation
            </button>
          </div>

          {error && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'student' ? (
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
                {busy ? 'Verifying against Roster...' : 'Verify & Activate Student Account'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleTeacherClaim} className="mt-5 space-y-4">
              <div>
                <label htmlFor="invite-id" className="block text-sm font-medium text-slate-700">
                  Invitation ID
                </label>
                <input
                  id="invite-id"
                  type="text"
                  value={invitationId}
                  onChange={(e) => setInvitationId(e.target.value)}
                  placeholder="inv_..."
                  required
                  className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="invite-code" className="block text-sm font-medium text-slate-700">
                  Invitation Code
                </label>
                <input
                  id="invite-code"
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="EDU-..."
                  required
                  className="mt-1.5 w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <KeyRound className="w-4 h-4" />
                {busy ? 'Verifying Invitation...' : 'Verify Official Invitation & Activate'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
