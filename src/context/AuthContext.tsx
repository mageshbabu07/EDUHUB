import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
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
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import {
  AccountStatus,
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  UserRole,
  clampString,
  isPrimarySuperAdminEmail,
  isSessionValid,
  resolveAuthenticatedAccountState,
  sanitizeId,
  validateDeviceEnrollment,
} from '../lib/eduhubLogic';
import {
  AdminRecord,
  DeviceLock,
  StudentRecord,
  SystemSecuritySettings,
  TeacherRecord,
  UserDevice,
  UserProfile,
  UserSession,
} from '../types/eduhub';

export interface DeviceContextInfo {
  deviceId: string;
  platform: string;
  browser: string;
  deviceLabel: string;
  storageMechanism: string;
}

const DEFAULT_SECURITY_SETTINGS: Omit<SystemSecuritySettings, 'updatedByUid' | 'updatedAt'> = {
  id: 'security',
  enforceSingleDeviceForRegularUsers: true,
  sessionTimeoutMinutes: 480,
  requireReauthForSensitiveActions: true,
  allowTeacherApplications: true,
  allowOpenStudentRegistration: true,
};

const ACTIVE_SESSION_STORAGE_KEY = 'eduhub_active_session_id';

function safeGetSessionItem(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetSessionItem(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage restriction inside sandboxed iframes
  }
}

