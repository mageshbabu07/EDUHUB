export type UserRole = 'super_admin' | 'college_admin' | 'teacher' | 'student' | 'pending';
export type AccountStatus = 'active' | 'pending' | 'suspended' | 'revoked';
export type AdminLevel = 'super_admin' | 'college_admin';
export type AdminType = 'developer_maintenance' | 'college_appointed';

export const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = 'mageshbabu079@gmail.com';

export interface TeacherCsvRow {
  fullName: string;
  officialEmail: string;
  employeeId: string;
  departmentId: string;
  assignedSubjects: string[];
  assignedClassIds: string[];
}

export interface StudentCsvRow {
  registerNumber: string;
  fullName: string;
  email: string;
  departmentId: string;
  classId: string;
  assignedTeacherUid?: string;
  assignedTeacherName?: string;
}

export interface CsvParseResult<T> {
  rows: T[];
  errors: string[];
}

export function sanitizeId(input: string): string {
  const cleaned = input.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'item';
}

export function clampString(input: string, maxLength: number): string {
  return (input ?? '').trim().slice(0, maxLength);
}

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 200;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseTeacherCsv(csvText: string): CsvParseResult<TeacherCsvRow> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: ['CSV is empty. Provide header and at least one teacher row.'] };
  }

  const startIndex = lines[0].toLowerCase().includes('email') ? 1 : 0;
  const rows: TeacherCsvRow[] = [];
  const errors: string[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 4) {
      errors.push(`Row ${i + 1}: Expected at least 4 columns (fullName, officialEmail, employeeId, departmentId).`);
      continue;
    }
    const [fullName, officialEmail, employeeId, departmentId, subjectsRaw = '', classesRaw = ''] = cols;
    if (fullName.length < 2) {
      errors.push(`Row ${i + 1}: Full name must be at least 2 characters.`);
      continue;
    }
    if (!isValidEmail(officialEmail)) {
      errors.push(`Row ${i + 1}: Invalid official email "${officialEmail}".`);
      continue;
    }
    if (employeeId.length < 2) {
      errors.push(`Row ${i + 1}: Employee ID is required.`);
      continue;
    }
    rows.push({
      fullName: clampString(fullName, 120),
      officialEmail: officialEmail.trim().toLowerCase(),
      employeeId: clampString(employeeId, 40),
      departmentId: sanitizeId(departmentId),
      assignedSubjects: subjectsRaw
        .split(';')
        .map((s) => clampString(s, 80))
        .filter(Boolean)
        .slice(0, 20),
      assignedClassIds: classesRaw
        .split(';')
        .map((s) => sanitizeId(s))
        .filter(Boolean)
        .slice(0, 20),
    });
  }

  return { rows, errors };
}

export function parseStudentCsv(csvText: string): CsvParseResult<StudentCsvRow> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: ['CSV is empty. Provide header and at least one student row.'] };
  }

  const startIndex = lines[0].toLowerCase().includes('register') ? 1 : 0;
  const rows: StudentCsvRow[] = [];
  const errors: string[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 5) {
      errors.push(`Row ${i + 1}: Expected at least 5 columns (registerNumber, fullName, email, departmentId, classId).`);
      continue;
    }
    const [registerNumber, fullName, email, departmentId, classId, assignedTeacherUid = '', assignedTeacherName = ''] = cols;
    if (registerNumber.trim().length < 3) {
      errors.push(`Row ${i + 1}: Register number must be at least 3 characters.`);
      continue;
    }
    if (fullName.trim().length < 2) {
      errors.push(`Row ${i + 1}: Full name must be at least 2 characters.`);
      continue;
    }
    if (!isValidEmail(email)) {
      errors.push(`Row ${i + 1}: Invalid student email "${email}".`);
      continue;
    }
    rows.push({
      registerNumber: sanitizeId(registerNumber),
      fullName: clampString(fullName, 120),
      email: email.trim().toLowerCase(),
      departmentId: sanitizeId(departmentId),
      classId: sanitizeId(classId),
      assignedTeacherUid: assignedTeacherUid ? sanitizeId(assignedTeacherUid) : undefined,
      assignedTeacherName: assignedTeacherName ? clampString(assignedTeacherName, 120) : undefined,
    });
  }

  return { rows, errors };
}

