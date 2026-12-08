# EduHub Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **No Self-Assigned Privileged Roles**: No user may create or update `users/{uid}` with `role` in `['super_admin', 'college_admin']`, nor with `role == 'teacher'` without a valid, pending `teacherInvitations/{inviteId}` matching their verified email (`request.auth.token.email_verified == true`), nor with `role == 'student'` and `status == 'active'` without a matching authorized `studentRoster/{registerNumber}` entry.
2. **Admin Hierarchy & Isolation**: Only the bootstrapped Super Admin or an active `super_admin` in `admins/{uid}` may create, update, or revoke `admins/{adminUid}` records. Revoked admins immediately lose access.
3. **Class & Assignment Isolation**: Teachers can only read `students` assigned to them (`assignedTeacherUid == request.auth.uid`) and can only publish/edit `studyMaterials`, `announcements`, `assignments`, and `quizzes` for classes they are assigned to. Students can only read materials, announcements, assignments, and quizzes belonging to their own `classId`.
4. **Private AI & Submission Isolation**: A student's `aiConversations`, `aiConversations/{id}/messages`, `researchSessions`, `quizResults`, and `assignments/{id}/submissions/{uid}` are strictly scoped to `request.auth.uid` (with teacher read access permitted only on assigned class submissions and quiz results).
5. **Immutable Audit Trail**: `auditLogs` can only be appended by verified active admins with `actorUid == request.auth.uid` and `createdAt == request.time`, and may never be updated or deleted.
6. **Roster Confidentiality**: `studentRoster` is never publicly listable (`allow list: if isAdmin()`). A verified user may only `get` their own roster entry when `resource.data.email == request.auth.token.email`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Role Escalation via User Profile Create**: `{ uid: attackerUid, role: "super_admin", status: "active" }` -> MUST return `PERMISSION_DENIED`.
2. **Role Escalation via User Profile Update**: `{ role: "teacher" }` on existing student profile -> MUST return `PERMISSION_DENIED`.
3. **Self-Appointed Admin Document**: Creating `admins/{attackerUid}` as non-Super Admin -> MUST return `PERMISSION_DENIED`.
4. **Uninvited Teacher Claim**: Creating `users/{uid}` with `role: "teacher"` referencing a non-existent or mismatched-email `teacherInvitation` -> MUST return `PERMISSION_DENIED`.
5. **Unverified Email Spoofing**: Sending `email == "mageshbabu079@gmail.com"` with `email_verified: false` -> MUST return `PERMISSION_DENIED`.
6. **Public Student Roster Scrape**: `list` query on `/studentRoster` by a student or unauthenticated user -> MUST return `PERMISSION_DENIED`.
7. **Cross-Class Student Snooping**: Teacher querying `students` where `assignedTeacherUid != teacherUid` -> MUST return `PERMISSION_DENIED`.
8. **AI Tutor Conversation Hijack**: Student A reading or writing `/aiConversations/{studentBConvId}` -> MUST return `PERMISSION_DENIED`.
9. **Shadow Field Injection on Student Update**: `{ fullName: "Valid Name", verificationStatus: "verified" }` by student -> MUST return `PERMISSION_DENIED`.
10. **Audit Log Tampering**: Updating or deleting `/auditLogs/{id}` even as Super Admin -> MUST return `PERMISSION_DENIED`.
11. **ID Poisoning**: Creating `/studyMaterials/{1500_char_id}` -> MUST return `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Creating `/announcements/{id}` with `createdAt` not equal to `request.time` -> MUST return `PERMISSION_DENIED`.
