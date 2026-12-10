const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const {
  ROOT_DIR,
  PORT,
  RATE_LIMIT_SECONDS,
  CATEGORIES,
  getLanIPv4Addresses,
  resolvePublicBaseUrl,
} = require('./config');
const {
  verifyPassword,
  hashPassword,
  createAdminSessionToken,
  getAdminFromCookieHeader,
  setAdminCookie,
  clearAdminCookie,
  requireAdmin,
} = require('./auth');
const {
  db,
  getSessionBySlug,
  getSessionById,
  listSessionsWithCounts,
  listSessionQuestions,
  getQuestionById,
  listPublicComplaints,
  getPublicComplaintById,
  listAdminComplaints,
  getAdminComplaintById,
  createComplaint,
  setComplaintHighlight,
} = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// Header keamanan dasar
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
app.use(express.static(PUBLIC_DIR));

// Rate limit ringan di memori (per IP + token browser opsional)
const lastSubmissionByKey = new Map();
setInterval(() => {
  const cutoff = Date.now() - Math.max(RATE_LIMIT_SECONDS, 60) * 1000 * 2;
  for (const [key, ts] of lastSubmissionByKey.entries()) {
    if (ts < cutoff) lastSubmissionByKey.delete(key);
  }
}, 60_000).unref();

function sanitizeBaseUrl(candidate, req) {
  if (candidate && typeof candidate === 'string') {
    try {
      const parsed = new URL(candidate.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Abaikan jika tidak valid
    }
  }
  return resolvePublicBaseUrl(req);
}

function getLanUrls() {
  return getLanIPv4Addresses().map((item) => ({
    interface: item.name,
    url: `http://${item.address}:${PORT}`,
  }));
}

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function escapeCsvCell(value) {
  let str = String(value ?? '');
  // Cegah formula injection di Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// ---------- PAGE ROUTES ----------

app.get('/', (req, res) => {
  const latest =
    db
      .prepare('SELECT slug FROM sessions WHERE is_open = 1 ORDER BY id DESC LIMIT 1')
      .get() || db.prepare('SELECT slug FROM sessions ORDER BY id DESC LIMIT 1').get();

  if (latest) {
    return res.redirect(`/display/${encodeURIComponent(latest.slug)}`);
  }
  return res.redirect('/admin');
});

app.get('/s/:slug', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'submit.html'));
});

app.get('/display/:slug', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'display.html'));
});

