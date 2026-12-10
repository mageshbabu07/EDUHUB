import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Lock,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  UserCheck,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { db } from '../firebase';
import {
  canActorManageAccountStatus,
  clampString,
  isPrimarySuperAdminEmail,
  isValidEmail,
  sanitizeId,
  validateDeactivationReason,
} from '../lib/eduhubLogic';
import {
  AdminInvitation,
  AdminRecord,
  DeviceLock,
  StudentRecord,
  SystemSecuritySettings,
  TeacherRecord,
  UserDevice,
  UserProfile,
  UserSession,
} from '../types/eduhub';

export type SuperAdminTabKind =
  | 'status_mgmt'
  | 'governance'
  | 'devices'
  | 'sessions'
  | 'settings';

interface SuperAdminSecurityTabsProps {
  activeTab: SuperAdminTabKind;
  currentUid: string;
  currentEmail: string;
  users: UserProfile[];
  admins: AdminRecord[];
  adminInvitations: AdminInvitation[];
  teachers: TeacherRecord[];
  students: StudentRecord[];
  userDevices: UserDevice[];
  deviceLocks: DeviceLock[];
  userSessions: UserSession[];
  securitySettings: Omit<SystemSecuritySettings, 'updatedByUid' | 'updatedAt'>;
  verifyOrReauthenticateSensitive: () => Promise<{ ok: boolean; error?: string }>;
  recordAudit: (action: string, targetType: string, targetId: string, summary: string) => Promise<void>;
  onReload: () => Promise<void>;
  onActionSuccess: (msg: string) => void;
  onActionError: (msg: string) => void;
}

