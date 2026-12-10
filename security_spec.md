# EduHub Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **No Self-Assigned Privileged Roles**: No user may create or update `users/{uid}` or `admins/{uid}` with `role` in `['super_admin', 'college_admin']`, nor `role == 'teacher'` without an Admin-issued invitation or approval, nor `role == 'student'` and `status == 'active'` without a matching authorized `studentRoster/{registerNumber}` entry or Admin approval.
2. **Primary Super Admin Immutability**: Only the verified primary Super Admin (`mageshbabu079@gmail.com`) or an active `super_admin` record appointed by the Super Admin holds `super_admin` authority. No Secondary Admin, Teacher, or Student can modify, downgrade, deactivate, or delete the primary Super Admin account or `admins` record.
3. **Super Admin-Only Deactivation & Reactivation**: ONLY `isSuperAdmin()` may deactivate (`suspended` / `revoked`) or reactivate (`active`) user accounts (`users`, `admins`, `teachers`, `students`, `studentRoster`). Secondary Admins CANNOT deactivate/reactivate/suspend/revoke users or modify account status, even via direct Firestore API calls.
4. **Admin Invitation & Hierarchy**: Only `isSuperAdmin()` may create or revoke `adminInvitations/{inviteId}` or update `admins/{uid}`. Invited Secondary Admins must authenticate with a verified email matching their pending invitation and atomically accept `adminInvitations/{inviteId}` alongside creating `admins/{uid}` with `level == 'college_admin'`.
5. **Single-Device Binding for Regular Users & Multi-Device Super Admin**: Regular users (Secondary Admin, Teacher, Student) bind one immutable `deviceId` in `userDevices/{uid}` and one `boundUid` in `deviceLocks/{deviceId}`. Only `isSuperAdmin()` may delete/reset `userDevices` or `deviceLocks`. Super Admin sessions are unrestricted across multiple devices and can be revoked individually in `userSessions/{sessionId}`.
6. **Teacher Verification Isolation**: Teachers and Students cannot approve/reject `teacherApplications/{uid}` or modify `verificationStatus` on `teachers`. Only `isAdmin()` (Super Admin or Secondary Admin) may approve/reject pending applications.
7. **Immutable Audit Trail**: `auditLogs` can only be appended by verified active admins with `actorUid == request.auth.uid` and `createdAt == request.time`, and may never be updated or deleted.
8. **System Settings Isolation**: `/systemSettings/{settingId}` can only be modified by `isSuperAdmin()`. Secondary Admins, Teachers, and Students receive `PERMISSION_DENIED`.

## 2. Attack Payloads Blocked by Security Rules
1. **Role Escalation via User Profile Create**: `{ uid: attackerUid, role: "super_admin", status: "active" }` -> `PERMISSION_DENIED`.
2. **Secondary Admin Self-Promotion**: Secondary Admin updating `admins/{uid}` to `level: "super_admin"` -> `PERMISSION_DENIED`.
3. **Secondary Admin Deactivating a User**: Secondary Admin updating `users/{targetUid}` to `status: "suspended"` or `teachers/{id}` to `status: "suspended"` -> `PERMISSION_DENIED`.
4. **Secondary Admin Inviting Another Admin**: Secondary Admin creating `adminInvitations/{id}` or `admins/{uid}` -> `PERMISSION_DENIED`.
5. **Modifying Primary Super Admin**: Any attempt to revoke, delete, or change email/level of `mageshbabu079@gmail.com` -> `PERMISSION_DENIED`.
6. **Teacher Self-Approving Verification**: Teacher updating `teacherApplications/{uid}` or `teachers/{id}` to `status: "active"` -> `PERMISSION_DENIED`.
7. **Unauthorized Device Switch / Second Device Hijack**: Regular user attempting to overwrite `userDevices/{uid}.deviceId` or `deviceLocks/{deviceId}.boundUid` or create a session with mismatched `deviceId` -> `PERMISSION_DENIED`.
8. **Session Resurrection After Revocation**: Revoked session user updating `userSessions/{sessionId}` back to `status: "active"` -> `PERMISSION_DENIED`.
9. **Secondary Admin Tampering With System Settings**: Secondary Admin writing `/systemSettings/security` -> `PERMISSION_DENIED`.
10. **Audit Log Tampering**: Updating or deleting `/auditLogs/{id}` even as Super Admin -> `PERMISSION_DENIED`.
11. **Unverified Email Spoofing**: Sending `email == "mageshbabu079@gmail.com"` with `email_verified: false` -> `PERMISSION_DENIED`.
12. **Public Roster or Session Scrape**: `list` query on `/studentRoster`, `/userSessions`, `/userDevices`, `/deviceLocks`, or `/adminInvitations` by unauthenticated or non-admin users -> `PERMISSION_DENIED`.
