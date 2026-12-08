import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Microscope,
  Search,
  Send,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { clampString, ParsedResearchStep, sanitizeId } from '../lib/eduhubLogic';
import { ResearchSession } from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';

interface DeepResearchPageProps {
  onNavigate: (path: string) => void;
}

export function DeepResearchPage({ onNavigate }: DeepResearchPageProps) {
  const { authReady, firebaseUser, getIdToken } = useAuth();

  const [queryText, setQueryText] = useState('');
  const [focusArea, setFocusArea] = useState('');
  const [sessions, setSessions] = useState<ResearchSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const [interactionId, setInteractionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'in_progress' | 'completed' | 'failed'>('idle');
  const [progressSteps, setProgressSteps] = useState<ParsedResearchStep[]>([]);
  const [reportText, setReportText] = useState('');
  const [citations, setCitations] = useState<string[]>([]);
  const [error, setError] = useState('');

  // Follow-up state
  const [followupInput, setFollowupInput] = useState('');
  const [followupAnswer, setFollowupAnswer] = useState('');
  const [followupBusy, setFollowupBusy] = useState(false);

  const loadSessions = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const q = query(
        collection(db, 'researchSessions'),
        where('ownerUid', '==', firebaseUser.uid),
        limit(20)
      );
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => d.data() as ResearchSession);
      list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      setSessions(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'researchSessions');
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (authReady && firebaseUser) {
      loadSessions();
    }
  }, [authReady, firebaseUser, loadSessions]);

  // Poll Deep Research interaction status while in_progress
  useEffect(() => {
    if (status !== 'in_progress' || !interactionId || !firebaseUser) return;

    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const token = await getIdToken();
        const resp = await fetch(`/api/research/${encodeURIComponent(interactionId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await resp.json();
        if (cancelled) return;

        if (!resp.ok) {
          setStatus('failed');
          setError(data.error || 'Research polling failed.');
          return;
        }

        if (Array.isArray(data.progressSteps)) {
          setProgressSteps(data.progressSteps);
        }
        if (Array.isArray(data.citations)) {
          setCitations(data.citations);
        }
        if (data.reportText) {
          setReportText(data.reportText);
        }

        if (data.status === 'completed') {
          setStatus('completed');
          if (activeSessionId) {
            await updateDoc(doc(db, 'researchSessions', activeSessionId), {
              status: 'completed',
              reportMarkdown: clampString(data.reportText || '', 40000),
              updatedAt: serverTimestamp(),
            });
            await loadSessions();
          }
        } else if (data.status === 'failed') {
          setStatus('failed');
          const errStr = data.error || 'Deep Research interaction failed.';
          setError(errStr);
          if (activeSessionId) {
            await updateDoc(doc(db, 'researchSessions', activeSessionId), {
              status: 'failed',
              errorMessage: clampString(errStr, 1000),
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setStatus('failed');
          setError(err instanceof Error ? err.message : 'Polling error.');
        }
      }
    }, 4500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [status, interactionId, firebaseUser, getIdToken, activeSessionId, loadSessions]);

  const handleStartResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (queryText.trim().length < 3) {
      setError('Enter a research question or topic (at least 3 characters).');
      return;
    }

    setError('');
    setProgressSteps([]);
    setReportText('');
    setCitations([]);
    setFollowupAnswer('');
    setStatus('in_progress');

    const sessionId = sanitizeId(`res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    setActiveSessionId(sessionId);

    try {
      await setDoc(doc(db, 'researchSessions', sessionId), {
        id: sessionId,
        ownerUid: firebaseUser.uid,
        query: clampString(queryText, 1000),
        status: 'in_progress',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const token = await getIdToken();
      const resp = await fetch('/api/research', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ query: queryText, focus: focusArea }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not start Deep Research.');
      }

      setInteractionId(data.interactionId);
      await updateDoc(doc(db, 'researchSessions', sessionId), {
        interactionId: clampString(data.interactionId, 200),
        updatedAt: serverTimestamp(),
      });
      await loadSessions();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start research.';
      setStatus('failed');
      setError(msg);
      try {
        await updateDoc(doc(db, 'researchSessions', sessionId), {
          status: 'failed',
          errorMessage: clampString(msg, 1000),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Session doc may not exist if user lacks student/teacher role
      }
    }
  };

  const handleFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!interactionId || !followupInput.trim() || followupBusy) return;
    setFollowupBusy(true);
    setError('');
    try {
      const token = await getIdToken();
      const resp = await fetch(`/api/research/${encodeURIComponent(interactionId)}/followup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ question: followupInput }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Follow-up failed.');
      }
      setFollowupAnswer(data.answer || '');
      if (data.interactionId) {
        setInteractionId(data.interactionId);
      }
      setFollowupInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Follow-up error.');
    } finally {
      setFollowupBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Loading Deep Research Workbench...</p>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="sm" />
          <h1 className="mt-5 text-xl font-bold text-slate-900">
            Sign In for Deep Web Research
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Please sign in with your verified student or teacher account to run autonomous research tasks.
          </p>
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/student')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            Portal
          </button>
          <EduHubLogo size="sm" />
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/ai-tutor')}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
        >
          Switch to AI Tutor
        </button>
      </header>

      <div className="max-w-7xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Saved Sessions */}
        <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 h-fit">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
            Saved Research Reports
          </h2>
          {sessions.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No saved research reports yet.</p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSessionId(s.id);
                      setQueryText(s.query);
                      setInteractionId(s.interactionId || null);
                      setStatus(s.status);
                      setReportText(s.reportMarkdown || '');
                      setError(s.errorMessage || '');
                    }}
                    className={`w-full text-left p-2.5 rounded-lg text-xs border ${
                      activeSessionId === s.id
                        ? 'bg-sky-50 border-sky-200 text-sky-900'
                        : 'border-transparent hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <p className="font-medium truncate">{s.query}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{s.status}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        {/* Main Research Workbench */}
        <main className="lg:col-span-9 space-y-6">
          <form
            onSubmit={handleStartResearch}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <Microscope className="w-5 h-5 text-sky-900" />
              <h1 className="text-lg font-bold text-slate-900">
                Autonomous Academic Deep Research
              </h1>
            </div>
            <p className="text-sm text-slate-600">
              Investigate complex engineering, science, and academic topics with live multi-step search progress and cited findings.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Research topic (e.g. Solid-state battery electrolytes)"
                required
                className="sm:col-span-2 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={focusArea}
                onChange={(e) => setFocusArea(e.target.value)}
                placeholder="Focus area (optional)"
                className="px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={status === 'in_progress'}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 disabled:opacity-60"
            >
              {status === 'in_progress' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Researching...
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  Run Deep Research
                </>
              )}
            </button>
          </form>

          {error && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Live Progress Timeline */}
          {(status === 'in_progress' || progressSteps.length > 0) && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Live Research Steps
                </h2>
                <span className="text-xs font-medium text-sky-900">
                  {status === 'in_progress' ? 'Running autonomous searches' : 'Research complete'}
                </span>
              </div>
              {progressSteps.length === 0 ? (
                <p className="text-xs text-slate-500">Planning search strategy and initial queries...</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {progressSteps.map((step) => (
                    <li
                      key={`${step.index}-${step.label}`}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-sky-900 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-slate-900">{step.label}: </span>
                        <span className="text-slate-600 break-words">{step.detail}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Findings & Cited Sources */}
          {reportText && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <h2 className="text-base font-bold text-slate-900">Research Findings</h2>
              <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                {reportText}
              </div>

              {citations.length > 0 && (
                <div className="pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
                    Cited Sources
                  </h3>
                  <ul className="space-y-1.5">
                    {citations.map((url) => (
                      <li key={url}>
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs text-sky-900 hover:underline break-all"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          {url}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {interactionId && status === 'completed' && (
                <form
                  onSubmit={handleFollowup}
                  className="pt-4 border-t border-slate-200 space-y-3"
                >
                  <label htmlFor="research-followup" className="block text-xs font-semibold text-slate-700">
                    Ask a follow-up question on this report
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="research-followup"
                      type="text"
                      value={followupInput}
                      onChange={(e) => setFollowupInput(e.target.value)}
                      placeholder="Clarify a section or ask for an academic example..."
                      className="flex-1 px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={followupBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 disabled:opacity-60"
                    >
                      <Send className="w-4 h-4" />
                      Ask
                    </button>
                  </div>
                  {followupAnswer && (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 whitespace-pre-wrap">
                      {followupAnswer}
                    </div>
                  )}
                </form>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