export function SuperAdminSecurityTabs({
  activeTab,
  currentUid,
  currentEmail,
  users,
  admins,
  adminInvitations,
  teachers,
  students,
  userDevices,
  deviceLocks,
  userSessions,
  securitySettings,
  verifyOrReauthenticateSensitive,
  recordAudit,
  onReload,
  onActionSuccess,
  onActionError,
}: SuperAdminSecurityTabsProps) {
  // User Status Management state
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive'>('active');
  const [statusSearch, setStatusSearch] = useState('');
  const [deactivateTarget, setDeactivateTarget] = useState<UserProfile | null>(null);
  const [deactivateReason, setDeactivateReason] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  // Admin Management state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [selectedAdminSessionsUid, setSelectedAdminSessionsUid] = useState<string>('');
  const [confirmRemoveAdmin, setConfirmRemoveAdmin] = useState<AdminRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // System Security Settings draft state
  const [draftSingleDevice, setDraftSingleDevice] = useState(
    securitySettings.enforceSingleDeviceForRegularUsers
  );
  const [draftTimeoutMins, setDraftTimeoutMins] = useState(
    String(securitySettings.sessionTimeoutMinutes)
  );
  const [draftRequireReauth, setDraftRequireReauth] = useState(
    securitySettings.requireReauthForSensitiveActions
  );
  const [draftAllowTeacherApps, setDraftAllowTeacherApps] = useState(
    securitySettings.allowTeacherApplications
  );
  const [draftAllowStudentReg, setDraftAllowStudentReg] = useState(
    securitySettings.allowOpenStudentRegistration
  );

  useEffect(() => {
    setDraftSingleDevice(securitySettings.enforceSingleDeviceForRegularUsers);
    setDraftTimeoutMins(String(securitySettings.sessionTimeoutMinutes));
    setDraftRequireReauth(securitySettings.requireReauthForSensitiveActions);
    setDraftAllowTeacherApps(securitySettings.allowTeacherApplications);
    setDraftAllowStudentReg(securitySettings.allowOpenStudentRegistration);
  }, [
    securitySettings.enforceSingleDeviceForRegularUsers,
    securitySettings.sessionTimeoutMinutes,
    securitySettings.requireReauthForSensitiveActions,
    securitySettings.allowTeacherApplications,
    securitySettings.allowOpenStudentRegistration,
  ]);

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onActionError('Clipboard copy was blocked by browser permissions.');
    }
  };

  // --- 1. SUPER ADMIN-ONLY USER DEACTIVATION & REACTIVATION ---
  const handleConfirmDeactivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deactivateTarget) return;
    onActionError('');
    onActionSuccess('');

    const perm = canActorManageAccountStatus('super_admin', deactivateTarget.email);
    if (!perm.allowed) {
      onActionError(perm.reason);
      return;
    }

    const reasonCheck = validateDeactivationReason(deactivateReason);
    if (!reasonCheck.valid) {
      onActionError(reasonCheck.error || 'Valid deactivation reason required.');
      return;
    }

    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Super Admin reauthentication is required to deactivate an account.');
        setBusyAction(false);
        return;
      }

      const batch = writeBatch(db);
      const targetUid = deactivateTarget.uid;

      batch.update(doc(db, 'users', targetUid), {
        status: 'suspended',
        deactivatedReason: reasonCheck.reasonText,
        deactivatedAt: serverTimestamp(),
        deactivatedByUid: currentUid,
        deactivatedByEmail: currentEmail.toLowerCase(),
        updatedAt: serverTimestamp(),
      });

      const matchedAdmin = admins.find((a) => a.uid === targetUid);
      if (matchedAdmin) {
        batch.update(doc(db, 'admins', targetUid), {
          status: 'revoked',
          deactivatedReason: reasonCheck.reasonText,
          deactivatedAt: serverTimestamp(),
          deactivatedByUid: currentUid,
          deactivatedByEmail: currentEmail.toLowerCase(),
          updatedAt: serverTimestamp(),
        });
      }

      const matchedTeacher = teachers.find(
        (t) => t.uid === targetUid || t.id === deactivateTarget.teacherRecordId
      );
      if (matchedTeacher) {
        batch.update(doc(db, 'teachers', matchedTeacher.id), {
          status: 'suspended',
          deactivatedReason: reasonCheck.reasonText,
          deactivatedAt: serverTimestamp(),
          deactivatedByUid: currentUid,
          updatedAt: serverTimestamp(),
        });
      }

      const matchedStudent = students.find((s) => s.uid === targetUid);
      if (matchedStudent) {
        batch.update(doc(db, 'students', targetUid), {
          verificationStatus: 'suspended',
          deactivatedReason: reasonCheck.reasonText,
          deactivatedAt: serverTimestamp(),
          deactivatedByUid: currentUid,
          updatedAt: serverTimestamp(),
        });
      }

      // Immediately terminate all active sessions for the deactivated user
      const activeUserSessSnap = await getDocs(
        query(collection(db, 'userSessions'), where('uid', '==', targetUid))
      );
      activeUserSessSnap.docs.forEach((sessDoc) => {
        const sData = sessDoc.data() as UserSession;
        if (sData.status === 'active') {
          batch.update(doc(db, 'userSessions', sessDoc.id), {
            status: 'revoked',
            revokedByUid: currentUid,
            revokeReason: `Account deactivated: ${clampString(reasonCheck.reasonText, 240)}`,
            revokedAt: serverTimestamp(),
          });
        }
      });

      await batch.commit();
      await recordAudit(
        'DEACTIVATE_USER',
        'user',
        targetUid,
        `Super Admin deactivated ${deactivateTarget.email} (${deactivateTarget.role}). Reason: ${reasonCheck.reasonText}`
      );
      setDeactivateTarget(null);
      setDeactivateReason('');
      onActionSuccess(
        `Account ${deactivateTarget.email} has been deactivated and all active sessions were revoked. User records remain preserved.`
      );
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to deactivate user account.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReactivateUser = async (target: UserProfile) => {
    onActionError('');
    onActionSuccess('');
    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to reactivate an account.');
        setBusyAction(false);
        return;
      }

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', target.uid), {
        status: 'active',
        reactivatedAt: serverTimestamp(),
        reactivatedByUid: currentUid,
        updatedAt: serverTimestamp(),
      });

      const matchedAdmin = admins.find((a) => a.uid === target.uid);
      if (matchedAdmin) {
        batch.update(doc(db, 'admins', target.uid), {
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }

      const matchedTeacher = teachers.find(
        (t) => t.uid === target.uid || t.id === target.teacherRecordId
      );
      if (matchedTeacher) {
        batch.update(doc(db, 'teachers', matchedTeacher.id), {
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }

      const matchedStudent = students.find((s) => s.uid === target.uid);
      if (matchedStudent) {
        batch.update(doc(db, 'students', target.uid), {
          verificationStatus: 'verified',
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      await recordAudit(
        'REACTIVATE_USER',
        'user',
        target.uid,
        `Super Admin reactivated account ${target.email} (${target.role})`
      );
      onActionSuccess(`Account ${target.email} has been reactivated.`);
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to reactivate account.');
    } finally {
      setBusyAction(false);
    }
  };

  // --- 2. SECONDARY ADMIN INVITATION & LIFECYCLE ---
  const handleInviteSecondaryAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    onActionError('');
    onActionSuccess('');
    const cleanEmail = inviteEmail.trim().toLowerCase();
    const cleanName = clampString(inviteName, 120);
    if (!isValidEmail(cleanEmail) || cleanName.length < 2) {
      onActionError('Provide a valid email address and full name for the Secondary Admin.');
      return;
    }
    if (isPrimarySuperAdminEmail(cleanEmail)) {
      onActionError('Primary Super Admin account is already permanently provisioned.');
      return;
    }

    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to invite a Secondary Admin.');
        setBusyAction(false);
        return;
      }

      const inviteId = sanitizeId(`adm_inv_${Date.now().toString(36)}`);
      const inviteCode = `ADM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

      await setDoc(doc(db, 'adminInvitations', inviteId), {
        id: inviteId,
        officialEmail: cleanEmail,
        fullName: cleanName,
        level: 'college_admin',
        inviteCode,
        status: 'pending',
        createdByUid: currentUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await recordAudit(
        'INVITE_SECONDARY_ADMIN',
        'adminInvitation',
        inviteId,
        `Super Admin invited ${cleanName} (${cleanEmail}) as Secondary Admin`
      );
      setInviteEmail('');
      setInviteName('');
      onActionSuccess(
        `Secondary Admin invitation created for ${cleanEmail}. Invitation ID: ${inviteId} · Code: ${inviteCode}`
      );
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to create Secondary Admin invitation.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeAdminInvite = async (inv: AdminInvitation) => {
    onActionError('');
    onActionSuccess('');
    try {
      await updateDoc(doc(db, 'adminInvitations', inv.id), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'REVOKE_ADMIN_INVITATION',
        'adminInvitation',
        inv.id,
        `Revoked pending Secondary Admin invitation for ${inv.officialEmail}`
      );
      onActionSuccess(`Revoked invitation for ${inv.officialEmail}.`);
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to revoke invitation.');
    }
  };

  const handleToggleSecondaryAdmin = async (admin: AdminRecord) => {
    onActionError('');
    onActionSuccess('');
    if (isPrimarySuperAdminEmail(admin.email) || admin.level === 'super_admin') {
      onActionError('The Primary Super Admin role cannot be deactivated or downgraded.');
      return;
    }
    const nextStatus = admin.status === 'active' ? 'revoked' : 'active';
    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to change administrator access.');
        setBusyAction(false);
        return;
      }

      const batch = writeBatch(db);
      batch.update(doc(db, 'admins', admin.uid), {
        status: nextStatus,
        deactivatedReason:
          nextStatus === 'revoked' ? 'Secondary Admin access revoked by Super Admin.' : '',
        deactivatedByUid: nextStatus === 'revoked' ? currentUid : '',
        deactivatedByEmail: nextStatus === 'revoked' ? currentEmail.toLowerCase() : '',
        updatedAt: serverTimestamp(),
      });

      const userSnap = await getDoc(doc(db, 'users', admin.uid));
      if (userSnap.exists()) {
        batch.update(doc(db, 'users', admin.uid), {
          status: nextStatus === 'active' ? 'active' : 'revoked',
          deactivatedReason:
            nextStatus === 'revoked' ? 'Secondary Admin access revoked by Super Admin.' : '',
          updatedAt: serverTimestamp(),
        });
      }

      if (nextStatus === 'revoked') {
        const sessSnap = await getDocs(
          query(collection(db, 'userSessions'), where('uid', '==', admin.uid))
        );
        sessSnap.docs.forEach((d) => {
          if ((d.data() as UserSession).status === 'active') {
            batch.update(doc(db, 'userSessions', d.id), {
              status: 'revoked',
              revokedByUid: currentUid,
              revokeReason: 'Secondary Admin access revoked by Super Admin.',
              revokedAt: serverTimestamp(),
            });
          }
        });
      }

      await batch.commit();
      await recordAudit(
        nextStatus === 'revoked' ? 'REVOKE_SECONDARY_ADMIN' : 'ACTIVATE_SECONDARY_ADMIN',
        'admin',
        admin.uid,
        `${nextStatus === 'revoked' ? 'Revoked' : 'Activated'} Secondary Admin ${admin.email}`
      );
      onActionSuccess(`Secondary Admin ${admin.email} is now ${nextStatus}.`);
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to update Secondary Admin status.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemoveSecondaryAdmin = async (admin: AdminRecord) => {
    onActionError('');
    onActionSuccess('');
    if (isPrimarySuperAdminEmail(admin.email) || admin.level === 'super_admin') {
      onActionError('The Primary Super Admin cannot be removed.');
      return;
    }
    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to remove a Secondary Admin.');
        setBusyAction(false);
        return;
      }

      const batch = writeBatch(db);
      batch.delete(doc(db, 'admins', admin.uid));

      const userSnap = await getDoc(doc(db, 'users', admin.uid));
      if (userSnap.exists()) {
        batch.update(doc(db, 'users', admin.uid), {
          role: 'pending',
          status: 'revoked',
          invitationId: '',
          deactivatedReason: 'Secondary Admin removed by Super Admin.',
          deactivatedAt: serverTimestamp(),
          deactivatedByUid: currentUid,
          deactivatedByEmail: currentEmail.toLowerCase(),
          updatedAt: serverTimestamp(),
        });
      }

      if (admin.invitationId) {
        const invSnap = await getDoc(doc(db, 'adminInvitations', admin.invitationId));
        if (invSnap.exists()) {
          batch.update(doc(db, 'adminInvitations', admin.invitationId), {
            status: 'revoked',
            updatedAt: serverTimestamp(),
          });
        }
      }

      const devSnap = await getDoc(doc(db, 'userDevices', admin.uid));
      if (devSnap.exists()) {
        const devData = devSnap.data() as UserDevice;
        batch.delete(doc(db, 'userDevices', admin.uid));
        if (devData.deviceId) {
          const lockSnap = await getDoc(doc(db, 'deviceLocks', devData.deviceId));
          if (lockSnap.exists() && (lockSnap.data() as DeviceLock).boundUid === admin.uid) {
            batch.delete(doc(db, 'deviceLocks', devData.deviceId));
          }
        }
      }

      const sessSnap = await getDocs(
        query(collection(db, 'userSessions'), where('uid', '==', admin.uid))
      );
      sessSnap.docs.forEach((d) => {
        if ((d.data() as UserSession).status === 'active') {
          batch.update(doc(db, 'userSessions', d.id), {
            status: 'revoked',
            revokedByUid: currentUid,
            revokeReason: 'Secondary Admin removed by Super Admin.',
            revokedAt: serverTimestamp(),
          });
        }
      });

      await batch.commit();
      await recordAudit(
        'REMOVE_SECONDARY_ADMIN',
        'admin',
        admin.uid,
        `Super Admin removed Secondary Admin ${admin.fullName} (${admin.email}) and revoked active sessions`
      );
      setConfirmRemoveAdmin(null);
      if (selectedAdminSessionsUid === admin.uid) {
        setSelectedAdminSessionsUid('');
      }
      onActionSuccess(
        `Secondary Admin ${admin.email} has been removed from the Administrator Registry and all active sessions were revoked.`
      );
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to remove Secondary Admin.');
    } finally {
      setBusyAction(false);
    }
  };

  // --- 3. DEVICE RESET ---
  const handleResetUserDevice = async (dev: UserDevice) => {
    onActionError('');
    onActionSuccess('');
    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to reset user device registration.');
        setBusyAction(false);
        return;
      }

      const batch = writeBatch(db);
      batch.delete(doc(db, 'userDevices', dev.uid));
      const lockSnap = await getDoc(doc(db, 'deviceLocks', dev.deviceId));
      if (lockSnap.exists() && (lockSnap.data() as DeviceLock).boundUid === dev.uid) {
        batch.delete(doc(db, 'deviceLocks', dev.deviceId));
      }

      // Terminate active sessions on the old device
      const sessSnap = await getDocs(
        query(collection(db, 'userSessions'), where('uid', '==', dev.uid))
      );
      sessSnap.docs.forEach((d) => {
        if ((d.data() as UserSession).status === 'active') {
          batch.update(doc(db, 'userSessions', d.id), {
            status: 'revoked',
            revokedByUid: currentUid,
            revokeReason: 'Device registration reset by Super Admin.',
            revokedAt: serverTimestamp(),
          });
        }
      });

      await batch.commit();
      await recordAudit(
        'RESET_DEVICE_REGISTRATION',
        'userDevice',
        dev.uid,
        `Super Admin reset registered device ${dev.deviceId} (${dev.deviceLabel}) for ${dev.email}`
      );
      onActionSuccess(
        `Device registration reset for ${dev.email}. Their next sign-in will enroll a new single device.`
      );
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to reset device registration.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleClearOrphanLock = async (lock: DeviceLock) => {
    onActionError('');
    onActionSuccess('');
    try {
      await deleteDoc(doc(db, 'deviceLocks', lock.deviceId));
      await recordAudit(
        'CLEAR_DEVICE_LOCK',
        'deviceLock',
        lock.deviceId,
        `Cleared device lock ${lock.deviceId} previously bound to ${lock.boundUid}`
      );
      onActionSuccess(`Cleared device lock ${lock.deviceId}.`);
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to clear device lock.');
    }
  };

  // --- 4. REMOTE SESSION REVOCATION ---
  const handleRevokeSession = async (sess: UserSession) => {
    onActionError('');
    onActionSuccess('');
    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to revoke an active session.');
        setBusyAction(false);
        return;
      }
      await updateDoc(doc(db, 'userSessions', sess.id), {
        status: 'revoked',
        revokedByUid: currentUid,
        revokeReason: 'Session remotely revoked by Super Admin.',
        revokedAt: serverTimestamp(),
      });
      await recordAudit(
        'REVOKE_SESSION',
        'userSession',
        sess.id,
        `Remotely revoked session ${sess.id} for ${sess.email} (${sess.deviceLabel})`
      );
      onActionSuccess(`Session ${sess.id} (${sess.deviceLabel}) for ${sess.email} revoked.`);
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to revoke session.');
    } finally {
      setBusyAction(false);
    }
  };

  // --- 5. SYSTEM SECURITY SETTINGS ---
  const handleSaveSecuritySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    onActionError('');
    onActionSuccess('');
    const timeoutVal = Math.min(10080, Math.max(5, Number(draftTimeoutMins) || 480));
    setBusyAction(true);
    try {
      const reauth = await verifyOrReauthenticateSensitive();
      if (!reauth.ok) {
        onActionError(reauth.error || 'Reauthentication required to update system security settings.');
        setBusyAction(false);
        return;
      }

      await setDoc(doc(db, 'systemSettings', 'security'), {
        id: 'security',
        enforceSingleDeviceForRegularUsers: draftSingleDevice,
        sessionTimeoutMinutes: timeoutVal,
        requireReauthForSensitiveActions: draftRequireReauth,
        allowTeacherApplications: draftAllowTeacherApps,
        allowOpenStudentRegistration: draftAllowStudentReg,
        updatedByUid: currentUid,
        updatedByEmail: currentEmail.toLowerCase(),
        updatedAt: serverTimestamp(),
      });

      await recordAudit(
        'UPDATE_SECURITY_SETTINGS',
        'systemSettings',
        'security',
        `Updated security settings: singleDevice=${draftSingleDevice}, timeout=${timeoutVal}m, requireReauth=${draftRequireReauth}, teacherApps=${draftAllowTeacherApps}`
      );
      onActionSuccess('System-wide security settings updated.');
      await onReload();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to update system security settings.');
    } finally {
      setBusyAction(false);
    }
  };

  // --- RENDER: USER STATUS MANAGEMENT ---
  if (activeTab === 'status_mgmt') {
    const q = statusSearch.trim().toLowerCase();
    const activeUsersList = users.filter((u) => u.status === 'active' || u.status === 'pending');
    const inactiveUsersList = users.filter(
      (u) => u.status === 'suspended' || u.status === 'revoked'
    );
    const listToShow = (statusFilter === 'active' ? activeUsersList : inactiveUsersList).filter(
      (u) =>
        !q ||
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );

    return (
      <div className="space-y-6">
        <div className="bg-sky-50 border border-sky-200 rounded-xl p-5 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-sky-900 shrink-0 mt-0.5" />
          <div className="text-sm text-sky-950">
            <p className="font-semibold">Super Admin-Exclusive User Activation &amp; Deactivation</p>
            <p className="text-xs text-sky-800 mt-1">
              Only the Super Admin can deactivate or reactivate user accounts. Deactivation is non-destructive (all academic records remain preserved), requires a documented reason, and immediately revokes active login sessions. Secondary Admins, Teachers, and Students are blocked at the Firestore rules layer from altering account status.
            </p>
          </div>
        </div>

        {deactivateTarget && (
          <form
            onSubmit={handleConfirmDeactivate}
            className="bg-red-50 border border-red-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-red-900 flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5" />
                  Confirm Account Deactivation
                </h3>
                <p className="text-xs text-red-800 mt-1">
                  Deactivating <span className="font-semibold">{deactivateTarget.fullName}</span> ({deactivateTarget.email} · {deactivateTarget.role}) will block login and revoke all active sessions while preserving historical records.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDeactivateTarget(null);
                  setDeactivateReason('');
                }}
                className="text-xs font-medium text-red-900 hover:underline"
              >
                Cancel
              </button>
            </div>
            <div>
              <label htmlFor="deactivation-reason" className="block text-xs font-semibold text-red-950">
                Mandatory Deactivation Reason (logged immutably)
              </label>
              <input
                id="deactivation-reason"
                type="text"
                value={deactivateReason}
                onChange={(e) => setDeactivateReason(e.target.value)}
                placeholder="e.g. Semester withdrawal, policy violation, or credential compromise"
                required
                className="mt-1.5 w-full px-3.5 py-2 text-sm bg-white border border-red-300 rounded-lg"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-2 text-sm font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-60"
              >
                {busyAction ? 'Deactivating...' : 'Confirm Deactivate & Revoke Sessions'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeactivateTarget(null);
                  setDeactivateReason('');
                }}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStatusFilter('active')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg ${
                  statusFilter === 'active'
                    ? 'bg-sky-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Active Users ({activeUsersList.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('inactive')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg ${
                  statusFilter === 'inactive'
                    ? 'bg-red-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Inactive / Deactivated Users ({inactiveUsersList.length})
              </button>
            </div>
            <input
              type="text"
              value={statusSearch}
              onChange={(e) => setStatusSearch(e.target.value)}
              placeholder="Filter by name, email, or role"
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          {listToShow.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">
              No {statusFilter === 'active' ? 'active' : 'deactivated'} users match this view.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Audit Metadata</th>
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {listToShow.map((u) => {
                    const isPrimary = isPrimarySuperAdminEmail(u.email);
                    return (
                      <tr key={u.uid} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{u.fullName}</p>
                          <p className="text-xs text-slate-500">{u.email}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs">{u.role}</td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <span
                            className={
                              u.status === 'active'
                                ? 'text-emerald-700'
                                : u.status === 'pending'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {u.deactivatedReason ? (
                            <div>
                              <p className="text-red-800">{u.deactivatedReason}</p>
                              <p className="text-[11px] text-slate-500">
                                By {u.deactivatedByEmail || u.deactivatedByUid || 'Super Admin'} ·{' '}
                                {u.deactivatedAt?.toDate().toLocaleString() || 'Recorded'}
                              </p>
                            </div>
                          ) : (
                            <span className="text-slate-400">Active standing</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {isPrimary ? (
                            <span className="text-xs font-medium text-slate-400">
                              Primary Owner (Protected)
                            </span>
                          ) : u.status === 'suspended' || u.status === 'revoked' ? (
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleReactivateUser(u)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-60"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Reactivate Account
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => {
                                setDeactivateTarget(u);
                                setDeactivateReason('');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-60"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              Deactivate Account
                            </button>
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
      </div>
    );
  }

  // --- RENDER: ADMIN MANAGEMENT (INVITE SECONDARY ADMINS + VIEW SESSIONS) ---
  if (activeTab === 'governance') {
    const selectedAdminSessions = selectedAdminSessionsUid
      ? userSessions.filter((s) => s.uid === selectedAdminSessionsUid)
      : [];

    return (
      <div className="space-y-6">
        <form
          onSubmit={handleInviteSecondaryAdmin}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-sky-900" />
            Invite Secondary Admin by Email
          </h2>
          <p className="text-xs text-slate-600">
            Only the Super Admin can invite Secondary Admins. The invited email must verify ownership and claim this invitation inside <span className="font-mono">/admin-portal</span> using the generated Invitation ID and Code. Secondary Admins cannot invite other admins, modify security settings, or deactivate user accounts.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              placeholder="Secondary Admin Full Name"
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              required
              className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="email"
              placeholder="Official Institutional Email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              required
              className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={busyAction}
            className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 disabled:opacity-60"
          >
            {busyAction ? 'Issuing Invitation...' : 'Create Secondary Admin Invitation'}
          </button>
        </form>

        {/* Pending & Claimed Admin Invitations */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Secondary Admin Invitations ({adminInvitations.length})
            </h2>
          </div>
          {adminInvitations.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No Secondary Admin invitations issued yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-medium">Invited Admin</th>
                    <th className="py-3 px-4 font-medium">Invitation ID &amp; Code</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {adminInvitations.map((inv) => {
                    const shareText = `EduHub Secondary Admin Invite\nURL: ${window.location.origin}/admin-portal\nEmail: ${inv.officialEmail}\nInvitation ID: ${inv.id}\nCode: ${inv.inviteCode}`;
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{inv.fullName}</p>
                          <p className="text-xs text-slate-500">{inv.officialEmail}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs">
                          <p>{inv.id}</p>
                          <p className="text-sky-900">Code: {inv.inviteCode}</p>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <span
                            className={
                              inv.status === 'accepted'
                                ? 'text-emerald-700'
                                : inv.status === 'pending'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }
                          >
                            {inv.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right space-x-3 whitespace-nowrap">
                          {inv.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleCopyText(inv.id, shareText)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-sky-900 hover:underline"
                              >
                                <Copy className="w-3.5 h-3.5" />
                                {copiedId === inv.id ? 'Copied!' : 'Copy Invite'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeAdminInvite(inv)}
                                className="text-xs font-medium text-red-700 hover:underline"
                              >
                                Revoke Invite
                              </button>
                            </>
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

        {/* Active & Revoked Administrators Registry */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Administrator Registry &amp; Sessions
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-medium">Administrator</th>
                  <th className="py-3 px-4 font-medium">Role</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Sessions</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {admins.map((a) => {
                  const isPrimary = isPrimarySuperAdminEmail(a.email) || a.level === 'super_admin';
                  const adminSessCount = userSessions.filter(
                    (s) => s.uid === a.uid && s.status === 'active'
                  ).length;
                  return (
                    <tr key={a.uid} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{a.fullName}</p>
                        <p className="text-xs text-slate-500">{a.email}</p>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono">
                        {a.level === 'super_admin' ? 'Super Admin (Primary Owner)' : 'Secondary Admin'}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span className={a.status === 'active' ? 'text-emerald-700' : 'text-red-700'}>
                          {a.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedAdminSessionsUid((prev) => (prev === a.uid ? '' : a.uid))
                          }
                          className="font-medium text-sky-900 hover:underline"
                        >
                          {adminSessCount} active · Inspect
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-3">
                        {isPrimary ? (
                          <span className="text-xs text-slate-400">Protected Primary Owner</span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleToggleSecondaryAdmin(a)}
                              className={`text-xs font-medium hover:underline ${
                                a.status === 'active' ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {a.status === 'active' ? 'Deactivate / Revoke' : 'Reactivate Admin'}
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => setConfirmRemoveAdmin(a)}
                              className="text-xs font-medium text-red-700 hover:underline"
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {confirmRemoveAdmin && (
            <div className="p-5 bg-red-50 border-t border-red-200 flex flex-wrap items-center justify-between gap-4">
              <div className="text-xs text-red-900">
                <p className="font-semibold">
                  Confirm removing Secondary Admin: {confirmRemoveAdmin.fullName} ({confirmRemoveAdmin.email})
                </p>
                <p className="text-red-800 mt-0.5">
                  This removes their administrator registry record, revokes their admin role and active sessions, and clears their device lock.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => handleRemoveSecondaryAdmin(confirmRemoveAdmin)}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-60"
                >
                  {busyAction ? 'Removing...' : 'Confirm Remove Admin'}
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setConfirmRemoveAdmin(null)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {selectedAdminSessionsUid && (
            <div className="p-5 bg-slate-50 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Login Sessions for Selected Administrator
                </h3>
                <button
                  type="button"
                  onClick={() => setSelectedAdminSessionsUid('')}
                  className="text-xs text-slate-600 hover:underline"
                >
                  Close
                </button>
              </div>
              {selectedAdminSessions.length === 0 ? (
                <p className="text-xs text-slate-500">No tracked sessions recorded for this admin yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {selectedAdminSessions.map((s) => (
                    <li key={s.id} className="py-2 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-medium text-slate-900">
                          {s.deviceLabel} · <span className="font-mono">{s.id}</span>
                        </p>
                        <p className="text-slate-500">
                          Status: {s.status} · Started: {s.createdAt?.toDate().toLocaleString() || 'Recent'}
                        </p>
                      </div>
                      {s.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(s)}
                          className="text-red-700 font-medium hover:underline"
                        >
                          Revoke Session
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- RENDER: DEVICE MANAGEMENT ---
  if (activeTab === 'devices') {
    return (
      <div className="space-y-6">
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex items-start gap-3">
          <Laptop className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 space-y-1">
            <p className="text-sm font-semibold">
              Server-Managed Device Registration &amp; Browser-Based Device ID Limitations
            </p>
            <p>
              <strong>Secondary Admins</strong> are restricted to one registered device per account and one registered account per device (<span className="font-mono">userDevices</span> + <span className="font-mono">deviceLocks</span> enforced in Firestore Security Rules). <strong>Verified Students, verified Teachers, and the Super Admin</strong> are permitted to register and access EduHub across multiple devices using their Admin-verified email.
            </p>
            <p>
              <strong>Important Browser Limitation:</strong> Web browsers intentionally restrict access to hardware serials or MAC addresses. EduHub issues an <span className="font-mono">HttpOnly</span> HMAC-signed cookie via <span className="font-mono">/api/security/device-context</span> rather than trusting client-editable localStorage fingerprints; however, clearing browser cookies or switching browsers on the same computer appears as a new device and requires a Super Admin device reset. For strict hardware-level binding, enterprise MDM or native device certificates are required.
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Registered User Devices ({userDevices.length})
            </h2>
          </div>
          {userDevices.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No user devices enrolled yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium">Device Info</th>
                    <th className="py-3 px-4 font-medium">Last Seen</th>
                    <th className="py-3 px-4 font-medium text-right">Reset</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {userDevices.map((d) => (
                    <tr key={d.uid} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{d.email}</p>
                        <p className="text-xs font-mono text-slate-500">{d.uid}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs">{d.role}</td>
                      <td className="py-3 px-4">
                        <p className="text-xs font-medium text-slate-900">{d.deviceLabel}</p>
                        <p className="text-xs font-mono text-slate-500">{d.deviceId}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                        {d.lastSeenAt?.toDate().toLocaleString() || 'Recent'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleResetUserDevice(d)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 disabled:opacity-60"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Reset Device
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Active Hardware-Cookie Device Locks ({deviceLocks.length})
            </h2>
          </div>
          {deviceLocks.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No regular-user device locks currently active.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-medium">Device ID</th>
                    <th className="py-3 px-4 font-medium">Bound User UID</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {deviceLocks.map((lock) => (
                    <tr key={lock.deviceId} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs">{lock.deviceId}</td>
                      <td className="py-3 px-4 font-mono text-xs">{lock.boundUid}</td>
                      <td className="py-3 px-4 font-mono text-xs">{lock.role}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleClearOrphanLock(lock)}
                          className="text-xs font-medium text-red-700 hover:underline"
                        >
                          Release Lock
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
    );
  }

  // --- RENDER: ACTIVE SESSIONS ---
  if (activeTab === 'sessions') {
    const activeCount = userSessions.filter((s) => s.status === 'active').length;
    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-700" />
                Active &amp; Recent Login Sessions ({activeCount} active / {userSessions.length} total)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Super Admin multi-device sessions remain active until logged out or remotely revoked individually. Revoking a session immediately locks out that client browser.
              </p>
            </div>
          </div>
          {userSessions.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No tracked login sessions recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-medium">Account</th>
                    <th className="py-3 px-4 font-medium">Device &amp; Browser</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Expires</th>
                    <th className="py-3 px-4 font-medium text-right">Remote Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {userSessions.map((sess) => (
                    <tr key={sess.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{sess.email}</p>
                        <p className="text-xs font-mono text-slate-500">
                          {sess.role} · {sess.id}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-xs font-medium text-slate-900">{sess.deviceLabel}</p>
                        <p className="text-xs font-mono text-slate-500">{sess.deviceId}</p>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span
                          className={
                            sess.status === 'active'
                              ? 'text-emerald-700'
                              : sess.status === 'logged_out'
                                ? 'text-slate-500'
                                : 'text-red-700'
                          }
                        >
                          {sess.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                        {new Date(sess.expiresAtMillis).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {sess.status === 'active' ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleRevokeSession(sess)}
                            className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-60"
                          >
                            Revoke Session
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {sess.revokeReason || 'Ended'}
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
    );
  }

  // --- RENDER: SYSTEM SECURITY SETTINGS ---
  return (
    <form
      onSubmit={handleSaveSecuritySettings}
      className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
    >
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-900" />
            System-Wide Security Settings (Super Admin Only)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Changes require recent Super Admin reauthentication and apply to session policies, device locking, and self-registration endpoints.
          </p>
        </div>
        <Lock className="w-4 h-4 text-slate-400 shrink-0" />
      </div>

      <div className="space-y-4 text-sm">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={draftSingleDevice}
            onChange={(e) => setDraftSingleDevice(e.target.checked)}
            className="mt-1"
          />
          <div>
            <span className="font-medium text-slate-900">
              Enforce One Registered Device per Regular Account
            </span>
            <p className="text-xs text-slate-500">
              Prevents Secondary Admins, Teachers, and Students from switching accounts on one device or using multiple devices without a Super Admin device reset. Super Admin multi-device access remains enabled.
            </p>
          </div>
        </label>

        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={draftRequireReauth}
            onChange={(e) => setDraftRequireReauth(e.target.checked)}
            className="mt-1"
          />
          <div>
            <span className="font-medium text-slate-900">
              Require Fresh Reauthentication for Sensitive Security Actions
            </span>
            <p className="text-xs text-slate-500">
              Verifies Firebase ID token authentication age via <span className="font-mono">/api/security/verify-reauth</span> before deactivating accounts, inviting admins, resetting devices, revoking sessions, or changing policies.
            </p>
          </div>
        </label>

        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={draftAllowTeacherApps}
            onChange={(e) => setDraftAllowTeacherApps(e.target.checked)}
            className="mt-1"
          />
          <div>
            <span className="font-medium text-slate-900">
              Allow Self-Service Teacher Verification Applications
            </span>
            <p className="text-xs text-slate-500">
              Permits prospective faculty to submit pending applications on <span className="font-mono">/register</span> for Admin approval. Teachers can never self-approve.
            </p>
          </div>
        </label>

        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={draftAllowStudentReg}
            onChange={(e) => setDraftAllowStudentReg(e.target.checked)}
            className="mt-1"
          />
          <div>
            <span className="font-medium text-slate-900">
              Allow Open Pending Student Verification Requests
            </span>
            <p className="text-xs text-slate-500">
              Allows students not yet on the roster to submit pending verification requests for Teacher or Admin review.
            </p>
          </div>
        </label>

        <div className="max-w-xs">
          <label htmlFor="session-timeout-mins" className="block text-xs font-medium text-slate-700">
            Session Expiration Window (Minutes, 5–10080)
          </label>
          <input
            id="session-timeout-mins"
            type="number"
            min={5}
            max={10080}
            value={draftTimeoutMins}
            onChange={(e) => setDraftTimeoutMins(e.target.value)}
            className="mt-1 w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={busyAction}
        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 disabled:opacity-60"
      >
        <CheckCircle2 className="w-4 h-4" />
        {busyAction ? 'Saving Settings...' : 'Save Security Settings'}
      </button>
    </form>
  );
}