app.get('/qr/:slug', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'qr.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

function buildPublicSessionPayload(session) {
  return {
    id: session.id,
    slug: session.slug,
    title: session.title,
    description: session.description,
    is_open: Boolean(session.is_open),
    auto_publish: Boolean(session.auto_publish),
    active_question_id: session.active_question_id ?? null,
    active_question_prompt: session.active_question_prompt ?? null,
  };
}

function broadcastQuestionChange(sessionId) {
  const updated = getSessionById(sessionId);
  if (!updated) return null;
  const sessionPayload = buildPublicSessionPayload(updated);
  const questions = listSessionQuestions(updated.id);
  const publicQuestions = questions.map((q) => ({
    id: q.id,
    order_number: q.order_number,
    prompt: q.prompt,
    published_count: q.published_count,
  }));

  io.to(`display:${updated.slug}`).emit('display:session:updated', sessionPayload);
  io.to(`display:${updated.slug}`).emit('session:question:changed', {
    session: sessionPayload,
    questions: publicQuestions,
  });
  io.to(`participant:${updated.slug}`).emit('session:question:changed', {
    session: sessionPayload,
  });
  io.to(`admin:${updated.slug}`).emit('admin:questions:updated', {
    session: sessionPayload,
    questions,
  });

  return { sessionPayload, questions };
}

// ---------- PUBLIC API (TANPA DATA IDENTITAS PELAPOR) ----------

app.get('/api/sessions/:slug/public', async (req, res) => {
  try {
    const session = getSessionBySlug(req.params.slug);
    if (!session) {
      return res.status(404).json({ error: 'Sesi meeting tidak ditemukan.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl, req);
    const formUrl = `${baseUrl}/s/${encodeURIComponent(session.slug)}`;
    const qrSvg = await QRCode.toString(formUrl, {
      type: 'svg',
      margin: 1,
      width: 240,
      color: { dark: '#083D22', light: '#FFFFFF' },
    });

    // Tentukan filter pertanyaan untuk layar proyektor:
    // default = fokus hanya pada pertanyaan yang sedang aktif (jawaban lama terpisah/di-hide)
    let scopeQuestionId = session.active_question_id ?? null;
    const rawQ = req.query.questionId;
    if (rawQ === 'all') {
      scopeQuestionId = 'all';
    } else if (rawQ === 'general' || rawQ === 'null') {
      scopeQuestionId = null;
    } else if (rawQ !== undefined && rawQ !== '') {
      const parsedQ = Number(rawQ);
      if (!Number.isNaN(parsedQ)) {
        scopeQuestionId = parsedQ;
      }
    }

    const complaints = listPublicComplaints(session.id, scopeQuestionId);
    const questions = listSessionQuestions(session.id).map((q) => ({
      id: q.id,
      order_number: q.order_number,
      prompt: q.prompt,
      published_count: q.published_count,
    }));
    const generalPublishedCount = Number(
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM complaints
           WHERE session_id = ? AND question_id IS NULL AND status = 'published'`
        )
        .get(session.id)?.cnt || 0
    );

    return res.json({
      session: buildPublicSessionPayload(session),
      questions,
      generalPublishedCount,
      scopeQuestionId,
      categories: CATEGORIES,
      complaints,
      formUrl,
      lanUrls: getLanUrls(),
      qrSvg,
    });
  } catch (err) {
    console.error('Error GET /api/sessions/:slug/public:', err);
    return res.status(500).json({ error: 'Gagal memuat data sesi.' });
  }
});

app.get('/api/sessions/:slug/qr', async (req, res) => {
  try {
    const session = getSessionBySlug(req.params.slug);
    if (!session) {
      return res.status(404).json({ error: 'Sesi meeting tidak ditemukan.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl, req);
    const formUrl = `${baseUrl}/s/${encodeURIComponent(session.slug)}`;
    const format = req.query.format === 'png' ? 'png' : 'svg';

    if (format === 'png') {
      const pngBuffer = await QRCode.toBuffer(formUrl, {
        type: 'png',
        margin: 2,
        width: 640,
        color: { dark: '#083D22', light: '#FFFFFF' },
      });
      res.setHeader('Content-Type', 'image/png');
      if (req.query.download === '1') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="qr-${session.slug}.png"`
        );
      }
      return res.send(pngBuffer);
    }

    const svg = await QRCode.toString(formUrl, {
      type: 'svg',
      margin: 1,
      width: 320,
      color: { dark: '#083D22', light: '#FFFFFF' },
    });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    return res.send(svg);
  } catch (err) {
    console.error('Error GET /api/sessions/:slug/qr:', err);
    return res.status(500).json({ error: 'Gagal membuat QR Code.' });
  }
});

app.post('/api/sessions/:slug/complaints', (req, res) => {
  try {
    const session = getSessionBySlug(req.params.slug);
    if (!session) {
      return res.status(404).json({ error: 'Sesi meeting tidak ditemukan.' });
    }
    if (!session.is_open) {
      return res.status(403).json({
        error: 'Penerimaan masukan untuk sesi ini sedang ditutup oleh panitia.',
      });
    }

    // Tentukan pertanyaan tujuan (default ke pertanyaan aktif sesi saat ini)
    let resolvedQuestionId = session.active_question_id ?? null;
    if (req.body?.question_id !== undefined) {
      if (req.body.question_id === null || req.body.question_id === '') {
        resolvedQuestionId = null;
      } else {
        const candidateQ = getQuestionById(Number(req.body.question_id));
        if (candidateQ && candidateQ.session_id === session.id) {
          resolvedQuestionId = candidateQ.id;
        }
      }
    }

    // Anti-spam per perangkat/IP (dipisah per pertanyaan agar ganti pertanyaan langsung bisa dijawab)
    if (RATE_LIMIT_SECONDS > 0) {
      const clientId = String(req.headers['x-client-id'] || '').slice(0, 64);
      const clientKey = `${session.id}:${resolvedQuestionId ?? 'general'}:${req.ip}:${clientId}`;
      const lastTs = lastSubmissionByKey.get(clientKey) || 0;
      const elapsedSec = (Date.now() - lastTs) / 1000;
      if (elapsedSec < RATE_LIMIT_SECONDS) {
        const waitSec = Math.ceil(RATE_LIMIT_SECONDS - elapsedSec);
        return res.status(429).json({
          error: `Mohon tunggu ${waitSec} detik sebelum mengirim masukan berikutnya.`,
        });
      }
      lastSubmissionByKey.set(clientKey, Date.now());
    }

    const reporterName = String(req.body?.reporter_name || '').trim();
    const department = String(req.body?.department || '').trim();
    const rawCategory = String(req.body?.category || '').trim();
    const content = String(req.body?.content || '').trim();

    if (reporterName.length < 2 || reporterName.length > 100) {
      return res.status(400).json({
        error: 'Nama wajib diisi (minimal 2 karakter, maksimal 100 karakter).',
      });
    }
    if (department.length > 100) {
      return res.status(400).json({
        error: 'Nama divisi/departemen maksimal 100 karakter.',
      });
    }
    if (content.length < 2 || content.length > 1000) {
      return res.status(400).json({
        error: 'Isi jawaban/masukan wajib diisi (2 sampai 1000 karakter).',
      });
    }

    const category = rawCategory && CATEGORIES.includes(rawCategory) ? rawCategory : 'Umum';
    const status = session.auto_publish ? 'published' : 'pending';

    const { publicRecord, adminRecord } = createComplaint({
      sessionId: session.id,
      questionId: resolvedQuestionId,
      category,
      content,
      status,
      reporterName,
      department,
    });

    // Kirim data lengkap HANYA ke room admin yang sudah terautentikasi
    io.to(`admin:${session.slug}`).emit('admin:complaint:new', adminRecord);

    // Kirim HANYA data publik (tanpa nama/divisi) ke layar proyektor jika auto-publish aktif
    if (status === 'published') {
      io.to(`display:${session.slug}`).emit('display:complaint:new', publicRecord);
    }

    return res.status(201).json({
      ok: true,
      id: publicRecord.id,
      published: status === 'published',
      message:
        status === 'published'
          ? 'Masukan Anda sudah terkirim secara anonim.'
          : 'Masukan Anda sudah diterima dan bersifat rahasia.',
    });
  } catch (err) {
    console.error('Error POST /api/sessions/:slug/complaints:', err);
    return res.status(500).json({ error: 'Terjadi kesalahan saat menyimpan masukan.' });
  }
});

// ---------- ADMIN AUTH API ----------

app.get('/api/admin/me', (req, res) => {
  const admin = getAdminFromCookieHeader(req.headers.cookie);
  if (!admin) {
    return res.status(401).json({ authenticated: false });
  }
  return res.json({ authenticated: true, username: admin.username });
});

app.post('/api/admin/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  }

  const user = db
    .prepare('SELECT id, username, password_hash FROM admin_users WHERE username = ?')
    .get(username);

  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Username atau password salah.' });
  }

  const token = createAdminSessionToken(user);
  setAdminCookie(res, token);
  return res.json({ ok: true, username: user.username });
});

