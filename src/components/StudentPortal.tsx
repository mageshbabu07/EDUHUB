import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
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
  BookOpen,
  Bot,
  CheckCircle2,
  ClipboardList,
  Download,
  GraduationCap,
  LogOut,
  Megaphone,
  Menu,
  Microscope,
  Trophy,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { clampString, hasPortalAccess, sanitizeId, scoreQuizAttempt } from '../lib/eduhubLogic';
import {
  Announcement,
  Assignment,
  Quiz,
  QuizResult,
  StudyMaterial,
  Subject,
} from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';

interface StudentPortalProps {
  onNavigate: (path: string) => void;
}

type StudentTab = 'subjects' | 'assignments' | 'announcements' | 'quizzes' | 'profile';

export function StudentPortal({ onNavigate }: StudentPortalProps) {
  const {
    authReady,
    profileLoading,
    firebaseUser,
    studentRecord,
    userDevice,
    activeSession,
    deviceBindingError,
    sessionTerminatedReason,
    effectiveRole,
    effectiveStatus,
    logout,
  } = useAuth();

  const [tab, setTab] = useState<StudentTab>('subjects');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [quizResults, setQuizResults] = useState<QuizResult[]>([]);

  // Assignment submission state
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
  const [submissionText, setSubmissionText] = useState('');

  // Active quiz state
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<number[]>([]);

  const isStudent = hasPortalAccess(effectiveRole, effectiveStatus, 'student');

  const loadStudentData = useCallback(async () => {
    if (!firebaseUser || !isStudent || !studentRecord?.classId) return;
    const classId = studentRecord.classId;
    try {
      const [subSnap, matSnap, annSnap, asgSnap, qSnap, qrSnap] = await Promise.all([
        getDocs(query(collection(db, 'subjects'), where('classId', '==', classId), limit(50))),
        getDocs(query(collection(db, 'studyMaterials'), where('classId', '==', classId), limit(100))),
        getDocs(query(collection(db, 'announcements'), where('classId', '==', classId), limit(50))),
        getDocs(query(collection(db, 'assignments'), where('classId', '==', classId), limit(50))),
        getDocs(query(collection(db, 'quizzes'), where('classId', '==', classId), limit(50))),
        getDocs(query(collection(db, 'quizResults'), where('studentUid', '==', firebaseUser.uid), limit(50))),
      ]);

      setSubjects(subSnap.docs.map((d) => d.data() as Subject));
      setMaterials(matSnap.docs.map((d) => d.data() as StudyMaterial));
      setAnnouncements(annSnap.docs.map((d) => d.data() as Announcement));
      setAssignments(asgSnap.docs.map((d) => d.data() as Assignment));
      setQuizzes(qSnap.docs.map((d) => d.data() as Quiz));
      setQuizResults(qrSnap.docs.map((d) => d.data() as QuizResult));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'student-portal');
    }
  }, [firebaseUser, isStudent, studentRecord]);

  useEffect(() => {
    if (authReady && firebaseUser && isStudent && studentRecord) {
      loadStudentData();
    }
  }, [authReady, firebaseUser, isStudent, studentRecord, loadStudentData]);

  const handleAssignmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !studentRecord || !activeAssignmentId) return;
    setErrorMsg('');
    setSuccessMsg('');
    if (!submissionText.trim()) {
      setErrorMsg('Please enter your assignment response before submitting.');
      return;
    }

    try {
      await setDoc(
        doc(db, 'assignments', activeAssignmentId, 'submissions', firebaseUser.uid),
        {
          studentUid: firebaseUser.uid,
          studentName: studentRecord.fullName,
          registerNumber: studentRecord.registerNumber,
          submissionText: clampString(submissionText, 4000),
          status: 'submitted',
          submittedAt: serverTimestamp(),
        }
      );
      setSubmissionText('');
      setActiveAssignmentId(null);
      setSuccessMsg('Assignment submitted successfully.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit assignment.');
    }
  };

  const handleSubmitQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !studentRecord || !activeQuiz) return;
    setErrorMsg('');
    setSuccessMsg('');

    const scored = scoreQuizAttempt(activeQuiz.questions, quizAnswers);
    const resultId = sanitizeId(`qr_${activeQuiz.id}_${firebaseUser.uid}_${Date.now().toString(36)}`);
    try {
      await setDoc(doc(db, 'quizResults', resultId), {
        id: resultId,
        quizId: activeQuiz.id,
        quizTitle: activeQuiz.title,
        classId: studentRecord.classId,
        studentUid: firebaseUser.uid,
        studentName: studentRecord.fullName,
        teacherUid: activeQuiz.authorUid,
        score: scored.score,
        totalQuestions: scored.totalQuestions,
        feedback: scored.feedback,
        completedAt: serverTimestamp(),
      });
      setActiveQuiz(null);
      setQuizAnswers([]);
      setSuccessMsg(`Quiz completed: ${scored.score}/${scored.totalQuestions} (${scored.percentage}%). ${scored.feedback}`);
      await loadStudentData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record quiz attempt.');
    }
  };

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Loading Student Portal...</p>
      </div>
    );
  }

  if (!firebaseUser || !isStudent) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="sm" />
          <h1 className="mt-5 text-xl font-bold text-slate-900">
            Student Verification Required
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {deviceBindingError ||
              sessionTerminatedReason ||
              (firebaseUser
                ? effectiveStatus === 'pending'
                  ? 'Your student registration is currently awaiting verification by your allocated Teacher or College Admin.'
                  : `Signed in as ${firebaseUser.email}. Complete student verification to unlock your courses and materials.`
                : 'Please sign in or register with your college register number.')}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate(firebaseUser ? '/register' : '/')}
              className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
            >
              {firebaseUser ? 'Verify Student Account' : 'Student Sign In'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              Back to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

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
          <p className="text-xs font-medium text-sky-900">Student Portal</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
            {studentRecord?.fullName || firebaseUser.displayName}
          </p>
          <p className="text-xs font-mono text-slate-500">
            {studentRecord?.registerNumber} · {studentRecord?.classId}
          </p>
        </div>

        <nav className="p-3 space-y-1">
          {[
            { id: 'subjects' as const, label: 'My Subjects & Notes', icon: <BookOpen className="w-4 h-4" /> },
            { id: 'assignments' as const, label: 'Assignments', icon: <ClipboardList className="w-4 h-4" /> },
            { id: 'announcements' as const, label: 'Announcements', icon: <Megaphone className="w-4 h-4" /> },
            { id: 'quizzes' as const, label: 'Quizzes & Progress', icon: <Trophy className="w-4 h-4" /> },
            { id: 'profile' as const, label: 'Student Profile', icon: <GraduationCap className="w-4 h-4" /> },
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

          <div className="pt-3 mt-3 border-t border-slate-200 space-y-1">
            <button
              type="button"
              onClick={() => onNavigate('/ai-tutor')}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg text-sky-900 bg-sky-50 hover:bg-sky-100"
            >
              <Bot className="w-4 h-4" />
              <span>AI Learning Assistant</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/research')}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <Microscope className="w-4 h-4" />
              <span>Deep Research</span>
            </button>
          </div>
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
            <h1 className="text-lg font-bold text-slate-900">Student Workspace</h1>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/ai-tutor')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 whitespace-nowrap"
          >
            <Bot className="w-4 h-4" />
            Ask AI Tutor
          </button>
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
              <h2 className="text-lg font-semibold text-slate-900">Student Academic Profile</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Full Name</p>
                  <p className="font-medium text-slate-900">{studentRecord?.fullName}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Register Number</p>
                  <p className="font-mono text-slate-900 tabular-nums">{studentRecord?.registerNumber}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Department</p>
                  <p className="font-mono text-slate-900">{studentRecord?.departmentId}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Class &amp; Section</p>
                  <p className="font-mono text-slate-900">{studentRecord?.classId}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Assigned Mentor / Teacher</p>
                  <p className="text-slate-900">{studentRecord?.assignedTeacherName || 'Assigned by Department'}</p>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Registered Device (Single-Device Lock)</p>
                  <p className="font-medium text-slate-900">
                    {userDevice?.deviceLabel || activeSession?.deviceLabel || 'Enrolled on sign-in'}
                  </p>
                  <p className="text-xs font-mono text-slate-500">
                    {userDevice?.deviceId || activeSession?.deviceId || 'N/A'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Active Session</p>
                  <p className="font-medium text-emerald-700">
                    {activeSession ? `Active (${activeSession.status})` : 'Verified'}
                  </p>
                  <p className="text-xs font-mono text-slate-500">
                    {activeSession?.id || 'session_active'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'subjects' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-base font-semibold text-slate-900 mb-3">
                  Enrolled Subjects ({subjects.length})
                </h2>
                {subjects.length === 0 ? (
                  <p className="text-sm text-slate-500">No subjects assigned to your class yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {subjects.map((sub) => (
                      <div key={sub.id} className="p-4 border border-slate-200 rounded-lg bg-slate-50">
                        <p className="text-xs font-mono text-sky-900">{sub.code}</p>
                        <p className="mt-1 font-semibold text-slate-900">{sub.name}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          {sub.teacherName || 'Faculty assigned'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-base font-semibold text-slate-900 mb-3">
                  Class Study Materials &amp; PDF Notes ({materials.length})
                </h2>
                {materials.length === 0 ? (
                  <p className="text-sm text-slate-500">No study notes have been uploaded for your class yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {materials.map((m) => (
                      <li key={m.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-slate-900">{m.title}</p>
                          <p className="text-xs text-slate-500">
                            {m.subjectName} · Uploaded by {m.authorName || 'Faculty'} · {m.fileName}
                          </p>
                          {m.description && (
                            <p className="mt-1 text-sm text-slate-600">{m.description}</p>
                          )}
                        </div>
                        {m.fileUrl && (
                          <a
                            href={m.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Open Material
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'assignments' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Class Assignments</h2>
              {assignments.length === 0 ? (
                <p className="text-sm text-slate-500">No active assignments for your class.</p>
              ) : (
                <div className="space-y-4">
                  {assignments.map((a) => (
                    <div key={a.id} className="p-4 border border-slate-200 rounded-lg">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <h3 className="font-semibold text-slate-900">{a.title}</h3>
                        <span className="text-xs font-mono text-amber-700 tabular-nums">
                          Due: {a.dueDate}
                        </span>
                      </div>
                      <p className="mt-2 text-sm text-slate-600">{a.instructions}</p>
                      {a.submissionEnabled && (
                        <div className="mt-3">
                          {activeAssignmentId === a.id ? (
                            <form onSubmit={handleAssignmentSubmit} className="space-y-3">
                              <textarea
                                rows={3}
                                value={submissionText}
                                onChange={(e) => setSubmissionText(e.target.value)}
                                placeholder="Write your submission or link to completed work..."
                                required
                                className="w-full p-3 text-sm border border-slate-300 rounded-lg"
                              />
                              <div className="flex gap-2">
                                <button
                                  type="submit"
                                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                                >
                                  Submit Assignment
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setActiveAssignmentId(null)}
                                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setActiveAssignmentId(a.id)}
                              className="px-3.5 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100"
                            >
                              Submit Work
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'announcements' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Class Announcements</h2>
              {announcements.length === 0 ? (
                <p className="text-sm text-slate-500">No announcements posted for your class yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {announcements.map((a) => (
                    <li key={a.id} className="py-3.5">
                      <p className="text-sm font-semibold text-slate-900">{a.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {a.authorName} · {a.priority === 'important' ? 'Important Update' : 'General'}
                      </p>
                      <p className="mt-1.5 text-sm text-slate-700">{a.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'quizzes' && (
            <div className="space-y-6">
              {activeQuiz && (
                <form
                  onSubmit={handleSubmitQuiz}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-900">{activeQuiz.title}</h2>
                    <button
                      type="button"
                      onClick={() => setActiveQuiz(null)}
                      className="text-xs text-slate-500 hover:text-slate-900"
                    >
                      Close
                    </button>
                  </div>
                  {activeQuiz.questions.map((q, qIdx) => (
                    <div key={qIdx} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <p className="text-sm font-medium text-slate-900">
                        {qIdx + 1}. {q.prompt}
                      </p>
                      <div className="space-y-1.5">
                        {q.options.map((opt, oIdx) => (
                          <label key={oIdx} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                            <input
                              type="radio"
                              name={`quiz-q-${qIdx}`}
                              checked={quizAnswers[qIdx] === oIdx}
                              onChange={() => {
                                const next = [...quizAnswers];
                                next[qIdx] = oIdx;
                                setQuizAnswers(next);
                              }}
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                  >
                    Submit Quiz Attempt
                  </button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-base font-semibold text-slate-900 mb-3">Available Class Quizzes</h2>
                {quizzes.length === 0 ? (
                  <p className="text-sm text-slate-500">No quizzes published yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {quizzes.map((q) => (
                      <li key={q.id} className="py-3 flex items-center justify-between">
                        <div>
                          <p className="font-medium text-slate-900">{q.title}</p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {q.questions.length} question(s)
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveQuiz(q);
                            setQuizAnswers(new Array(q.questions.length).fill(-1));
                          }}
                          className="px-3.5 py-1.5 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
                        >
                          Attempt Quiz
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-base font-semibold text-slate-900 mb-3">Completed Quiz History</h2>
                {quizResults.length === 0 ? (
                  <p className="text-sm text-slate-500">No completed quiz attempts yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {quizResults.map((r) => (
                      <li key={r.id} className="py-3 flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium text-slate-900">{r.quizTitle}</p>
                          <p className="text-xs text-slate-500">{r.feedback}</p>
                        </div>
                        <span className="font-mono text-sm font-semibold text-sky-900 tabular-nums">
                          {r.score} / {r.totalQuestions}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
