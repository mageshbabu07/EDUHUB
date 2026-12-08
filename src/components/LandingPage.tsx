import {
  ArrowRight,
  BookOpen,
  GraduationCap,
  Microscope,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { EduHubLogo } from './EduHubLogo';

interface LandingPageProps {
  onNavigate: (path: string) => void;
  isAuthenticated: boolean;
  dashboardPath: string;
}

export function LandingPage({
  onNavigate,
  isAuthenticated,
  dashboardPath,
}: LandingPageProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-left focus-visible:outline-2 focus-visible:outline-sky-800 rounded-md"
          >
            <EduHubLogo size="sm" />
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#overview"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Overview
            </a>
            <a
              href="#portals"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Portals
            </a>
            <a
              href="#ai-learning"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              AI Tutor
            </a>
            <button
              type="button"
              onClick={() => onNavigate('/register')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin-portal')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Admin Portal
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(isAuthenticated ? dashboardPath : '/login')}
              className="px-4 py-2 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Open Dashboard' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Split Editorial Hero */}
        <section id="overview" className="max-w-7xl mx-auto px-6 pt-12 pb-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-medium text-sky-800">
                Your App. Your learning. In OneHUB
              </p>
              <h1 className="mt-3 text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-tight text-balance">
                One integrated workspace for college teaching, study, and concept mastery.
              </h1>
              <p className="mt-5 text-base text-slate-600 leading-relaxed max-w-xl">
                EduHub connects college administrators, faculty, and students with verified institutional access, structured class materials, assessments, and an AI Learning Assistant that teaches reasoning step by step.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onNavigate(isAuthenticated ? dashboardPath : '/login')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors whitespace-nowrap"
                >
                  {isAuthenticated ? 'Go to My Portal' : 'Sign In to EduHub'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/register')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
                >
                  Student &amp; Teacher Registration
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[300px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                <img
                  src="/src/assets/images/hero_campus_library_1796736124957.jpg"
                  alt="University library study atrium where students collaborate on coursework"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>

          {/* 4-Column Institutional Summary Strip */}
          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-slate-200 pt-8">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <ShieldCheck className="w-5 h-5 text-sky-900" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">
                Verified Role Access
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Student roster verification and admin-issued teacher invitations prevent unauthorized role claims.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <Users className="w-5 h-5 text-sky-900" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">
                Class-Scoped Collaboration
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Faculty manage assigned cohorts, publish study notes, track quizzes, and post class updates.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <BookOpen className="w-5 h-5 text-sky-900" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">
                Concept-First AI Tutor
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Guides students in simple English through reasoning steps instead of handing over homework answers.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <Microscope className="w-5 h-5 text-sky-900" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">
                Deep Web Research
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Autonomous multi-step academic research with live progress tracking and cited source URLs.
              </p>
            </div>
          </div>
        </section>

        {/* Role Portals */}
        <section id="portals" className="bg-white border-y border-slate-200 py-14">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl lg:text-3xl font-bold text-slate-900">
                Three dedicated portals, one institutional foundation
              </h2>
              <p className="mt-2 text-base text-slate-600">
                Every user signs into a workspace tailored to their responsibilities and enforced by Cloud Firestore security rules.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/50 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-medium text-sky-900">
                    01 · Student Workspace
                  </p>
                  <h3 className="mt-2 text-lg font-semibold text-slate-900">
                    Student Portal
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    View enrolled subjects, download lecture PDFs, submit assignments before deadlines, take quizzes, and learn with the AI Tutor.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('/student')}
                  className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-sky-900 hover:text-sky-700"
                >
                  Open Student Portal
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/50 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-medium text-sky-900">
                    02 · Faculty Workspace
                  </p>
                  <h3 className="mt-2 text-lg font-semibold text-slate-900">
                    Teacher Portal
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    Access assigned class rosters, upload subject notes, publish announcements, grade coursework, and review class quiz performance.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('/teacher')}
                  className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-sky-900 hover:text-sky-700"
                >
                  Open Teacher Portal
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/50 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-medium text-sky-900">
                    03 · Institutional Governance
                  </p>
                  <h3 className="mt-2 text-lg font-semibold text-slate-900">
                    Admin Portal
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    Private console for Super Admins and College Admins to manage CSV imports, teacher invitations, student verifications, classes, and audit logs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('/admin-portal')}
                  className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-sky-900 hover:text-sky-700"
                >
                  Open Admin Portal
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* AI Tutor & Deep Research */}
        <section id="ai-learning" className="max-w-7xl mx-auto px-6 py-14">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
                <img
                  src="/src/assets/images/card_ai_tutor_1796736126307.jpg"
                  alt="Open academic notebook with geometric diagrams and fountain pen"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="text-xl font-semibold text-slate-900">
                    AI Learning Assistant
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    Designed to build real understanding. Ask any academic question in simple English, explore step-by-step worked analogies, check your reasoning, and keep private study history.
                  </p>
                </div>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => onNavigate('/ai-tutor')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm leading-[31px] font-medium text-white bg-sky-900 rounded-lg hover:bg-sky-800 transition-colors"
                  >
                    Launch AI Tutor
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
                <img
                  src="/src/assets/images/card_deep_research_1796736126348.jpg"
                  alt="Academic reference textbooks alongside optical lens and prism"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="text-xl font-semibold text-slate-900">
                    Autonomous Deep Research
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    Run structured academic literature and technical web investigations with live step-by-step progress, cited web sources, and follow-up exploration.
                  </p>
                </div>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => onNavigate('/research')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition-colors"
                  >
                    Open Deep Research
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-white border-t border-slate-200 py-8">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <GraduationCap className="w-5 h-5 text-sky-900" />
            <span className="text-sm font-medium text-slate-700">
              EduHub · Your App. Your learning. In OneHUB
            </span>
          </div>
          <div className="flex items-center gap-6 text-sm text-slate-500">
            <button type="button" onClick={() => onNavigate('/login')} className="hover:text-slate-900">
              Sign In
            </button>
            <button type="button" onClick={() => onNavigate('/register')} className="hover:text-slate-900">
              Register
            </button>
            <button type="button" onClick={() => onNavigate('/admin-portal')} className="hover:text-slate-900">
              Admin Portal
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