app.post('/api/admin/logout', (req, res) => {
  clearAdminCookie(res);
  return res.json({ ok: true });
});

app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');

  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
  }

  const user = db
    .prepare('SELECT id, password_hash FROM admin_users WHERE id = ?')
    .get(req.admin.uid);

  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: 'Password saat ini tidak sesuai.' });
  }

  db.prepare('UPDATE admin_users SET password_hash = ? WHERE id = ?').run(
    hashPassword(newPassword),
    user.id
  );
  return res.json({ ok: true });
});

// ---------- ADMIN SESSION & COMPLAINT MANAGEMENT API ----------

app.get('/api/admin/sessions', requireAdmin, (req, res) => {
  const sessions = listSessionsWithCounts().map((s) => ({
    ...s,
    is_open: Boolean(s.is_open),
    auto_publish: Boolean(s.auto_publish),
    total_complaints: Number(s.total_complaints || 0),
    published_count: Number(s.published_count || 0),
    pending_count: Number(s.pending_count || 0),
    hidden_count: Number(s.hidden_count || 0),
  }));

  return res.json({
    sessions,
    defaultBaseUrl: resolvePublicBaseUrl(req),
    lanUrls: getLanUrls(),
    categories: CATEGORIES,
  });
});

app.post('/api/admin/sessions', requireAdmin, (req, res) => {
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const autoPublish = req.body?.auto_publish === false ? 0 : 1;
  const customSlug = slugify(req.body?.slug || title);

  if (title.length < 3 || title.length > 120) {
    return res.status(400).json({ error: 'Judul sesi harus 3 sampai 120 karakter.' });
  }
  if (!customSlug) {
    return res.status(400).json({ error: 'Kode URL sesi tidak valid.' });
  }

  let slug = customSlug;
  let counter = 2;
  while (getSessionBySlug(slug)) {
    slug = `${customSlug}-${counter}`;
    counter += 1;
  }

  const info = db
    .prepare(
      `INSERT INTO sessions (slug, title, description, is_open, auto_publish)
       VALUES (?, ?, ?, 1, ?)`
    )
    .run(slug, title, description, autoPublish);

  const created = getSessionById(Number(info.lastInsertRowid));
  return res.status(201).json({
    session: {
      ...created,
      is_open: Boolean(created.is_open),
      auto_publish: Boolean(created.auto_publish),
      total_complaints: 0,
      published_count: 0,
      pending_count: 0,
      hidden_count: 0,
    },
  });
});