function safeRemoveSessionItem(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage restriction inside sandboxed iframes
  }
}

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  adminRecord: AdminRecord | null;
  teacherRecord: TeacherRecord | null;
  studentRecord: StudentRecord | null;
  userDevice: UserDevice | null;
  deviceContext: DeviceContextInfo | null;
  activeSession: UserSession | null;
  securitySettings: Omit<SystemSecuritySettings, 'updatedByUid' | 'updatedAt'>;
  deviceBindingError: string;
  sessionTerminatedReason: string;
  effectiveRole: UserRole | null;
  effectiveStatus: AccountStatus | null;
  profileLoading: boolean;
  authLoadError: string;
  clearSecurityNotice: () => void;
  signInWithGoogle: (emailHint?: string) => Promise<User>;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  registerWithEmail: (email: string, password: string, fullName: string) => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  reloadVerificationStatus: () => Promise<boolean>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  verifyOrReauthenticateSensitive: (password?: string) => Promise<{ ok: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminRecord | null>(null);
  const [teacherRecord, setTeacherRecord] = useState<TeacherRecord | null>(null);
  const [studentRecord, setStudentRecord] = useState<StudentRecord | null>(null);
  const [userDevice, setUserDevice] = useState<UserDevice | null>(null);
  const [deviceContext, setDeviceContext] = useState<DeviceContextInfo | null>(null);
  const [activeSession, setActiveSession] = useState<UserSession | null>(null);
  const [securitySettings, setSecuritySettings] = useState<
    Omit<SystemSecuritySettings, 'updatedByUid' | 'updatedAt'>
  >(DEFAULT_SECURITY_SETTINGS);
  const [deviceBindingError, setDeviceBindingError] = useState('');
  const [sessionTerminatedReason, setSessionTerminatedReason] = useState('');
  const [authLoadError, setAuthLoadError] = useState('');
  const [profileLoading, setProfileLoading] = useState(false);
  const [, setVerificationTick] = useState(0);

  const sessionAuditLoggedRef = useRef<string | null>(null);
  const deviceContextRef = useRef<DeviceContextInfo | null>(null);
  const inFlightLoadRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const lastLoadedUidRef = useRef<string | null>(null);

  const clearSecurityNotice = useCallback(() => {
    setDeviceBindingError('');
    setSessionTerminatedReason('');
    setAuthLoadError('');
  }, []);

  const fetchServerDeviceContext = useCallback(async (): Promise<DeviceContextInfo | null> => {
    try {
      const resp = await fetch('/api/security/device-context', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as DeviceContextInfo;
      if (data?.deviceId) {
        deviceContextRef.current = data;
        setDeviceContext(data);
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const loadUserRecords = useCallback(
    async (user: User | null, options?: { force?: boolean }) => {
      if (!user) {
        inFlightLoadRef.current = null;
        lastLoadedUidRef.current = null;
        setUserProfile(null);
        setAdminRecord(null);
        setTeacherRecord(null);
        setStudentRecord(null);
        setUserDevice(null);
        setActiveSession(null);
        setAuthLoadError('');
        return;
      }

      if (!options?.force && inFlightLoadRef.current?.uid === user.uid) {
        return inFlightLoadRef.current.promise;
      }

      const run = (async () => {
        setProfileLoading(true);
        setAuthLoadError('');
        try {
          await auth.authStateReady();
          // Guarantee Auth ID token is ready and session hasn't signed out mid-flight
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
            return;
          }
          try {
            await auth.currentUser.getIdToken();
          } catch {
            // Proceed and let Firestore surface any genuine auth error
          }
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
            return;
          }

          const userDocRef = doc(db, 'users', user.uid);
          let loadedUser: UserProfile | null = null;
          let fetchedUserDoc = false;
          let lastReadErr: unknown = null;

          for (let attempt = 0; attempt < 3; attempt++) {
            if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
              return;
            }
            try {
              const userSnap = await getDoc(userDocRef);
              if (userSnap.exists()) {
                loadedUser = userSnap.data() as UserProfile;
              }
              fetchedUserDoc = true;
              break;
            } catch (err) {
              lastReadErr = err;
              if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
                return;
              }
              const errCode = (err as { code?: string } | null)?.code || '';
              if (attempt < 2 && (errCode === 'permission-denied' || String(err).includes('Missing or insufficient permissions'))) {
                try {
                  await auth.currentUser.getIdToken(true);
                } catch {
                  // Ignore token refresh failure if signing out
                }
                // Brief yield so Firestore SDK's IdTokenListener receives the refreshed token
                await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 180 : 350));
                continue;
              }
              break;
            }
          }

          if (!fetchedUserDoc) {
            if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
              return;
            }
            handleFirestoreError(lastReadErr, OperationType.GET, `users/${user.uid}`);
          }

          let loadedAdmin: AdminRecord | null = null;
          try {
            const adminSnap = await getDoc(doc(db, 'admins', user.uid));
            if (adminSnap.exists()) {
              loadedAdmin = adminSnap.data() as AdminRecord;
            }
          } catch {
            loadedAdmin = null;
          }

        const isBootstrappedSuper =
          user.emailVerified &&
          user.email?.toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();

        const needsAdminProvision =
          isBootstrappedSuper &&
          (!loadedAdmin || loadedAdmin.level !== 'super_admin' || loadedAdmin.status !== 'active');
        const needsUserProvision =
          isBootstrappedSuper &&
          (!loadedUser || loadedUser.role !== 'super_admin' || loadedUser.status !== 'active');

        if (needsAdminProvision || needsUserProvision) {
          const lowerEmail = (user.email || '').toLowerCase();
          try {
            const batch = writeBatch(db);
            if (!loadedAdmin) {
              batch.set(doc(db, 'admins', user.uid), {
                uid: user.uid,
                email: lowerEmail,
                fullName: clampString(user.displayName || 'Developer Super Admin', 120),
                level: 'super_admin',
                adminType: 'developer_maintenance',
                status: 'active',
                appointedByUid: user.uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } else if (needsAdminProvision) {
              batch.update(doc(db, 'admins', user.uid), {
                level: 'super_admin',
                status: 'active',
                updatedAt: serverTimestamp(),
              });
            }

            if (!loadedUser) {
              batch.set(userDocRef, {
                uid: user.uid,
                email: lowerEmail,
                fullName: clampString(user.displayName || 'Developer Super Admin', 120),
                role: 'super_admin',
                status: 'active',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } else if (needsUserProvision) {
              batch.update(userDocRef, {
                role: 'super_admin',
                status: 'active',
                updatedAt: serverTimestamp(),
              });
            }

            await batch.commit();
            const refreshedAdmin = await getDoc(doc(db, 'admins', user.uid));
            const refreshedUser = await getDoc(userDocRef);
            loadedAdmin = refreshedAdmin.exists() ? (refreshedAdmin.data() as AdminRecord) : loadedAdmin;
            loadedUser = refreshedUser.exists() ? (refreshedUser.data() as UserProfile) : loadedUser;
          } catch {
            // Fall through safely; backend verification & Firestore rules remain authoritative
          }
        }

        // Load system security policy if verified
        let currentSettings = DEFAULT_SECURITY_SETTINGS;
        if (user.emailVerified) {
          try {
            const secSnap = await getDoc(doc(db, 'systemSettings', 'security'));
            if (secSnap.exists()) {
              const s = secSnap.data() as SystemSecuritySettings;
              currentSettings = {
                id: s.id,
                enforceSingleDeviceForRegularUsers: s.enforceSingleDeviceForRegularUsers,
                sessionTimeoutMinutes: s.sessionTimeoutMinutes,
                requireReauthForSensitiveActions: s.requireReauthForSensitiveActions,
                allowTeacherApplications: s.allowTeacherApplications,
                allowOpenStudentRegistration: s.allowOpenStudentRegistration,
              };
            }
          } catch {
            // Keep safe defaults
          }
        }
        setSecuritySettings(currentSettings);

        let loadedStudent: StudentRecord | null = null;
        if (!loadedUser || loadedUser.role === 'student' || loadedUser.role === 'pending') {
          try {
            const sSnap = await getDoc(doc(db, 'students', user.uid));
            if (sSnap.exists()) {
              loadedStudent = sSnap.data() as StudentRecord;
            }
          } catch {
            loadedStudent = null;
          }
        }

        const accountState = resolveAuthenticatedAccountState({
          authUid: user.uid,
          authEmail: user.email,
          isBootstrappedSuper,
          userProfile: loadedUser,
          adminRecord: loadedAdmin,
          studentRecord: loadedStudent,
        });

        console.info('[EduHub Auth] Resolved authenticated account state', {
          uid: user.uid,
          email: (user.email || '').toLowerCase(),
          matchedUserProfile: accountState.matchedUserProfile,
          userProfileStatus: accountState.matchedUserProfile ? loadedUser?.status : 'none',
          matchedAdminRecord: accountState.matchedAdminRecord,
          adminStatus: accountState.matchedAdminRecord ? loadedAdmin?.status : 'none',
          matchedStudentRecord: accountState.matchedStudentRecord,
          studentVerificationStatus: accountState.matchedStudentRecord
            ? loadedStudent?.verificationStatus
            : 'none',
          resolvedRole: accountState.resolvedRole,
          resolvedStatus: accountState.resolvedStatus,
          isDeactivated: accountState.isDeactivated,
          shouldEnforceDeviceLock: accountState.shouldEnforceDeviceLock,
        });

        if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
          return;
        }

        setUserProfile(accountState.matchedUserProfile ? loadedUser : null);
        setAdminRecord(accountState.matchedAdminRecord ? loadedAdmin : null);
        setStudentRecord(accountState.matchedStudentRecord ? loadedStudent : null);

        // Enforce deactivation / suspension ONLY for this matched UID + email
        if (accountState.isDeactivated) {
          setSessionTerminatedReason(accountState.deactivationMessage);
          setTeacherRecord(null);
          setActiveSession(null);
          await signOut(auth);
          return;
        }

        setSessionTerminatedReason('');
        const resolvedRole = accountState.resolvedRole;
        const resolvedStatus = accountState.resolvedStatus;

        if (user.emailVerified && (accountState.shouldEnforceDeviceLock || isBootstrappedSuper)) {
          const devCtx = (await fetchServerDeviceContext()) ?? deviceContextRef.current;
          if (devCtx) {
            let existingDevice: UserDevice | null = null;
            try {
              const devSnap = await getDoc(doc(db, 'userDevices', user.uid));
              if (devSnap.exists()) {
                existingDevice = devSnap.data() as UserDevice;
              }
            } catch {
              existingDevice = null;
            }

            let lockRec: DeviceLock | null = null;
            if (resolvedRole === 'college_admin') {
              try {
                const lockSnap = await getDoc(doc(db, 'deviceLocks', devCtx.deviceId));
                if (lockSnap.exists()) {
                  lockRec = lockSnap.data() as DeviceLock;
                }
              } catch {
                lockRec = null;
              }
            }

            const enrollment = validateDeviceEnrollment({
              role: resolvedRole,
              existingDeviceId: existingDevice?.deviceId ?? null,
              incomingDeviceId: devCtx.deviceId,
              deviceLockBoundUid: lockRec?.boundUid ?? null,
              userUid: user.uid,
              enforceSingleDevice: currentSettings.enforceSingleDeviceForRegularUsers,
            });

            if (!enrollment.allowed) {
              setDeviceBindingError(enrollment.reason);
              setUserDevice(existingDevice);
              setActiveSession(null);
              await signOut(auth);
              return;
            }

            setDeviceBindingError('');

            // Persist or refresh device enrollment record when active profile exists or super_admin
            if ((accountState.matchedUserProfile && resolvedStatus === 'active') || isBootstrappedSuper) {
              try {
                const batch = writeBatch(db);
                if (!existingDevice) {
                  batch.set(doc(db, 'userDevices', user.uid), {
                    uid: user.uid,
                    email: (user.email || '').toLowerCase(),
                    role: resolvedRole,
                    deviceId: devCtx.deviceId,
                    deviceLabel: devCtx.deviceLabel,
                    platform: devCtx.platform,
                    browser: devCtx.browser,
                    status: 'active',
                    registeredAt: serverTimestamp(),
                    lastSeenAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                } else if (resolvedRole === 'teacher' || resolvedRole === 'student') {
                  batch.update(doc(db, 'userDevices', user.uid), {
                    deviceId: devCtx.deviceId,
                    deviceLabel: devCtx.deviceLabel,
                    platform: devCtx.platform,
                    browser: devCtx.browser,
                    lastSeenAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                } else if (resolvedRole !== 'super_admin') {
                  batch.update(doc(db, 'userDevices', user.uid), {
                    deviceLabel: devCtx.deviceLabel,
                    platform: devCtx.platform,
                    browser: devCtx.browser,
                    lastSeenAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }

                if (enrollment.requiresLockWrite && resolvedRole === 'college_admin') {
                  batch.set(doc(db, 'deviceLocks', devCtx.deviceId), {
                    deviceId: devCtx.deviceId,
                    boundUid: user.uid,
                    role: resolvedRole,
                    lockedAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
                await batch.commit();
                const updatedDev = await getDoc(doc(db, 'userDevices', user.uid));
                setUserDevice(updatedDev.exists() ? (updatedDev.data() as UserDevice) : existingDevice);
              } catch {
                setUserDevice(existingDevice);
              }
            }

            // Create or validate tracked login session
            if (resolvedStatus === 'active') {
              const storedSid = safeGetSessionItem(ACTIVE_SESSION_STORAGE_KEY);
              const candidateSid = storedSid && storedSid.startsWith(`sess_${user.uid.slice(0, 8)}`)
                ? sanitizeId(storedSid)
                : sanitizeId(
                    `sess_${user.uid.slice(0, 8)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
                  );

              let sessionRec: UserSession | null = null;
              let createFreshSession = false;
              try {
                const existingSessSnap = await getDoc(doc(db, 'userSessions', candidateSid));
                if (existingSessSnap.exists()) {
                  const candidateData = existingSessSnap.data() as UserSession;
                  if (candidateData.uid !== user.uid) {
                    safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
                    createFreshSession = true;
                  } else {
                    const validity = isSessionValid(candidateData, Date.now());
                    if (!validity.valid) {
                      safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
                      if (candidateData.status === 'revoked') {
                        setSessionTerminatedReason(validity.reason);
                        await signOut(auth);
                        return;
                      }
                      createFreshSession = true;
                    } else {
                      sessionRec = candidateData;
                    }
                  }
                } else {
                  createFreshSession = true;
                }
              } catch {
                createFreshSession = true;
              }

              const timeoutMs = Math.max(5, currentSettings.sessionTimeoutMinutes) * 60 * 1000;
              if (createFreshSession) {
                const newSid = sanitizeId(
                  `sess_${user.uid.slice(0, 8)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
                );
                try {
                  await setDoc(doc(db, 'userSessions', newSid), {
                    id: newSid,
                    uid: user.uid,
                    email: (user.email || '').toLowerCase(),
                    role: resolvedRole,
                    deviceId: devCtx.deviceId,
                    deviceLabel: devCtx.deviceLabel,
                    platform: devCtx.platform,
                    browser: devCtx.browser,
                    status: 'active',
                    expiresAtMillis: Date.now() + timeoutMs,
                    createdAt: serverTimestamp(),
                    lastActiveAt: serverTimestamp(),
                  });
                  safeSetSessionItem(ACTIVE_SESSION_STORAGE_KEY, newSid);
                  const freshSnap = await getDoc(doc(db, 'userSessions', newSid));
                  sessionRec = freshSnap.exists() ? (freshSnap.data() as UserSession) : null;

                  // Record Admin login in immutable audit log
                  if (
                    (resolvedRole === 'super_admin' || resolvedRole === 'college_admin') &&
                    sessionAuditLoggedRef.current !== newSid
                  ) {
                    sessionAuditLoggedRef.current = newSid;
                    const logId = sanitizeId(`log_login_${Date.now().toString(36)}`);
                    await setDoc(doc(db, 'auditLogs', logId), {
                      id: logId,
                      actorUid: user.uid,
                      actorEmail: (user.email || '').toLowerCase(),
                      action: 'ADMIN_SESSION_LOGIN',
                      targetType: 'userSession',
                      targetId: newSid,
                      summary: `${resolvedRole === 'super_admin' ? 'Super Admin' : 'Secondary Admin'} signed in from ${devCtx.deviceLabel} (${devCtx.deviceId})`,
                      createdAt: serverTimestamp(),
                    }).catch(() => undefined);
                  }
                } catch {
                  sessionRec = null;
                }
              } else if (sessionRec) {
                safeSetSessionItem(ACTIVE_SESSION_STORAGE_KEY, sessionRec.id);
              }
              setActiveSession(sessionRec);
            }
          }
        } else {
          setDeviceBindingError('');
          setActiveSession(null);
        }

        if (resolvedRole === 'teacher') {
          try {
            if (loadedUser?.teacherRecordId) {
              const tDoc = await getDoc(doc(db, 'teachers', loadedUser.teacherRecordId));
              if (tDoc.exists()) {
                setTeacherRecord(tDoc.data() as TeacherRecord);
              } else {
                const tq = query(
                  collection(db, 'teachers'),
                  where('uid', '==', user.uid),
                  limit(1)
                );
                const tSnap = await getDocs(tq);
                setTeacherRecord(tSnap.empty ? null : (tSnap.docs[0].data() as TeacherRecord));
              }
            } else {
              const tq = query(
                collection(db, 'teachers'),
                where('uid', '==', user.uid),
                limit(1)
              );
              const tSnap = await getDocs(tq);
              setTeacherRecord(tSnap.empty ? null : (tSnap.docs[0].data() as TeacherRecord));
            }
          } catch {
            setTeacherRecord(null);
          }
        } else {
          setTeacherRecord(null);
        }

        lastLoadedUidRef.current = user.uid;
        } finally {
          setProfileLoading(false);
          if (inFlightLoadRef.current?.uid === user.uid) {
            inFlightLoadRef.current = null;
          }
        }
      })();

      inFlightLoadRef.current = { uid: user.uid, promise: run };
      return run;
    },
    [fetchServerDeviceContext]
  );

  useEffect(() => {
    fetchServerDeviceContext();
  }, [fetchServerDeviceContext]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      const nextUid = user?.uid ?? null;
      if (nextUid && nextUid !== lastLoadedUidRef.current) {
        // Switching to a different Firebase user: clear all stale notices & cached records immediately
        clearSecurityNotice();
        setUserProfile(null);
        setAdminRecord(null);
        setTeacherRecord(null);
        setStudentRecord(null);
        setUserDevice(null);
        setActiveSession(null);
      }
      setFirebaseUser(user);
      try {
        await loadUserRecords(user);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setAuthLoadError(msg);
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, [clearSecurityNotice, loadUserRecords]);

  // Real-time enforcement of remote session revocation & Super Admin deactivation
  useEffect(() => {
    if (!authReady || !firebaseUser || !auth.currentUser || auth.currentUser.uid !== firebaseUser.uid) {
      return;
    }
    const uid = firebaseUser.uid;
    const isPrimary =
      firebaseUser.emailVerified && isPrimarySuperAdminEmail(firebaseUser.email);

    const unsubUser = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!auth.currentUser || auth.currentUser.uid !== uid) return;
        if (!snap.exists()) return;
        const data = snap.data() as UserProfile;
        if (data.uid !== uid) return;
        setUserProfile(data);
        const isRemovedEnrollmentOnly =
          data.role === 'pending' &&
          data.status === 'revoked' &&
          !data.deactivatedByUid &&
          (!adminRecord || adminRecord.uid !== uid);
        if (
          !isPrimary &&
          (data.status === 'suspended' || (data.status === 'revoked' && !isRemovedEnrollmentOnly))
        ) {
          const msg = data.deactivatedReason || 'Your account was deactivated by the Super Admin.';
          console.info('[EduHub Auth] Live user listener enforced account block', {
            uid,
            email: data.email,
            status: data.status,
          });
          setSessionTerminatedReason(msg);
          safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
          signOut(auth).catch(() => undefined);
        } else if (
          data.status === 'active' ||
          data.status === 'pending' ||
          isRemovedEnrollmentOnly
        ) {
          setSessionTerminatedReason('');
        }
      },
      () => undefined
    );

    const unsubAdmin =
      adminRecord && adminRecord.uid === uid && !isPrimary
        ? onSnapshot(
            doc(db, 'admins', uid),
            (snap) => {
              if (!auth.currentUser || auth.currentUser.uid !== uid) return;
              if (!snap.exists()) return;
              const data = snap.data() as AdminRecord;
              if (data.uid !== uid) return;
              setAdminRecord(data);
              if (data.status === 'revoked') {
                setSessionTerminatedReason(
                  data.deactivatedReason || 'Administrator access was revoked by the Super Admin.'
                );
                safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
                signOut(auth).catch(() => undefined);
              } else if (data.status === 'active') {
                setSessionTerminatedReason('');
              }
            },
            () => undefined
          )
        : () => undefined;

    const unsubSession =
      activeSession?.id && activeSession.uid === uid
        ? onSnapshot(
            doc(db, 'userSessions', activeSession.id),
            (snap) => {
              if (!auth.currentUser || auth.currentUser.uid !== uid) return;
              if (!snap.exists()) return;
              const sess = snap.data() as UserSession;
              if (sess.uid !== uid) return;
              setActiveSession(sess);
              const validity = isSessionValid(sess, Date.now());
              if (!validity.valid && sess.status === 'revoked') {
                setSessionTerminatedReason(
                  sess.revokeReason || 'This session was remotely revoked by the Super Admin.'
                );
                safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
                signOut(auth).catch(() => undefined);
              }
            },
            () => undefined
          )
        : () => undefined;

    return () => {
      unsubUser();
      unsubAdmin();
      unsubSession();
    };
  }, [authReady, firebaseUser, adminRecord?.uid, activeSession?.id, activeSession?.uid]);

  const signInWithGoogle = async (emailHint?: string) => {
    clearSecurityNotice();
    safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
    const provider = emailHint?.trim()
      ? (() => {
          const hinted = new GoogleAuthProvider();
          hinted.setCustomParameters({
            prompt: 'select_account',
            login_hint: emailHint.trim().toLowerCase(),
          });
          return hinted;
        })()
      : googleProvider;
    const result = await signInWithPopup(auth, provider);
    await loadUserRecords(result.user);
    return result.user;
  };

  const signInWithEmail = async (email: string, password: string) => {
    clearSecurityNotice();
    safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
    const result = await signInWithEmailAndPassword(auth, email.trim(), password);
    await loadUserRecords(result.user);
    return result.user;
  };

  const registerWithEmail = async (email: string, password: string, fullName: string) => {
    clearSecurityNotice();
    safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
    const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
    await updateProfile(result.user, { displayName: fullName.trim() });
    await sendEmailVerification(result.user);
    return result.user;
  };

  const sendPasswordReset = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const logout = async () => {
    const currentUser = auth.currentUser;
    const currentSessId =
      activeSession?.id || safeGetSessionItem(ACTIVE_SESSION_STORAGE_KEY);

    if (currentUser && currentSessId) {
      try {
        await updateDoc(doc(db, 'userSessions', currentSessId), {
          status: 'logged_out',
          revokedAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
        });
      } catch {
        // Proceed with client sign-out even if session doc update is blocked
      }
      if (
        (adminRecord?.status === 'active' ||
          (currentUser.emailVerified && isPrimarySuperAdminEmail(currentUser.email))) &&
        currentUser.emailVerified
      ) {
        const logId = sanitizeId(`log_logout_${Date.now().toString(36)}`);
        await setDoc(doc(db, 'auditLogs', logId), {
          id: logId,
          actorUid: currentUser.uid,
          actorEmail: (currentUser.email || '').toLowerCase(),
          action: 'ADMIN_SESSION_LOGOUT',
          targetType: 'userSession',
          targetId: currentSessId,
          summary: `Administrator signed out from session ${currentSessId}`,
          createdAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    }

    safeRemoveSessionItem(ACTIVE_SESSION_STORAGE_KEY);
    sessionAuditLoggedRef.current = null;
    lastLoadedUidRef.current = null;
    clearSecurityNotice();
    await signOut(auth);
    setUserProfile(null);
    setAdminRecord(null);
    setTeacherRecord(null);
    setStudentRecord(null);
    setUserDevice(null);
    setActiveSession(null);
  };

  const refreshProfile = useCallback(async () => {
    await loadUserRecords(auth.currentUser, { force: true });
  }, [loadUserRecords]);

  const reloadVerificationStatus = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setFirebaseUser(auth.currentUser);
    setVerificationTick((n) => n + 1);
    await loadUserRecords(auth.currentUser, { force: true });
    return Boolean(auth.currentUser.emailVerified);
  };

  const getIdToken = useCallback(async (forceRefresh = false) => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken(forceRefresh);
  }, []);

  const verifyOrReauthenticateSensitive = async (
    password?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!auth.currentUser) {
      return { ok: false, error: 'Authentication required.' };
    }
    try {
      const token = await auth.currentUser.getIdToken();
      const firstCheck = await fetch('/api/security/verify-reauth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ maxAgeSeconds: 300 }),
      });
      if (firstCheck.ok) {
        return { ok: true };
      }

      if (!securitySettings.requireReauthForSensitiveActions) {
        return { ok: true };
      }

      // Fresh reauthentication required
      const usesPasswordProvider = auth.currentUser.providerData.some(
        (p) => p.providerId === 'password'
      );
      if (password && usesPasswordProvider && auth.currentUser.email) {
        const cred = EmailAuthProvider.credential(auth.currentUser.email, password);
        await reauthenticateWithCredential(auth.currentUser, cred);
      } else {
        await reauthenticateWithPopup(auth.currentUser, googleProvider);
      }

      const freshToken = await auth.currentUser.getIdToken(true);
      const secondCheck = await fetch('/api/security/verify-reauth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
        },
        body: JSON.stringify({ maxAgeSeconds: 300 }),
      });
      if (secondCheck.ok) {
        return { ok: true };
      }
      const data = await secondCheck.json().catch(() => ({}));
      return { ok: false, error: data.error || 'Reauthentication verification failed.' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Reauthentication was cancelled or failed.',
      };
    }
  };

  // Resolve authoritative role & status strictly for the currently authenticated UID
  let effectiveRole: UserRole | null = null;
  let effectiveStatus: AccountStatus | null = null;

  if (firebaseUser) {
    const matchedUserProfile =
      userProfile && userProfile.uid === firebaseUser.uid ? userProfile : null;
    const matchedAdminRecord =
      adminRecord && adminRecord.uid === firebaseUser.uid ? adminRecord : null;
    const isBootstrappedSuper =
      firebaseUser.emailVerified &&
      firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();

    if (isBootstrappedSuper) {
      effectiveRole = 'super_admin';
      effectiveStatus = 'active';
    } else if (matchedAdminRecord && matchedAdminRecord.status === 'active') {
      effectiveRole = matchedAdminRecord.level;
      effectiveStatus =
        matchedUserProfile?.status === 'suspended' || matchedUserProfile?.status === 'revoked'
          ? matchedUserProfile.status
          : 'active';
    } else if (matchedAdminRecord && matchedAdminRecord.status === 'revoked') {
      effectiveRole =
        matchedUserProfile?.role === 'teacher' || matchedUserProfile?.role === 'student'
          ? matchedUserProfile.role
          : 'pending';
      effectiveStatus = 'revoked';
    } else if (matchedUserProfile) {
      effectiveRole = matchedUserProfile.role;
      effectiveStatus = matchedUserProfile.status;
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
        userDevice,
        deviceContext,
        activeSession,
        securitySettings,
        deviceBindingError,
        sessionTerminatedReason,
        effectiveRole,
        effectiveStatus,
        profileLoading,
        authLoadError,
        clearSecurityNotice,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        sendPasswordReset,
        logout,
        refreshProfile,
        reloadVerificationStatus,
        getIdToken,
        verifyOrReauthenticateSensitive,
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