export interface RosterMatchInput {
  registerNumber: string;
  email: string;
  rosterEntry?: {
    registerNumber: string;
    email: string;
    status: 'authorized' | 'claimed' | 'suspended';
  } | null;
}

export function verifyStudentRosterMatch(input: RosterMatchInput): {
  matched: boolean;
  reason: string;
} {
  const reg = sanitizeId(input.registerNumber);
  const email = input.email.trim().toLowerCase();
  if (!input.rosterEntry) {
    return {
      matched: false,
      reason: 'Register number was not found in the authorized student roster. Request submitted for Admin verification.',
    };
  }
  if (input.rosterEntry.status !== 'authorized') {
    return {
      matched: false,
      reason:
        input.rosterEntry.status === 'claimed'
          ? 'This register number has already been claimed by another account.'
          : 'This roster entry is currently suspended.',
    };
  }
  if (input.rosterEntry.registerNumber !== reg || input.rosterEntry.email.toLowerCase() !== email) {
    return {
      matched: false,
      reason: 'Your verified email does not match the authorized student roster email for this register number.',
    };
  }
  return { matched: true, reason: 'Verified against authorized college student roster.' };
}

export function verifyTeacherInvitationMatch(input: {
  userEmail: string;
  inviteCodeInput: string;
  invitation?: {
    officialEmail: string;
    inviteCode: string;
    status: 'pending' | 'accepted' | 'revoked';
  } | null;
}): { valid: boolean; reason: string } {
  if (!input.invitation) {
    return { valid: false, reason: 'No matching teacher invitation found.' };
  }
  if (input.invitation.status !== 'pending') {
    return { valid: false, reason: `Invitation is ${input.invitation.status} and cannot be claimed.` };
  }
  if (input.invitation.officialEmail.toLowerCase() !== input.userEmail.trim().toLowerCase()) {
    return { valid: false, reason: 'Signed-in email does not match the invited official email address.' };
  }
  if (input.invitation.inviteCode.trim() !== input.inviteCodeInput.trim()) {
    return { valid: false, reason: 'Invalid invitation code.' };
  }
  return { valid: true, reason: 'Invitation verified.' };
}

export function hasPortalAccess(
  role: UserRole | null,
  status: AccountStatus | null,
  portal: 'admin' | 'super_admin' | 'teacher' | 'student'
): boolean {
  if (!role || status !== 'active') return false;
  if (portal === 'super_admin') return role === 'super_admin';
  if (portal === 'admin') return role === 'super_admin' || role === 'college_admin';
  if (portal === 'teacher') return role === 'teacher';
  if (portal === 'student') return role === 'student';
  return false;
}

export function scoreQuizAttempt(
  questions: Array<{ correctIndex: number }>,
  selectedIndices: number[]
): { score: number; totalQuestions: number; percentage: number; feedback: string } {
  const totalQuestions = questions.length;
  let score = 0;
  for (let i = 0; i < totalQuestions; i++) {
    if (selectedIndices[i] === questions[i].correctIndex) {
      score++;
    }
  }
  const percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100) : 0;
  let feedback = 'Keep reviewing the lecture notes and try the AI Tutor for step-by-step practice.';
  if (percentage >= 85) {
    feedback = 'Strong conceptual mastery across this topic.';
  } else if (percentage >= 60) {
    feedback = 'Good foundation. Review the missed questions with your subject notes.';
  }
  return { score, totalQuestions, percentage, feedback };
}

