import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  AI_TUTOR_SYSTEM_INSTRUCTION,
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  checkReauthFreshness,
  clampString,
  extractResearchProgressAndReport,
  parseCookieHeader,
} from './src/lib/eduhubLogic.ts';
import type { InteractionStepLike } from './src/lib/eduhubLogic.ts';

const PORT = Number(process.env.PORT) || 3000;
const DEVICE_COOKIE_NAME = 'eduhub_device_id';
const DEVICE_HMAC_KEY =
  process.env.DEVICE_HMAC_SECRET || crypto.randomBytes(32).toString('hex');

function signDeviceId(deviceId: string): string {
  const sig = crypto.createHmac('sha256', DEVICE_HMAC_KEY).update(deviceId).digest('hex');
  return `${deviceId}.${sig}`;
}

function verifySignedDeviceCookie(rawCookie: string | undefined): string | null {
  if (!rawCookie) return null;
  const dotIdx = rawCookie.indexOf('.');
  if (dotIdx <= 8) return null;
  const deviceId = rawCookie.slice(0, dotIdx);
  const sigHex = rawCookie.slice(dotIdx + 1);
  if (!/^dev_[a-f0-9]{24}$/.test(deviceId) || !/^[a-f0-9]{64}$/.test(sigHex)) {
    return null;
  }
  const expectedSig = crypto.createHmac('sha256', DEVICE_HMAC_KEY).update(deviceId).digest('hex');
  const a = Buffer.from(sigHex, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return deviceId;
}

function parseUserAgentSummary(userAgentRaw: string | undefined): {
  platform: string;
  browser: string;
  deviceLabel: string;
} {
  const ua = userAgentRaw || '';
  let platform = 'Desktop';
  if (/iPhone/i.test(ua)) platform = 'iPhone (iOS)';
  else if (/iPad/i.test(ua)) platform = 'iPad (iPadOS)';
  else if (/Android/i.test(ua)) platform = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) platform = 'macOS';
  else if (/Windows/i.test(ua)) platform = 'Windows';
  else if (/Linux|X11/i.test(ua)) platform = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';

  return {
    platform: clampString(platform, 80),
    browser: clampString(browser, 80),
    deviceLabel: clampString(`${platform} · ${browser}`, 120),
  };
}

function loadFirebaseProjectId(): string | null {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (typeof parsed.projectId === 'string' && parsed.projectId !== 'remixed-project-id') {
      return parsed.projectId;
    }
  } catch {
    return null;
  }
  return null;
}

const projectId = loadFirebaseProjectId();
if (projectId) {
  if (!getApps().length) {
    initializeApp({ projectId });
  } else {
    getApp();
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    authTime?: number;
    claims: Record<string, unknown>;
  };
}