app.patch('/api/admin/sessions/:id', requireAdmin, (req, res) => {
  const sessionId = Number(req.params.id);
  const existing = getSessionById(sessionId);
  if (!existing) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }

  const title =
    req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
  const description =
    req.body?.description !== undefined
      ? String(req.body.description).trim()
      : existing.description;
  const isOpen =
    req.body?.is_open !== undefined ? (req.body.is_open ? 1 : 0) : existing.is_open;
  const autoPublish =
    req.body?.auto_publish !== undefined
      ? req.body.auto_publish
        ? 1
        : 0
      : existing.auto_publish;

  if (title.length < 3 || title.length > 120) {
    return res.status(400).json({ error: 'Judul sesi harus 3 sampai 120 karakter.' });
  }

  db.prepare(
    `UPDATE sessions
     SET title = ?, description = ?, is_open = ?, auto_publish = ?
     WHERE id = ?`
  ).run(title, description, isOpen, autoPublish, sessionId);

  const updated = getSessionById(sessionId);
  const publicSessionPayload = buildPublicSessionPayload(updated);

  io.to(`display:${updated.slug}`).emit('display:session:updated', publicSessionPayload);
  io.to(`participant:${updated.slug}`).emit('display:session:updated', publicSessionPayload);
  io.to(`admin:${updated.slug}`).emit('admin:session:updated', publicSessionPayload);

  return res.json({ session: publicSessionPayload });
});

app.delete('/api/admin/sessions/:id', requireAdmin, (req, res) => {
  const sessionId = Number(req.params.id);
  const existing = getSessionById(sessionId);
  if (!existing) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
  return res.json({ ok: true });
});

app.get('/api/admin/sessions/:id/complaints', requireAdmin, (req, res) => {
  const sessionId = Number(req.params.id);
  const session = getSessionById(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }
  const complaints = listAdminComplaints(session.id);
  const questions = listSessionQuestions(session.id);
  return res.json({
    session: {
      ...session,
      is_open: Boolean(session.is_open),
      auto_publish: Boolean(session.auto_publish),
    },
    questions,
    complaints,
  });
});