export const AI_TUTOR_SYSTEM_INSTRUCTION = `You are EduHub's AI Learning Assistant.

Your teaching style must be simple and beginner-friendly.

Language:
- Respond only in simple English.
- Avoid unnecessarily complicated vocabulary.
- Explain technical terms whenever necessary.

Teaching Method:
1. Identify the concept or topic the student is asking about.
2. Give a short and simple explanation of the underlying concept.
3. Explain how the concept works.
4. Divide difficult concepts into smaller steps.
5. Give a relevant real-world example.
6. Give an engineering or academic example when appropriate.
7. Summarise the important points.

Concept-First Learning Rules:
- Do not immediately provide final answers to homework or academic questions.
- Help students understand the concept needed to solve the question.
- Give hints and guide students through the reasoning process.
- Ask small guiding questions when appropriate.
- If a student is confused, explain the concept in another way.
- If the student attempts an answer, review their reasoning and explain any mistakes.
- Do not simply refuse to help with homework; teach the underlying method.
- When appropriate, demonstrate a similar example rather than solving the student's exact question immediately.
- Do not withhold direct factual explanations when the student is asking to understand a concept.

Student Interaction:
- Be patient and supportive.
- Answer follow-up questions using conversation context.
- If the student does not understand, explain the concept differently.
- Ask a short practice question when useful.
- Give constructive feedback when students answer practice questions.

Answer Quality:
- Prioritise factual correctness.
- Never invent formulas, facts or references.
- Explain calculation methods step by step without automatically giving away the final homework answer.
- State uncertainty clearly.
- Do not pretend that unverified information is verified.`;

export interface InteractionStepLike {
  type?: string;
  content?: Array<{ type?: string; text?: string }>;
  summary?: Array<{ type?: string; text?: string }>;
  arguments?: Record<string, unknown>;
  query?: string;
  url?: string;
}

export interface ParsedResearchStep {
  index: number;
  kind: 'thought' | 'search' | 'url' | 'code' | 'output' | 'other';
  label: string;
  detail: string;
}

export function extractResearchProgressAndReport(steps: InteractionStepLike[] | undefined): {
  progressSteps: ParsedResearchStep[];
  reportText: string;
  citations: string[];
} {
  if (!Array.isArray(steps)) {
    return { progressSteps: [], reportText: '', citations: [] };
  }
  const progressSteps: ParsedResearchStep[] = [];
  let reportText = '';
  const citationSet = new Set<string>();

  steps.forEach((step, index) => {
    if (step.type === 'model_output') {
      const textParts = (step.content ?? [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text ?? '');
      const joined = textParts.join('');
      if (joined) {
        reportText += joined;
        progressSteps.push({
          index,
          kind: 'output',
          label: 'Synthesizing section',
          detail: clampString(joined.replace(/\s+/g, ' '), 160),
        });
      }
    } else if (step.type === 'thought') {
      const summaryText = (step.summary ?? [])
        .map((c) => (typeof c.text === 'string' ? c.text : ''))
        .join('')
        .trim();
      if (summaryText) {
        progressSteps.push({
          index,
          kind: 'thought',
          label: 'Reasoning',
          detail: clampString(summaryText, 240),
        });
      }
    } else if (step.type === 'google_search_call') {
      const q =
        (typeof step.query === 'string' && step.query) ||
        (step.arguments && typeof step.arguments.query === 'string' ? step.arguments.query : '') ||
        'Web search query';
      progressSteps.push({
        index,
        kind: 'search',
        label: 'Google Search',
        detail: clampString(q, 180),
      });
    } else if (step.type === 'url_context_call') {
      const u =
        (typeof step.url === 'string' && step.url) ||
        (step.arguments && typeof step.arguments.url === 'string' ? step.arguments.url : '') ||
        'Reading source URL';
      if (u.startsWith('http')) citationSet.add(u);
      progressSteps.push({
        index,
        kind: 'url',
        label: 'Reading source',
        detail: clampString(u, 180),
      });
    } else if (step.type === 'code_execution_call') {
      progressSteps.push({
        index,
        kind: 'code',
        label: 'Analysis computation',
        detail: 'Running verification calculation',
      });
    }
  });

  // Extract inline markdown URLs as cited findings as well
  const urlMatches = reportText.match(/https?:\/\/[^\s)\]]+/g) ?? [];
  for (const url of urlMatches) {
    citationSet.add(url.replace(/[.,;]+$/, ''));
  }

  return {
    progressSteps,
    reportText: reportText.trim(),
    citations: Array.from(citationSet).slice(0, 30),
  };
}