async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!projectId) {
    res.status(503).json({ error: 'Firebase project is not configured on the server.' });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to EduHub.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified institutional email is required.' });
      return;
    }
    req.authUser = {
      uid: decoded.uid,
      email: decoded.email || '',
      emailVerified: true,
      authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined,
      claims: decoded as unknown as Record<string, unknown>,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token. Please sign in again.' });
  }
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('403') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message:
        'Gemini API permission denied. Please verify your API key (or select a paid-tier key for Deep Research) in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Rate limit or free-tier quota exceeded. If using Deep Research, please select a billing-enabled API key in Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: raw || 'Upstream AI service error.',
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const tutorLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many AI Tutor requests. Please pause briefly and try again.' },
  });

  const researchLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many Deep Research requests. Please wait for current research to complete.' },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'eduhub-api', firebaseConfigured: Boolean(projectId) });
  });

  // Server-managed device context backed by an HttpOnly HMAC-signed cookie
  app.post('/api/security/device-context', (req: Request, res: Response) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    let deviceId = verifySignedDeviceCookie(cookies[DEVICE_COOKIE_NAME]);
    let newlyIssued = false;

    if (!deviceId) {
      deviceId = `dev_${crypto.randomBytes(12).toString('hex')}`;
      newlyIssued = true;
    }

    const signedCookieValue = encodeURIComponent(signDeviceId(deviceId));
    const isHttps =
      req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
    const cookieAttributes = isHttps
      ? 'Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=None; Partitioned'
      : 'Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax';
    res.setHeader('Set-Cookie', `${DEVICE_COOKIE_NAME}=${signedCookieValue}; ${cookieAttributes}`);

    const summary = parseUserAgentSummary(req.headers['user-agent']);
    res.json({
      deviceId,
      newlyIssued,
      platform: summary.platform,
      browser: summary.browser,
      deviceLabel: summary.deviceLabel,
      storageMechanism: 'http_only_signed_cookie',
    });
  });

  // Verify recent Firebase ID token auth_time before sensitive Super Admin security actions
  app.post('/api/security/verify-reauth', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({ verified: false, error: 'Authentication required.' });
      return;
    }
    const maxAgeSecondsRaw = Number(req.body?.maxAgeSeconds);
    const maxAgeSeconds = Number.isFinite(maxAgeSecondsRaw) && maxAgeSecondsRaw >= 30 && maxAgeSecondsRaw <= 1800
      ? maxAgeSecondsRaw
      : 300;
    const check = checkReauthFreshness(authUser.authTime, Math.floor(Date.now() / 1000), maxAgeSeconds);
    if (!check.fresh) {
      res.status(403).json({
        verified: false,
        requiresReauth: true,
        ageSeconds: check.ageSeconds,
        error: check.reason,
      });
      return;
    }
    res.json({
      verified: true,
      requiresReauth: false,
      authTime: authUser.authTime,
      ageSeconds: check.ageSeconds,
    });
  });

  // Backend email verification using Firebase ID token (verifies email_verified + expected email match)
  app.post('/api/auth/verify-email', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({ verified: false, error: 'Authentication required.' });
      return;
    }

    const expectedEmailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const tokenEmail = authUser.email.trim().toLowerCase();

    if (expectedEmailRaw && expectedEmailRaw !== tokenEmail) {
      res.status(403).json({
        verified: false,
        error: `Verified account email (${tokenEmail}) does not match the entered email (${expectedEmailRaw}).`,
      });
      return;
    }

    res.json({
      verified: true,
      uid: authUser.uid,
      email: tokenEmail,
      emailVerified: authUser.emailVerified,
      authTime: authUser.authTime,
    });
  });

  // Backend Admin Portal authorization verification (custom claims + verified developer bootstrap)
  app.post('/api/admin/verify-session', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({ authorized: false, error: 'Authentication required.' });
      return;
    }

    const claimRole = typeof authUser.claims.role === 'string' ? authUser.claims.role : '';
    const claimAdminLevel = typeof authUser.claims.adminLevel === 'string' ? authUser.claims.adminLevel : '';
    const hasCustomSuperClaim = claimRole === 'super_admin' || claimAdminLevel === 'super_admin';
    const hasCustomCollegeClaim = claimRole === 'college_admin' || claimAdminLevel === 'college_admin';
    const isBootstrappedDeveloper =
      authUser.emailVerified &&
      authUser.email.toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL.toLowerCase();

    if (hasCustomSuperClaim || isBootstrappedDeveloper) {
      res.json({
        authorized: true,
        adminLevel: 'super_admin',
        verificationSource: hasCustomSuperClaim ? 'custom_claim' : 'bootstrapped_developer',
        uid: authUser.uid,
        email: authUser.email,
      });
      return;
    }

    if (hasCustomCollegeClaim) {
      res.json({
        authorized: true,
        adminLevel: 'college_admin',
        verificationSource: 'custom_claim',
        uid: authUser.uid,
        email: authUser.email,
      });
      return;
    }

    // Secondary Admins are authorized in Firestore (admins/{uid}); keep authorized=false
    // for custom-claim verification without returning a misleading 403 HTTP error.
    res.json({
      authorized: false,
      adminLevel: null,
      verificationSource: 'firestore_registry_required',
      uid: authUser.uid,
      email: authUser.email,
    });
  });

  // Concept-first AI Tutor endpoint (gemini-4-hydrogen)
  app.post('/api/tutor', requireFirebaseAuth, tutorLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { message, subject, history } = req.body ?? {};
      if (typeof message !== 'string' || message.trim().length === 0) {
        res.status(400).json({ error: 'Please enter an academic question or concept to explore.' });
        return;
      }

      const cleanMessage = clampString(message, 2000);
      const cleanSubject = typeof subject === 'string' ? clampString(subject, 100) : '';

      const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
      if (Array.isArray(history)) {
        for (const turn of history.slice(-16)) {
          if (
            turn &&
            (turn.role === 'user' || turn.role === 'assistant' || turn.role === 'model') &&
            typeof turn.content === 'string' &&
            turn.content.trim().length > 0
          ) {
            contents.push({
              role: turn.role === 'user' ? 'user' : 'model',
              parts: [{ text: clampString(turn.content, 4000) }],
            });
          }
        }
      }

      const promptText = cleanSubject
        ? `[Subject Context: ${cleanSubject}]\n${cleanMessage}`
        : cleanMessage;
      contents.push({ role: 'user', parts: [{ text: promptText }] });

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction: AI_TUTOR_SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const reply = response.text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'AI Tutor returned an empty response. Please try rephrasing your question.' });
        return;
      }

      res.json({ reply, model: 'gemini-4-hydrogen' });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Start autonomous Deep Research task (deep-research-preview-04-2026 via Interactions API)
  app.post('/api/research', requireFirebaseAuth, researchLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { query, focus } = req.body ?? {};
      if (typeof query !== 'string' || query.trim().length < 3) {
        res.status(400).json({ error: 'Please enter a research topic (at least 3 characters).' });
        return;
      }

      const cleanQuery = clampString(query, 1000);
      const cleanFocus = typeof focus === 'string' && focus.trim() ? `\nAcademic focus: ${clampString(focus, 200)}` : '';
      const prompt = `Conduct thorough academic web research on the following topic for a college student or instructor. Provide structured sections, clear reasoning, verified facts, and cited source URLs.\n\nTopic: ${cleanQuery}${cleanFocus}`;

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        agent: 'deep-research-preview-04-2026',
        input: prompt,
        background: true,
        agent_config: {
          type: 'deep-research',
          thinking_summaries: 'auto',
        },
      });

      res.json({
        interactionId: interaction.id,
        status: interaction.status || 'in_progress',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Poll autonomous Deep Research task status, live steps, and cited report
  app.get('/api/research/:interactionId', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const interactionId = String(req.params.interactionId || '').trim();
      if (!interactionId || interactionId.length > 200) {
        res.status(400).json({ error: 'Invalid interaction ID.' });
        return;
      }

      const ai = getGeminiClient();
      const result = await ai.interactions.get(interactionId);
      const steps = (result as unknown as { steps?: InteractionStepLike[] }).steps;
      const parsed = extractResearchProgressAndReport(steps);

      res.json({
        interactionId: result.id,
        status: result.status,
        progressSteps: parsed.progressSteps,
        reportText: parsed.reportText,
        citations: parsed.citations,
        error: (result as unknown as { error?: string }).error || null,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Follow-up clarification on a completed Deep Research interaction
  app.post('/api/research/:interactionId/followup', requireFirebaseAuth, tutorLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const interactionId = String(req.params.interactionId || '').trim();
      const { question } = req.body ?? {};
      if (!interactionId || typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'Interaction ID and follow-up question are required.' });
        return;
      }

      const ai = getGeminiClient();
      const followup = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: clampString(question, 1200),
        previous_interaction_id: interactionId,
      });

      const steps = (followup as unknown as { steps?: InteractionStepLike[] }).steps;
      const parsed = extractResearchProgressAndReport(steps);
      const answer = parsed.reportText || followup.output_text || '';

      res.json({
        interactionId: followup.id,
        answer,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EduHub server listening on http://localhost:${PORT}`);
  });
}

startServer();