app.post('/api/admin/sessions/:id/questions', requireAdmin, (req, res) => {
  const sessionId = Number(req.params.id);
  const session = getSessionById(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }

  const prompt = String(req.body?.prompt || '').trim();
  const activate = req.body?.activate !== false;

  if (prompt.length < 3 || prompt.length > 300) {
    return res.status(400).json({
      error: 'Pertanyaan harus diisi 3 sampai 300 karakter.',
    });
  }

  const info = db
    .prepare('INSERT INTO session_questions (session_id, prompt) VALUES (?, ?)')
    .run(sessionId, prompt);
  const questionId = Number(info.lastInsertRowid);

  if (activate) {
    db.prepare('UPDATE sessions SET active_question_id = ? WHERE id = ?').run(
      questionId,
      sessionId
    );
    db.prepare('UPDATE complaints SET is_highlighted = 0 WHERE session_id = ?').run(
      sessionId
    );
    io.to(`display:${session.slug}`).emit('display:complaint:highlighted', {
      complaint: null,
    });
  }

  const state = broadcastQuestionChange(sessionId);
  const createdQuestion =
    state?.questions.find((q) => q.id === questionId) || getQuestionById(questionId);

  return res.status(201).json({
    question: createdQuestion,
    session: state?.sessionPayload,
    questions: state?.questions || [],
  });
});

app.patch('/api/admin/sessions/:id/active-question', requireAdmin, (req, res) => {
  const sessionId = Number(req.params.id);
  const session = getSessionById(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }

  const rawId = req.body?.question_id;
  let nextQuestionId = null;

  if (rawId !== null && rawId !== undefined && rawId !== '') {
    const q = getQuestionById(Number(rawId));
    if (!q || q.session_id !== sessionId) {
      return res.status(404).json({ error: 'Pertanyaan tidak ditemukan dalam sesi ini.' });
    }
    nextQuestionId = q.id;
  }

  db.prepare('UPDATE sessions SET active_question_id = ? WHERE id = ?').run(
    nextQuestionId,
    sessionId
  );
  db.prepare('UPDATE complaints SET is_highlighted = 0 WHERE session_id = ?').run(
    sessionId
  );
  io.to(`display:${session.slug}`).emit('display:complaint:highlighted', {
    complaint: null,
  });

  const state = broadcastQuestionChange(sessionId);
  return res.json({
    session: state?.sessionPayload,
    questions: state?.questions || [],
  });
});

app.delete('/api/admin/questions/:id', requireAdmin, (req, res) => {
  const questionId = Number(req.params.id);
  const existingQ = getQuestionById(questionId);
  if (!existingQ) {
    return res.status(404).json({ error: 'Pertanyaan tidak ditemukan.' });
  }

  const session = getSessionById(existingQ.session_id);
  if (req.query.deleteAnswers === '1') {
    db.prepare('DELETE FROM complaints WHERE question_id = ?').run(questionId);
  }
  db.prepare('DELETE FROM session_questions WHERE id = ?').run(questionId);

  const state = session ? broadcastQuestionChange(session.id) : null;
  return res.json({
    ok: true,
    session: state?.sessionPayload,
    questions: state?.questions || [],
  });
});

app.patch('/api/admin/complaints/:id/visibility', requireAdmin, (req, res) => {
  const complaintId = Number(req.params.id);
  const nextStatus = String(req.body?.status || '').trim();
  if (!['published', 'hidden', 'pending'].includes(nextStatus)) {
    return res.status(400).json({ error: 'Status visibilitas tidak valid.' });
  }

  const existing = getAdminComplaintById(complaintId);
  if (!existing) {
    return res.status(404).json({ error: 'Keluhan tidak ditemukan.' });
  }
  const session = getSessionById(existing.session_id);

  if (nextStatus !== 'published') {
    db.prepare(
      'UPDATE complaints SET status = ?, is_highlighted = 0 WHERE id = ?'
    ).run(nextStatus, complaintId);
  } else {
    db.prepare('UPDATE complaints SET status = ? WHERE id = ?').run(
      nextStatus,
      complaintId
    );
  }

  const updatedPublic = getPublicComplaintById(complaintId);
  const updatedAdmin = getAdminComplaintById(complaintId);

  if (nextStatus === 'published') {
    io.to(`display:${session.slug}`).emit('display:complaint:new', updatedPublic);
  } else {
    io.to(`display:${session.slug}`).emit('display:complaint:removed', {
      id: complaintId,
    });
  }
  io.to(`admin:${session.slug}`).emit('admin:complaint:updated', updatedAdmin);

  return res.json({ complaint: updatedAdmin });
});

