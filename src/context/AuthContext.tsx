import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import {
  AccountStatus,
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  UserRole,
} from '../lib/eduhubLogic';
import {
  AdminRecord,
  StudentRecord,
  TeacherRecord,
  UserProfile,
} from '../types/eduhub';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  adminRecord: AdminRecord | null;
  teacherRecord: TeacherRecord | null;
  studentRecord: StudentRecord | null;
  effectiveRole: UserRole | null;
  effectiveStatus: AccountStatus | null;
  profileLoading: boolean;
  signInWithGoogle: () => Promise<User>;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  registerWithEmail: (email: string, password: string, fullName: string) => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminRecord | null>(null);
  const [teacherRecord, setTeacherRecord] = useState<TeacherRecord | null>(null);
  const [studentRecord, setStudentRecord] = useState<StudentRecord | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const loadUserRecords = useCallback(async (user: User | null) => {
    if (!user) {
      setUserProfile(null);
      setAdminRecord(null);
      setTeacherRecord(null);
      setStudentRecord(null);
      return;
    }

    setProfileLoading(true);
    try {
      const userDocRef = doc(db, 'users', user.uid);
      let loadedUser: UserProfile | null = null;
      try {
        const userSnap = await getDoc(userDocRef);
        if (userSnap.exists()) {
          loadedUser = userSnap.data() as UserProfile;
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }

      let loadedAdmin: AdminRecord | null = null;
      try {
        const adminSnap = await getDoc(doc(db, 'admins', user.uid));
        if (adminSnap.exists()) {
          loadedAdmin = adminSnap.data() as AdminRecord;
        }
      } catch {
        // Non-admin users may not have an admin record
        loadedAdmin = null;
      }

      const isBootstrappedSuper =
        user.emailVerified &&
        user.email?.toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();

      if (isBootstrappedSuper && (!loadedAdmin || !loadedUser)) {
        const batch = writeBatch(db);
        if (!loadedAdmin) {
          batch.set(doc(db, 'admins', user.uid), {
            uid: user.uid,
            email: user.email,
            fullName: user.displayName || 'Developer Super Admin',
            level: 'super_admin',
            adminType: 'developer_maintenance',
            status: 'active',
            appointedByUid: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (!loadedUser) {
          batch.set(userDocRef, {
            uid: user.uid,
            email: user.email,
            fullName: user.displayName || 'Developer Super Admin',
            role: 'super_admin',
            status: 'active',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        const refreshedAdmin = await getDoc(doc(db, 'admins', user.uid));
        const refreshedUser = await getDoc(userDocRef);
        loadedAdmin = refreshedAdmin.exists() ? (refreshedAdmin.data() as AdminRecord) : null;
        loadedUser = refreshedUser.exists() ? (refreshedUser.data() as UserProfile) : null;
      }

      setUserProfile(loadedUser);
      setAdminRecord(loadedAdmin);

      if (loadedUser?.role === 'teacher') {
        try {
          const tq = query(
            collection(db, 'teachers'),
            where('uid', '==', user.uid),
            limit(1)
          );
          const tSnap = await getDocs(tq);
          setTeacherRecord(tSnap.empty ? null : (tSnap.docs[0].data() as TeacherRecord));
        } catch {
          setTeacherRecord(null);
        }
      } else {
        setTeacherRecord(null);
      }

      if (loadedUser?.role === 'student' || loadedUser?.role === 'pending') {
        try {
          const sSnap = await getDoc(doc(db, 'students', user.uid));
          setStudentRecord(sSnap.exists() ? (sSnap.data() as StudentRecord) : null);
        } catch {
          setStudentRecord(null);
        }
      } else {
        setStudentRecord(null);
      }
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      await loadUserRecords(user);
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserRecords]);

  const signInWithGoogle = async () => {
    const result = await signInWithPopup(auth, googleProvider);
    await loadUserRecords(result.user);
    return result.user;
  };

  const signInWithEmail = async (email: string, password: string) => {
    const result = await signInWithEmailAndPassword(auth, email.trim(), password);
    await loadUserRecords(result.user);
    return result.user;
  };

  const registerWithEmail = async (email: string, password: string, fullName: string) => {
    const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
    await updateProfile(result.user, { displayName: fullName.trim() });
    await sendEmailVerification(result.user);
    return result.user;
  };

  const sendPasswordReset = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const logout = async () => {
    await signOut(auth);
    setUserProfile(null);
    setAdminRecord(null);
    setTeacherRecord(null);
    setStudentRecord(null);
  };

  const refreshProfile = async () => {
    await loadUserRecords(auth.currentUser);
  };

  const getIdToken = async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  };

  // Resolve authoritative role & status
  let effectiveRole: UserRole | null = null;
  let effectiveStatus: AccountStatus | null = null;

  if (firebaseUser) {
    const isBootstrappedSuper =
      firebaseUser.emailVerified &&
      firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();

    if (isBootstrappedSuper) {
      effectiveRole = 'super_admin';
      effectiveStatus = 'active';
    } else if (adminRecord && adminRecord.status === 'active') {
      effectiveRole = adminRecord.level;
      effectiveStatus = 'active';
    } else if (adminRecord && adminRecord.status === 'revoked') {
      effectiveRole = userProfile?.role === 'teacher' || userProfile?.role === 'student' ? userProfile.role : 'pending';
      effectiveStatus = 'revoked';
    } else if (userProfile) {
      effectiveRole = userProfile.role;
      effectiveStatus = userProfile.status;
    }
  }

  return (
    <AuthContext.Provider
      value={{
        authReady,
        firebaseUser,
        userProfile,
        adminRecord,
        teacherRecord,
        studentRecord,
        effectiveRole,
        effectiveStatus,
        profileLoading,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        sendPasswordReset,
        logout,
        refreshProfile,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
