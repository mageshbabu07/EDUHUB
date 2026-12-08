/**
 * Trusted Server-Side Initial Super Admin Provisioning Script (User-Owned Firebase Projects)
 *
 * Usage (in a user-owned GCP/Firebase project with Application Default Credentials & IAM):
 *   npx tsx scripts/provision-super-admin.ts <user-email>
 *
 * Never place service account keys in this repository or frontend code.
 */
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error('Usage: npx tsx scripts/provision-super-admin.ts <developer-email>');
    process.exit(1);
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    console.error('Missing firebase-applet-config.json in project root.');
    process.exit(1);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: config.projectId });

  const auth = getAuth(app);
  const db =
    config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
      ? getFirestore(app, config.firestoreDatabaseId)
      : getFirestore(app);

  const user = await auth.getUserByEmail(email);
  if (!user.emailVerified) {
    console.error(`User ${email} must verify their email before receiving Super Admin privileges.`);
    process.exit(1);
  }

  await auth.setCustomUserClaims(user.uid, { role: 'super_admin', adminLevel: 'super_admin' });

  const batch = db.batch();
  batch.set(
    db.collection('admins').doc(user.uid),
    {
      uid: user.uid,
      email,
      fullName: user.displayName || 'Developer Super Admin',
      level: 'super_admin',
      adminType: 'developer_maintenance',
      status: 'active',
      appointedByUid: user.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    db.collection('users').doc(user.uid),
    {
      uid: user.uid,
      email,
      fullName: user.displayName || 'Developer Super Admin',
      role: 'super_admin',
      status: 'active',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const logId = `prov_${Date.now()}`;
  batch.set(db.collection('auditLogs').doc(logId), {
    id: logId,
    actorUid: user.uid,
    actorEmail: email,
    action: 'PROVISION_SUPER_ADMIN',
    targetType: 'admin',
    targetId: user.uid,
    summary: `Server-side Super Admin provisioning completed for ${email}`,
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();
  console.log(`Super Admin privileges provisioned for ${email} (uid: ${user.uid}).`);
}

main().catch((err) => {
  console.error('Provisioning failed:', err);
  process.exit(1);
});