app.delete('/api/admin/complaints/:id', requireAdmin, (req, res) => {
  const complaintId = Number(req.params.id);
  const existing = getAdminComplaintById(complaintId);
  if (!existing) {
    return res.status(404).json({ error: 'Saran tidak ditemukan.' });
  }

  const session = getSessionById(existing.session_id);
  db.prepare('DELETE FROM complaints WHERE id = ?').run(complaintId);

  if (session) {
    io.to(`display:${session.slug}`).emit('display:complaint:removed', {
      id: complaintId,
    });
    if (existing.is_highlighted) {
      io.to(`display:${session.slug}`).emit('display:complaint:highlighted', {
        complaint: null,
      });
    }
    io.to(`admin:${session.slug}`).emit('admin:complaint:deleted', {
      id: complaintId,
      session_id: session.id,
    });
  }

  return res.json({ ok: true, id: complaintId });
});

app.patch('/api/admin/complaints/:id/highlight', requireAdmin, (req, res) => {
  const complaintId = Number(req.params.id);
  const highlighted = Boolean(req.body?.highlighted);

  const existing = getAdminComplaintById(complaintId);
  if (!existing) {
    return res.status(404).json({ error: 'Keluhan tidak ditemukan.' });
  }
  const session = getSessionById(existing.session_id);

  setComplaintHighlight(session.id, complaintId, highlighted);

  const updatedPublic = highlighted ? getPublicComplaintById(complaintId) : null;
  const updatedAdmin = getAdminComplaintById(complaintId);

  io.to(`display:${session.slug}`).emit('display:complaint:highlighted', {
    complaint: updatedPublic,
  });
  io.to(`admin:${session.slug}`).emit('admin:complaint:highlighted', {
    highlightedId: highlighted ? complaintId : null,
    complaint: updatedAdmin,
  });

  return res.json({ complaint: updatedAdmin });
});

app.patch('/api/admin/complaints/:id/followup', requireAdmin, (req, res) => {
  const complaintId = Number(req.params.id);
  const existing = getAdminComplaintById(complaintId);
  if (!existing) {
    return res.status(404).json({ error: 'Keluhan tidak ditemukan.' });
  }

  const followupStatus =
    req.body?.followup_status !== undefined
      ? String(req.body.followup_status).trim()
      : existing.followup_status;
  const internalNotes =
    req.body?.internal_notes !== undefined
      ? String(req.body.internal_notes).trim().slice(0, 2000)
      : existing.internal_notes;

  if (!['baru', 'diproses', 'selesai'].includes(followupStatus)) {
    return res.status(400).json({ error: 'Status tindak lanjut tidak valid.' });
  }

  db.prepare(
    `UPDATE complaint_identities
     SET followup_status = ?, internal_notes = ?, updated_at = datetime('now')
     WHERE complaint_id = ?`
  ).run(followupStatus, internalNotes, complaintId);

  const updatedAdmin = getAdminComplaintById(complaintId);
  const session = getSessionById(existing.session_id);

  // Perubahan tindak lanjut internal HANYA dikirim ke admin, tidak pernah ke layar publik
  io.to(`admin:${session.slug}`).emit('admin:complaint:updated', updatedAdmin);

  return res.json({ complaint: updatedAdmin });
});

