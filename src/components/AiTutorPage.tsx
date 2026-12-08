import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  MessageSquarePlus,
  Send,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { clampString, sanitizeId } from '../lib/eduhubLogic';
import { AiConversation, AiMessage } from '../types/eduhub';
import { EduHubLogo } from './EduHubLogo';

interface AiTutorPageProps {
  onNavigate: (path: string) => void;
}

const STARTER_PROMPTS = [
  'Explain how recursion works using a simple real-world example.',
  'How do Kirchhoff voltage and current laws work? Guide me step by step.',
  'Help me understand time complexity O(n log n) without giving away the quiz.',
];

export function AiTutorPage({ onNavigate }: AiTutorPageProps) {
  const { authReady, firebaseUser, getIdToken } = useAuth();

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [subjectTag, setSubjectTag] = useState('General Concepts');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const loadConversations = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const q = query(
        collection(db, 'aiConversations'),
        where('studentUid', '==', firebaseUser.uid),
        limit(30)
      );
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => d.data() as AiConversation);
      list.sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
      setConversations(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'aiConversations');
    }
  }, [firebaseUser]);

  const loadMessages = useCallback(async (convId: string) => {
    try {
      const q = query(
        collection(db, 'aiConversations', convId, 'messages'),
        orderBy('createdAt', 'asc'),
        limit(100)
      );
      const snap = await getDocs(q);
      setMessages(snap.docs.map((d) => d.data() as AiMessage));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `aiConversations/${convId}/messages`);
    }
  }, []);

  useEffect(() => {
    if (authReady && firebaseUser) {
      loadConversations();
    }
  }, [authReady, firebaseUser, loadConversations]);

  useEffect(() => {
    if (activeConvId) {
      loadMessages(activeConvId);
    } else {
      setMessages([]);
    }
  }, [activeConvId, loadMessages]);

  const handleNewConversation = () => {
    setActiveConvId(null);
    setMessages([]);
    setError('');
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await deleteDoc(doc(db, 'aiConversations', convId));
      if (activeConvId === convId) {
        setActiveConvId(null);
        setMessages([]);
      }
      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete conversation.');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || sending) return;
    const trimmed = input.trim();
    if (!trimmed) {
      setError('Enter a question or concept you want to understand.');
      return;
    }
    setError('');
    setSending(true);

    try {
      let convId = activeConvId;
      if (!convId) {
        convId = sanitizeId(`conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
        await setDoc(doc(db, 'aiConversations', convId), {
          id: convId,
          studentUid: firebaseUser.uid,
          title: clampString(trimmed, 120),
          subjectTag: clampString(subjectTag, 80),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setActiveConvId(convId);
      } else {
        await updateDoc(doc(db, 'aiConversations', convId), {
          updatedAt: serverTimestamp(),
        });
      }

      const userMsgId = sanitizeId(`msg_u_${Date.now()}`);
      const optimisticUserMsg: AiMessage = {
        id: userMsgId,
        role: 'user',
        content: trimmed,
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);
      setInput('');

      await setDoc(doc(db, 'aiConversations', convId, 'messages', userMsgId), {
        id: userMsgId,
        role: 'user',
        content: clampString(trimmed, 8000),
        createdAt: serverTimestamp(),
      });

      const token = await getIdToken();
      const resp = await fetch('/api/tutor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          message: trimmed,
          subject: subjectTag,
          history: messages.slice(-12).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI Tutor request failed.');
      }

      const assistantMsgId = sanitizeId(`msg_a_${Date.now()}`);
      await setDoc(doc(db, 'aiConversations', convId, 'messages', assistantMsgId), {
        id: assistantMsgId,
        role: 'assistant',
        content: clampString(data.reply, 8000),
        createdAt: serverTimestamp(),
      });

      setMessages((prev) => [
        ...prev,
        { id: assistantMsgId, role: 'assistant', content: data.reply },
      ]);
      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach AI Tutor.');
    } finally {
      setSending(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Loading AI Learning Assistant...</p>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
          <EduHubLogo showTagline size="sm" />
          <h1 className="mt-5 text-xl font-bold text-slate-900">
            Sign In to Use the AI Tutor
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Your private AI Learning Assistant conversations are stored securely per student account.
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
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleNewConversation}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 whitespace-nowrap"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            New Chat
          </button>
          {activeConvId && (
            <button
              type="button"
              onClick={() => handleDeleteConversation(activeConvId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Chat
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 p-6">
        {/* Conversation History Sidebar */}
        <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 h-fit">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
            Private Study History
          </h2>
          {conversations.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              No saved study chats yet. Ask a question to begin.
            </p>
          ) : (
            <ul className="mt-3 space-y-1">
              {conversations.map((c) => (
                <li key={c.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveConvId(c.id)}
                    className={`flex-1 text-left px-3 py-2 text-xs font-medium rounded-lg truncate ${
                      activeConvId === c.id
                        ? 'bg-sky-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {c.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        {/* Main Chat Interface */}
        <section className="lg:col-span-9 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[540px]">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Bot className="w-5 h-5 text-sky-900" />
              <div>
                <h1 className="text-base font-bold text-slate-900">
                  EduHub AI Learning Assistant
                </h1>
                <p className="text-xs text-slate-500">
                  Simple English · Concept-first explanations &amp; guided reasoning
                </p>
              </div>
            </div>
            <select
              aria-label="Subject focus"
              value={subjectTag}
              onChange={(e) => setSubjectTag(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="General Concepts">General Concepts</option>
              <option value="Computer Science & Algorithms">Computer Science &amp; Algorithms</option>
              <option value="Mathematics & Calculus">Mathematics &amp; Calculus</option>
              <option value="Physics & Electronics">Physics &amp; Electronics</option>
              <option value="Engineering Mechanics">Engineering Mechanics</option>
            </select>
          </div>

          <div className="flex-1 p-5 space-y-4 overflow-y-auto">
            {messages.length === 0 ? (
              <div className="py-8 max-w-xl mx-auto text-center space-y-4">
                <p className="text-sm text-slate-600">
                  Ask about any concept or problem. I will break it down step by step with real-world and academic examples instead of just giving away final homework answers.
                </p>
                <div className="grid grid-cols-1 gap-2 text-left">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setInput(prompt)}
                      className="p-3 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 text-left"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-2xl rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-sky-900 text-white'
                        : 'bg-slate-100 text-slate-900 border border-slate-200'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <div className="flex justify-start">
                <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600">
                  Preparing step-by-step explanation...
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="mx-5 mb-3 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSend} className="p-4 border-t border-slate-200 flex gap-3">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a concept question or share your reasoning attempt..."
              className="flex-1 px-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-800"
            />
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 disabled:opacity-60 whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
