import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileText,
  LogOut,
  Megaphone,
  Menu,
  Microscope,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { clampString, hasPortalAccess, sanitizeId } from '../lib/eduhubLogic';
import {
  Announcement,
  Assignment,
  Quiz,
  QuizResult,
  StudentRecord,
  StudyMaterial,
} from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';

interface TeacherPortalProps {
  onNavigate: (path: string) => void;
}

type TeacherTab = 'profile' | 'students' | 'materials' | 'announcements' | 'performance';

export function TeacherPortal({ onNavigate }: TeacherPortalProps) {
  const { authReady, firebaseUser, teacherRecord, effectiveRole, effectiveStatus, logout } =
    useAuth();

  const [tab, setTab] = useState<TeacherTab>('students');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [quizResults, setQuizResults] = useState<QuizResult[]>([]);

  // Material form
  const [matTitle, setMatTitle] = useState('');
  const [matDesc, setMatDesc] = useState('');
  const [matSubjectId, setMatSubjectId] = useState('');
  const [matClassId, setMatClassId] = useState('');
  const [matFileName, setMatFileName] = useState('');
  const [matFileUrl, setMatFileUrl] = useState('');

  // Announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annClassId, setAnnClassId] = useState('');
  const [annPriority, setAnnPriority] = useState<'normal' | 'important'>('normal');

  // Assignment form
  const [asgTitle, setAsgTitle] = useState('');
  const [asgInstructions, setAsgInstructions] = useState('');
  const [asgSubjectId, setAsgSubjectId] = useState('');
  const [asgClassId, setAsgClassId] = useState('');
  const [asgDueDate, setAsgDueDate] = useState('');

  // Quiz form
  const [quizTitle, setQuizTitle] = useState('');
  const [quizClassId, setQuizClassId] = useState('');
  const [quizQuestion, setQuizQuestion] = useState('');
  const [quizOptA, setQuizOptA] = useState('');
  const [quizOptB, setQuizOptB] = useState('');
  const [quizOptC, setQuizOptC] = useState('');
  const [quizCorrect, setQuizCorrect] = useState(0);

  const isTeacher = hasPortalAccess(effectiveRole, effectiveStatus, 'teacher');

  const loadTeacherData = useCallback(async () => {
    if (!firebaseUser || !isTeacher) return;
    try {
      const uid = firebaseUser.uid;
      const [sSnap, mSnap, aSnap, asgSnap, qSnap, qrSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), where('assignedTeacherUid', '==', uid), limit(100))),
        getDocs(query(collection(db, 'studyMaterials'), where('authorUid', '==', uid), limit(100))),
        getDocs(query(collection(db, 'announcements'), where('authorUid', '==', uid), limit(100))),
        getDocs(query(collection(db, 'assignments'), where('authorUid', '==', uid), limit(100))),
        getDocs(query(collection(db, 'quizzes'), where('authorUid', '==', uid), limit(100))),
        getDocs(query(collection(db, 'quizResults'), where('teacherUid', '==', uid), limit(100))),
      ]);
      setStudents(sSnap.docs.map((d) => d.data() as StudentRecord));
      setMaterials(mSnap.docs.map((d) => d.data() as StudyMaterial));
      setAnnouncements(aSnap.docs.map((d) => d.data() as Announcement));
      setAssignments(asgSnap.docs.map((d) => d.data() as Assignment));
      setQuizzes(qSnap.docs.map((d) => d.data() as Quiz));
      setQuizResults(qrSnap.docs.map((d) => d.data() as QuizResult));

      if (teacherRecord?.assignedClassIds[0]) {
        const firstClass = teacherRecord.assignedClassIds[0];
        setMatClassId((prev) => prev || firstClass);
        setAnnClassId((prev) => prev || firstClass);
        setAsgClassId((prev) => prev || firstClass);
        setQuizClassId((prev) => prev || firstClass);
      }
      if (teacherRecord?.assignedSubjects[0]) {
        const firstSub = teacherRecord.assignedSubjects[0];
        setMatSubjectId((prev) => prev || firstSub);
        setAsgSubjectId((prev) => prev || firstSub);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'teacher-portal');
    }
  }, [firebaseUser, isTeacher, teacherRecord]);

  useEffect(() => {
    if (authReady && firebaseUser && isTeacher) {
      loadTeacherData();
    }
  }, [authReady, firebaseUser, isTeacher, loadTeacherData]);

  const handleUploadMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg('');
    setSuccessMsg('');
    if (matTitle.trim().length < 2 || !matClassId.trim() || !matFileName.trim()) {
      setErrorMsg('Material title, assigned class ID, and file name are required.');
      return;
    }
    const id = sanitizeId(`mat_${Date.now()}`);
    try {
      await setDoc(doc(db, 'studyMaterials', id), {
        id,
        title: clampString(matTitle, 160),
        description: clampString(matDesc, 1200),
        subjectId: sanitizeId(matSubjectId || 'general'),
        subjectName: clampString(matSubjectId || 'General', 120),
        classId: sanitizeId(matClassId),
        fileName: clampString(matFileName, 160),
        fileUrl: clampString(matFileUrl, 500),
        authorUid: firebaseUser.uid,
        authorName: teacherRecord?.fullName || firebaseUser.displayName || 'Faculty',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setMatTitle('');
      setMatDesc('');
      setMatFileName('');
      setMatFileUrl('');
      setSuccessMsg('Study material published to your assigned class.');
      await loadTeacherData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to publish study material.');
    }
  };

  const handleDeleteMaterial = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'studyMaterials', id));
      await loadTeacherData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove material.');
    }
  };

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg('');
    setSuccessMsg('');
    if (annTitle.trim().length < 2 || annBody.trim().length < 2 || !annClassId.trim()) {
      setErrorMsg('Announcement title, message body, and class ID are required.');
      return;
    }
    const id = sanitizeId(`ann_${Date.now()}`);
    try {
      await setDoc(doc(db, 'announcements', id), {
        id,
        title: clampString(annTitle, 160),
        body: clampString(annBody, 2000),
        classId: sanitizeId(annClassId),
        priority: annPriority,
        authorUid: firebaseUser.uid,
        authorName: teacherRecord?.fullName || firebaseUser.displayName || 'Faculty',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnBody('');
      setSuccessMsg('Class announcement published.');
      await loadTeacherData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to publish announcement.');
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'announcements', id));
      await loadTeacherData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete announcement.');
    }
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg('');
    setSuccessMsg('');
    if (asgTitle.trim().length < 2 || asgInstructions.trim().length < 2 || !asgDueDate) {
      setErrorMsg('Title, instructions, and due date are required.');
      return;
    }
    const id = sanitizeId(`asg_${Date.now()}`);
    try {
      await setDoc(doc(db, 'assignments', id), {
        id,
        title: clampString(asgTitle, 160),
        instructions: clampString(asgInstructions, 2500),
        subjectId: sanitizeId(asgSubjectId || 'general'),
        subjectName: clampString(asgSubjectId || 'General', 120),
        classId: sanitizeId(asgClassId),
        dueDate: clampString(asgDueDate, 40),
        submissionEnabled: true,
        authorUid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setAsgTitle('');
      setAsgInstructions('');
      setSuccessMsg('Assignment posted to class.');
      await loadTeacherData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create assignment.');
    }
  };

  const handleCreateQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg('');
    setSuccessMsg('');
    if (quizTitle.trim().length < 2 || quizQuestion.trim().length < 3 || !quizOptA || !quizOptB) {
      setErrorMsg('Provide quiz title, question prompt, and at least 2 options.');
      return;
    }
    const id = sanitizeId(`quiz_${Date.now()}`);
    const options = [quizOptA, quizOptB, quizOptC].map((o) => o.trim()).filter(Boolean);
    try {
      await setDoc(doc(db, 'quizzes', id), {
        id,
        title: clampString(quizTitle, 160),
        subjectId: sanitizeId(matSubjectId || 'general'),
        subjectName: clampString(matSubjectId || 'General', 120),
        classId: sanitizeId(quizClassId),
        questions: [
          {
            prompt: clampString(quizQuestion, 400),
            options,
            correctIndex: Math.min(quizCorrect, options.length - 1),
          },
        ],
        authorUid: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
      setQuizTitle('');
      setQuizQuestion('');
      setQuizOptA('');
      setQuizOptB('');
      setQuizOptC('');
      setSuccessMsg('Class quiz published.');
      await loadTeacherData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to publish quiz.');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Loading Teacher Portal...</p>
      </div>
    );
  }

  if (!firebaseUser || !isTeacher) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="sm" />
          <h1 className="mt-5 text-xl font-bold text-slate-900">
            Teacher Portal Access Required
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {firebaseUser
              ? `Signed in as ${firebaseUser.email}. Only active teachers verified through an official Admin invitation can access the Teacher Portal.`
              : 'Please sign in with your invited faculty account or claim your invitation.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate(firebaseUser ? '/register' : '/login')}
              className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
            >
              {firebaseUser ? 'Claim Teacher Invitation' : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  const filteredStudents = students.filter((s) => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.fullName.toLowerCase().includes(q) ||
      s.registerNumber.toLowerCase().includes(q)
    );
  });

  const avgPercentage =
    quizResults.length > 0
      ? Math.round(
          (quizResults.reduce((acc, r) => acc + r.score / Math.max(1, r.totalQuestions), 0) /
            quizResults.length) *
            100
        )
      : 0;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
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
          <p className="text-xs font-medium text-sky-900">Faculty Portal</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
            {teacherRecord?.fullName || firebaseUser.displayName || firebaseUser.email}
          </p>
          <p className="text-xs font-mono text-slate-500">
            {teacherRecord?.employeeId || 'EMP'} · {teacherRecord?.departmentId || 'Department'}
          </p>
        </div>

        <nav className="p-3 space-y-1">
          {[
            { id: 'students' as const, label: 'Assigned Students', icon: <Users className="w-4 h-4" /> },
            { id: 'materials' as const, label: 'Learning Materials', icon: <BookOpen className="w-4 h-4" /> },
            { id: 'announcements' as const, label: 'Announcements', icon: <Megaphone className="w-4 h-4" /> },
            { id: 'performance' as const, label: 'Quizzes & Progress', icon: <BarChart3 className="w-4 h-4" /> },
            { id: 'profile' as const, label: 'Faculty Profile', icon: <FileText className="w-4 h-4" /> },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                tab === item.id ? 'bg-sky-900 text-white' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => onNavigate('/research')}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <Microscope className="w-4 h-4" />
            <span>Deep Research</span>
          </button>
        </nav>

        <div className="p-4 border-t border-slate-200">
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
            <h1 className="text-lg font-bold text-slate-900">Teacher Workspace</h1>
          </div>
          <span className="text-xs text-slate-500 font-mono">
            {teacherRecord?.assignedClassIds.join(', ') || 'No classes assigned'}
          </span>
        </header>

        <main className="p-6 max-w-6xl w-full mx-auto space-y-6">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2 text-sm text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {tab === 'profile' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-lg font-semibold text-slate-900">Faculty Profile</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Full Name</p>
                  <p className="font-medium text-slate-900">{teacherRecord?.fullName || firebaseUser.displayName}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Official Email</p>
                  <p className="font-medium text-slate-900">{firebaseUser.email}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Employee ID</p>
                  <p className="font-mono text-slate-900">{teacherRecord?.employeeId || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Department</p>
                  <p className="font-mono text-slate-900">{teacherRecord?.departmentId || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Assigned Subjects</p>
                  <p className="text-slate-900">{teacherRecord?.assignedSubjects.join(', ') || 'None assigned'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Assigned Classes &amp; Sections</p>
                  <p className="font-mono text-slate-900">{teacherRecord?.assignedClassIds.join(', ') || 'None assigned'}</p>
                </div>
              </div>
            </div>
          )}

          {tab === 'students' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Assigned Students</h2>
                  <p className="text-xs text-slate-500">Showing only students assigned to you.</p>
                </div>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search name or register no."
                    className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              {filteredStudents.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">
                  No assigned students match your search yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="py-3 px-4 font-medium">Register No.</th>
                        <th className="py-3 px-4 font-medium">Student Name</th>
                        <th className="py-3 px-4 font-medium">Class</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredStudents.map((s) => (
                        <tr key={s.uid} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono text-xs tabular-nums">{s.registerNumber}</td>
                          <td className="py-3 px-4 font-medium text-slate-900">{s.fullName}</td>
                          <td className="py-3 px-4 font-mono text-xs">{s.classId}</td>
                          <td className="py-3 px-4 text-xs text-emerald-700 font-medium">{s.verificationStatus}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'materials' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleUploadMaterial}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
                >
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-sky-900" />
                    Publish Study Material / PDF Notes
                  </h2>
                  <input
                    type="text"
                    placeholder="Material Title"
                    value={matTitle}
                    onChange={(e) => setMatTitle(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Subject Code / ID"
                      value={matSubjectId}
                      onChange={(e) => setMatSubjectId(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Assigned Class ID"
                      value={matClassId}
                      onChange={(e) => setMatClassId(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="PDF File Name (e.g. Week3_Trees.pdf)"
                    value={matFileName}
                    onChange={(e) => setMatFileName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="url"
                    placeholder="Document / PDF Link (https://...)"
                    value={matFileUrl}
                    onChange={(e) => setMatFileUrl(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <textarea
                    rows={2}
                    placeholder="Notes summary for students"
                    value={matDesc}
                    onChange={(e) => setMatDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Publish Material
                  </button>
                </form>

                <form
                  onSubmit={handleCreateAssignment}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
                >
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-sky-900" />
                    Create Class Assignment
                  </h2>
                  <input
                    type="text"
                    placeholder="Assignment Title"
                    value={asgTitle}
                    onChange={(e) => setAsgTitle(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Class ID"
                      value={asgClassId}
                      onChange={(e) => setAsgClassId(e.target.value)}
                      required
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="date"
                      value={asgDueDate}
                      onChange={(e) => setAsgDueDate(e.target.value)}
                      required
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <textarea
                    rows={3}
                    placeholder="Assignment instructions and rubric"
                    value={asgInstructions}
                    onChange={(e) => setAsgInstructions(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                  >
                    Post Assignment
                  </button>
                </form>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  Uploaded Materials ({materials.length}) &amp; Assignments ({assignments.length})
                </h3>
                {materials.length === 0 ? (
                  <p className="text-sm text-slate-500">No study materials uploaded yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {materials.map((m) => (
                      <li key={m.id} className="py-3 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{m.title}</p>
                          <p className="text-xs text-slate-500">
                            {m.subjectName} · {m.classId} · {m.fileName}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteMaterial(m.id)}
                          aria-label={`Delete ${m.title}`}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'announcements' && (
            <div className="space-y-6">
              <form
                onSubmit={handlePublishAnnouncement}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
              >
                <h2 className="text-base font-semibold text-slate-900">Publish Class Announcement</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    placeholder="Announcement Title"
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    required
                    className="sm:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <select
                    value={annPriority}
                    onChange={(e) => setAnnPriority(e.target.value as 'normal' | 'important')}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="normal">Normal Update</option>
                    <option value="important">Important Notice</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="Assigned Class ID"
                  value={annClassId}
                  onChange={(e) => setAnnClassId(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
                <textarea
                  rows={3}
                  placeholder="Write academic update for students..."
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                >
                  Publish Announcement
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-slate-900 mb-3">Published Announcements</h3>
                {announcements.length === 0 ? (
                  <p className="text-sm text-slate-500">No announcements published yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {announcements.map((a) => (
                      <li key={a.id} className="py-3 flex items-start justify-between gap-4">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{a.title}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {a.classId} · {a.priority === 'important' ? 'Important' : 'General'}
                          </p>
                          <p className="text-sm text-slate-700 mt-1">{a.body}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteAnnouncement(a.id)}
                          aria-label={`Delete ${a.title}`}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'performance' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Published Quizzes</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{quizzes.length}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Student Submissions</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{quizResults.length}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Class Average Score</p>
                  <p className="mt-2 text-2xl font-bold text-sky-900 tabular-nums">{avgPercentage}%</p>
                </div>
              </div>

              <form
                onSubmit={handleCreateQuiz}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
              >
                <h2 className="text-base font-semibold text-slate-900">Create Quick Concept Quiz</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    placeholder="Quiz Title"
                    value={quizTitle}
                    onChange={(e) => setQuizTitle(e.target.value)}
                    required
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Assigned Class ID"
                    value={quizClassId}
                    onChange={(e) => setQuizClassId(e.target.value)}
                    required
                    className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Question prompt"
                  value={quizQuestion}
                  onChange={(e) => setQuizQuestion(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Option 1"
                    value={quizOptA}
                    onChange={(e) => setQuizOptA(e.target.value)}
                    required
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Option 2"
                    value={quizOptB}
                    onChange={(e) => setQuizOptB(e.target.value)}
                    required
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Option 3 (optional)"
                    value={quizOptC}
                    onChange={(e) => setQuizOptC(e.target.value)}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <label htmlFor="quiz-correct" className="text-xs font-medium text-slate-700">
                    Correct Option:
                  </label>
                  <select
                    id="quiz-correct"
                    value={quizCorrect}
                    onChange={(e) => setQuizCorrect(Number(e.target.value))}
                    className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={0}>Option 1</option>
                    <option value={1}>Option 2</option>
                    <option value={2}>Option 3</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                >
                  Publish Quiz
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">Student Quiz Results</h3>
                </div>
                {quizResults.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">No student quiz attempts recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                        <tr>
                          <th className="py-3 px-4 font-medium">Student</th>
                          <th className="py-3 px-4 font-medium">Quiz</th>
                          <th className="py-3 px-4 font-medium text-right">Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {quizResults.map((r) => (
                          <tr key={r.id}>
                            <td className="py-3 px-4 font-medium text-slate-900">{r.studentName}</td>
                            <td className="py-3 px-4 text-slate-600">{r.quizTitle}</td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {r.score} / {r.totalQuestions}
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
        </main>
      </div>
    </div>
  );
}