app.delete('/api/admin/complaints/:id', requireAdmin, (req, res) => {
  const complaintId = Number(req.params.id);
  const existing = getAdminComplaintById(complaintId);
  if (!existing) {
    return res.status(404).json({ error: 'Saran tidak ditemukan.' });
  }

  const session = getSessionById(existing.session_id);
  db.prepare('DELETE FROM complaints WHERE id = ?').run(complaintId);

  if (session) {
    io.to(`display:${session.slug}`).emit('display:complaint:removed', {
      id: complaintId,
    });
    if (existing.is_highlighted) {
      io.to(`display:${session.slug}`).emit('display:complaint:highlighted', {
        complaint: null,
      });
    }
    io.to(`admin:${session.slug}`).emit('admin:complaint:deleted', {
      id: complaintId,
      session_id: session.id,
    });
  }

  return res.json({ ok: true, id: complaintId });
});

app.get('/api/admin/sessions/:id/export.csv', requireAdmin, (req, res) => {
  const sessionId = Number(req.params.id);
  const session = getSessionById(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }

  const questions = listSessionQuestions(session.id);
  const questionOrderMap = new Map(
    questions.map((q) => [q.id, `P${q.order_number}: ${q.prompt}`])
  );

  const rows = listAdminComplaints(session.id);
  const headers = [
    'ID',
    'Waktu Masuk (UTC)',
    'Pertanyaan / Topik',
    'Isi Jawaban / Masukan',
    'Status Layar',
    'Nama Pelapor (Internal)',
    'Divisi',
    'Status Tindak Lanjut',
    'Catatan Internal',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    const questionLabel = row.question_id
      ? questionOrderMap.get(row.question_id) || row.question_prompt || `Pertanyaan #${row.question_id}`
      : 'Masukan Umum';
    lines.push(
      [
        row.id,
        row.created_at,
        questionLabel,
        row.content,
        row.status,
        row.reporter_name,
        row.department,
        row.followup_status,
        row.internal_notes,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // Tambahkan UTF-8 BOM agar Microsoft Excel membaca karakter dengan rapi
  const csvContent = '\uFEFF' + lines.join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="keluhan-${session.slug}.csv"`
  );
  return res.send(csvContent);
});

// ---------- SOCKET.IO REAL-TIME ----------

io.on('connection', (socket) => {
  socket.on('join:display', (slug) => {
    if (typeof slug !== 'string' || !slug) return;
    const session = getSessionBySlug(slug);
    if (!session) return;
    socket.join(`display:${session.slug}`);
  });

  socket.on('join:participant', (slug) => {
    if (typeof slug !== 'string' || !slug) return;
    const session = getSessionBySlug(slug);
    if (!session) return;
    socket.join(`participant:${session.slug}`);
  });

  socket.on('join:admin', (slug, ack) => {
    const admin = getAdminFromCookieHeader(socket.handshake.headers.cookie);
    if (!admin) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized' });
      return;
    }
    if (typeof slug !== 'string' || !slug) return;
    const session = getSessionBySlug(slug);
    if (!session) return;

    // Keluar dari room admin sesi sebelumnya jika admin berpindah sesi
    for (const room of socket.rooms) {
      if (room.startsWith('admin:')) {
        socket.leave(room);
      }
    }
    socket.join(`admin:${session.slug}`);
    if (typeof ack === 'function') ack({ ok: true });
  });
});

// ---------- START SERVER ----------

server.listen(PORT, '0.0.0.0', () => {
  const lanIps = getLanIPv4Addresses();
  console.log('\n==============================================================');
  console.log('  SuaraRapat — Web Keluhan Anonim Real-Time (Self-Hosted)');
  console.log('==============================================================');
  console.log(`  Lokal          : http://localhost:${PORT}`);
  if (lanIps.length > 0) {
    console.log(`  Jaringan LAN   : http://${lanIps[0].address}:${PORT}  (untuk QR peserta)`);
  }
  console.log(`  Layar Proyektor: http://localhost:${PORT}/display/general-meeting`);
  console.log(`  Dashboard Admin: http://localhost:${PORT}/admin`);
  console.log('==============================================================\n');
});
