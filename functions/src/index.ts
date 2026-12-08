import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const initialAdminSecret = defineSecret('INITIAL_ADMIN_PROVISION_SECRET');

const app = getApps().length ? getApp() : initializeApp();
const auth = getAuth(app);
const db = getFirestore(app);

/**
 * Callable Cloud Function to securely provision the very first Super Admin account.
 * Requires:
 *  - Authenticated Firebase user with verified email
 *  - Matching server-side INITIAL_ADMIN_PROVISION_SECRET
 *  - No active Super Admin already provisioned (locks itself after first use)
 */
export const provisionInitialSuperAdmin = onCall(
  { secrets: [initialAdminSecret] },
  async (request) => {
    if (!request.auth || !request.auth.token.email_verified) {
      throw new HttpsError(
        'unauthenticated',
        'A verified Firebase Auth session is required.'
      );
    }

    const providedSecret = String(request.data?.provisionSecret || '');
    const expectedSecret = initialAdminSecret.value();
    if (!expectedSecret || providedSecret !== expectedSecret) {
      throw new HttpsError(
        'permission-denied',
        'Invalid provisioning secret.'
      );
    }

    const existingSuperAdmins = await db
      .collection('admins')
      .where('level', '==', 'super_admin')
      .where('status', '==', 'active')
      .limit(1)
      .get();

    if (!existingSuperAdmins.empty) {
      throw new HttpsError(
        'failed-precondition',
        'An active Super Admin already exists. Additional admins must be appointed by a Super Admin.'
      );
    }

    const uid = request.auth.uid;
    const email = String(request.auth.token.email || '').toLowerCase();
    const fullName = String(request.data?.fullName || request.auth.token.name || 'Developer Super Admin').slice(0, 120);

    await auth.setCustomUserClaims(uid, {
      role: 'super_admin',
      adminLevel: 'super_admin',
    });

    const batch = db.batch();
    batch.set(db.collection('admins').doc(uid), {
      uid,
      email,
      fullName,
      level: 'super_admin',
      adminType: 'developer_maintenance',
      status: 'active',
      appointedByUid: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('users').doc(uid), {
      uid,
      email,
      fullName,
      role: 'super_admin',
      status: 'active',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const logId = `cf_prov_${Date.now()}`;
    batch.set(db.collection('auditLogs').doc(logId), {
      id: logId,
      actorUid: uid,
      actorEmail: email,
      action: 'PROVISION_INITIAL_SUPER_ADMIN',
      targetType: 'admin',
      targetId: uid,
      summary: `Cloud Function provisioned initial Super Admin custom claims for ${email}`,
      createdAt: FieldValue.serverTimestamp(),
    });

    await batch.commit();
    return { status: 'provisioned', uid, email, role: 'super_admin' };
  }
);

/**
 * Callable Cloud Function for an existing Super Admin to appoint or revoke College Admins.
 */
export const setAdminCustomClaim = onCall(async (request) => {
  if (!request.auth || !request.auth.token.email_verified) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  if (request.auth.token.role !== 'super_admin') {
    throw new HttpsError('permission-denied', 'Super Admin custom claim required.');
  }

  const targetUid = String(request.data?.targetUid || '').trim();
  const level = request.data?.level === 'super_admin' ? 'super_admin' : 'college_admin';
  const revoke = request.data?.revoke === true;
  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'targetUid is required.');
  }

  if (revoke) {
    await auth.setCustomUserClaims(targetUid, { role: 'pending', adminLevel: null });
    await db.collection('admins').doc(targetUid).set(
      {
        status: 'revoked',
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  } else {
    await auth.setCustomUserClaims(targetUid, { role: level, adminLevel: level });
    await db.collection('admins').doc(targetUid).set(
      {
        level,
        status: 'active',
        appointedByUid: request.auth.uid,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  const logId = `cf_adm_${Date.now()}`;
  await db.collection('auditLogs').doc(logId).set({
    id: logId,
    actorUid: request.auth.uid,
    actorEmail: String(request.auth.token.email || ''),
    action: revoke ? 'REVOKE_ADMIN_CLAIM' : 'ASSIGN_ADMIN_CLAIM',
    targetType: 'admin',
    targetId: targetUid,
    summary: revoke
      ? `Revoked admin custom claims for ${targetUid}`
      : `Assigned ${level} custom claims for ${targetUid}`,
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, targetUid, revoked: revoke, level };
});
