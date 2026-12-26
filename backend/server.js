require('dotenv').config();
const express = require('express'), cors = require('cors'), multer = require('multer');
const jwt = require('jsonwebtoken'), bcrypt = require('bcryptjs'), path = require('path'), fs = require('fs'), os = require('os');
const { MongoClient, ObjectId, GridFSBucket } = require('mongodb');
const E = process.env, PORT = E.PORT || 5000, MAX_MB = Number(E.MAX_UPLOAD_MB) || 100;
const TYPES = ['notes', 'textbooks', 'papers', 'projects', 'programs', 'ppts'];
const LABEL = { notes: 'notes', textbooks: 'text book', papers: 'question paper', projects: 'project', programs: 'program', ppts: 'PPT' };
for (const k of ['MONGODB_URI', 'JWT_SECRET', 'TEACHER_EMAIL', 'TEACHER_PASSWORD']) if (!E[k]) { console.error(`Missing ${k} in .env`); process.exit(1); }

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: E.FRONTEND_ORIGIN ? E.FRONTEND_ORIGIN.split(',').map(s => s.trim()) : true }));
app.use(express.json({ limit: '200kb' }));
const upload = multer({ dest: os.tmpdir(), limits: { fileSize: MAX_MB * 1024 * 1024 } });   // temp file, then streamed to MongoDB
const OK_EXT = /\.(pdf|docx?|pptx?|xlsx?|txt|zip|rar|7z|png|jpe?g|csv|mp4|c|cpp|h|java|py|js|html|css|sql|ipynb)$/i;
const teacherHash = bcrypt.hashSync(E.TEACHER_PASSWORD, 10);
let db, bucket;

const wrap = f => (q, s, n) => f(q, s, n).catch(n);
const fail = (m, c = 400) => { const e = new Error(m); e.status = c; throw e; };
const clean = (v, n) => String(v || '').trim().slice(0, n);
const oid = v => { try { return new ObjectId(String(v)); } catch { return null; } };
const auth = (q, s, n) => { try { jwt.verify((q.headers.authorization || '').slice(7), E.JWT_SECRET); n(); } catch { s.status(401).json({ error: 'auth' }); } };
const rm = (q, s) => { if (q.file) s.on('finish', () => fs.unlink(q.file.path, () => {})); };

/* ---------- SMS via TextBee (your Android phone). No key set = demo mode: texts print in the console ---------- */
const TB = E.TEXTBEE_API_KEY, TB_URL = (E.TEXTBEE_BASE_URL || 'https://api.textbee.dev/api/v1').replace(/\/$/, ''), CC = E.DEFAULT_COUNTRY_CODE || '+91';
const PUBLIC = E.PUBLIC_URL || (E.FRONTEND_ORIGIN || '').split(',')[0].trim(), WHO = E.FACULTY_NAME || 'Faculty';
const norm = p => { p = String(p || '').replace(/[\s-]/g, ''); if (/^\d{10}$/.test(p)) p = CC + p; return /^\+\d{10,14}$/.test(p) ? p : null; };
const short = (s, n) => s.length > n ? s.slice(0, n - 3) + '...' : s;
async function sendBatch(phones, body) {
  if (!TB) { phones.forEach(p => console.log(`[SMS demo] ${p}: ${body}`)); return; }
  const url = E.TEXTBEE_DEVICE_ID ? `${TB_URL}/gateway/devices/${E.TEXTBEE_DEVICE_ID}/send-sms` : `${TB_URL}/gateway/send-sms`;
  const r = await fetch(url, { method: 'POST', headers: { 'x-api-key': TB, 'Content-Type': 'application/json' }, body: JSON.stringify({ recipients: phones, message: body }) });
  if (!r.ok) throw new Error(`TextBee error ${r.status}: ${(await r.text()).slice(0, 150)}`);
}
async function notify(body, semester) {   // students of that semester, plus students who chose "all semesters"
  const f = { subscribed: true }; if (semester) f.$or = [{ semester }, { semester: null }];
  const list = await db.collection('students').find(f).toArray(); let sent = 0, failed = 0;
  for (let i = 0; i < list.length; i += 20) {
    const part = list.slice(i, i + 20).map(s => s.phone);
    try { await sendBatch(part, body); sent += part.length; } catch (e) { failed += part.length; console.error('SMS batch failed:', e.message); }
    if (TB && i + 20 < list.length) await new Promise(r => setTimeout(r, 2000));   // be gentle with the phone
  }
  await db.collection('smslogs').insertOne({ body, semester: semester || null, recipients: list.length, sent, failed, demo: !TB, at: new Date() });
}
const notifyBg = (body, sem) => notify(body, sem).catch(e => console.error('SMS failed:', e.message));
const hits = new Map();
const limited = ip => { const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 3600e3); a.push(now); hits.set(ip, a); return a.length > 10; };
async function addStudent(q, s) {
  const name = clean(q.body.name, 60), phone = norm(q.body.phone), sem = parseInt(q.body.semester, 10);
  if (!name || !phone) fail('Enter a name and a valid mobile number');
  await db.collection('students').updateOne({ phone }, { $set: { name, semester: sem >= 1 && sem <= 8 ? sem : null, subscribed: true }, $setOnInsert: { joinedAt: new Date() } }, { upsert: true });
  s.json({ ok: true });
}

/* ---------- Public (read) ---------- */
app.get('/api/info', (q, s) => s.json({ faculty: E.FACULTY_NAME || 'Faculty', dept: E.DEPARTMENT || 'Department of Computer Science and Engineering',
  college: E.COLLEGE_NAME || 'Government Engineering College, Karwar', maxMb: MAX_MB }));

app.get('/api/stats', wrap(async (q, s) => {
  const [courses, g] = await Promise.all([db.collection('courses').countDocuments(), db.collection('materials').aggregate([{ $group: { _id: '$type', n: { $sum: 1 } } }]).toArray()]);
  s.json({ courses, byType: Object.fromEntries(g.map(x => [x._id, x.n])), total: g.reduce((a, x) => a + x.n, 0) });
}));

async function withCounts(list) {
  const agg = await db.collection('materials').aggregate([{ $group: { _id: { c: '$courseId', t: '$type' }, n: { $sum: 1 } } }]).toArray(), counts = {};
  agg.forEach(x => { (counts[x._id.c] ||= {})[x._id.t] = x.n; });
  return list.map(c => ({ ...c, counts: counts[c._id] || {} }));
}
app.get('/api/courses', wrap(async (q, s) => s.json(await withCounts(await db.collection('courses').find().sort({ semester: 1, code: 1 }).toArray()))));
app.get('/api/courses/:id', wrap(async (q, s) => {
  const id = oid(q.params.id), c = id && await db.collection('courses').findOne({ _id: id }); if (!c) return s.sendStatus(404);
  s.json((await withCounts([c]))[0]);
}));

app.get('/api/materials', wrap(async (q, s) => {
  const f = {}; if (TYPES.includes(q.query.type)) f.type = q.query.type;
  if (q.query.course) { const c = oid(q.query.course); if (c) f.courseId = c; }
  if (q.query.q) { const r = new RegExp(String(q.query.q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); f.$or = [{ title: r }, { description: r }, { author: r }]; }
  const limit = Math.min(500, Number(q.query.limit) || 500);
  s.json(await db.collection('materials').find(f).sort({ createdAt: -1 }).limit(limit).toArray());
}));

app.get('/api/files/:id', wrap(async (q, s) => {
  const id = oid(q.params.id), f = id && await db.collection('fs.files').findOne({ _id: id }); if (!f) return s.sendStatus(404);
  const type = f.metadata?.type || 'application/octet-stream', inline = q.query.inline && /^(application\/pdf|image\/)/.test(type);
  s.set({ 'Content-Type': type, 'Content-Length': f.length, 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.filename)}` });
  bucket.openDownloadStream(id).pipe(s);
}));

/* ---------- Faculty login ---------- */
let fails = 0, lock = 0;
app.post('/api/auth/login', (q, s) => {
  if (Date.now() < lock) return s.status(429).json({ error: 'Too many tries. Wait a minute.' });
  const { email, password } = q.body || {};
  if (String(email).toLowerCase() === E.TEACHER_EMAIL.toLowerCase() && bcrypt.compareSync(String(password), teacherHash)) {
    fails = 0; return s.json({ token: jwt.sign({ r: 'faculty' }, E.JWT_SECRET, { expiresIn: '8h' }) });
  }
  if (++fails >= 5) { lock = Date.now() + 60000; fails = 0; }
  s.status(401).json({ error: 'Wrong email or password' });
});

/* ---------- Students and SMS (faculty only, except sign-up) ---------- */
app.post('/api/students', wrap(async (q, s) => { if (limited(q.ip)) fail('Too many sign-ups. Try again later.', 429); await addStudent(q, s); }));
app.get('/api/admin/summary', auth, wrap(async (q, s) => {
  const c = n => db.collection(n);
  s.json({ students: await c('students').find().sort({ joinedAt: -1 }).toArray(), logs: await c('smslogs').find().sort({ at: -1 }).limit(15).toArray(), sms: TB ? 'textbee' : 'demo' });
}));
app.post('/api/admin/students', auth, wrap(addStudent));
app.delete('/api/admin/students/:id', auth, wrap(async (q, s) => { await db.collection('students').deleteOne({ _id: oid(q.params.id) }); s.json({ ok: true }); }));
app.post('/api/admin/sms', auth, wrap(async (q, s) => {
  const msg = clean(q.body.message, 300), sem = parseInt(q.body.semester, 10) || null;
  if (!msg) fail('Write a message'); notifyBg(`${WHO}: ${msg}`, sem); s.json({ ok: true });
}));

/* ---------- Courses: Create, Update, Delete ---------- */
function courseDoc(b) {
  const code = clean(b.code, 20).toUpperCase(), title = clean(b.title, 140), sem = parseInt(b.semester, 10);
  if (!code || !title || !(sem >= 1 && sem <= 8)) fail('Course code, title and a semester (1 to 8) are required');
  return { code, title, semester: sem, credits: Math.min(10, Math.max(0, Number(b.credits) || 0)), scheme: clean(b.scheme, 20),
    description: clean(b.description, 600), syllabus: clean(b.syllabus, 5000) };
}
app.post('/api/courses', auth, wrap(async (q, s) => {
  const d = { ...courseDoc(q.body), createdAt: new Date() }; d._id = (await db.collection('courses').insertOne(d)).insertedId;
  if (q.body.notify === 'true') notifyBg(`${WHO}: new course ${d.code} ${short(d.title, 60)} (semester ${d.semester}). ${PUBLIC}`, d.semester);
  s.json(d);
}));
app.put('/api/courses/:id', auth, wrap(async (q, s) => {
  const id = oid(q.params.id), d = courseDoc(q.body), r = id && await db.collection('courses').updateOne({ _id: id }, { $set: { ...d, updatedAt: new Date() } });
  if (!r || !r.matchedCount) return s.sendStatus(404); s.json({ ok: true });
}));
app.delete('/api/courses/:id', auth, wrap(async (q, s) => {   // also removes the course's materials and files
  const id = oid(q.params.id); if (!id) return s.sendStatus(404);
  const mats = await db.collection('materials').find({ courseId: id }).toArray();
  for (const m of mats) if (m.fileId) await bucket.delete(m.fileId).catch(() => {});
  await db.collection('materials').deleteMany({ courseId: id }); await db.collection('courses').deleteOne({ _id: id });
  s.json({ ok: true, removedMaterials: mats.length });
}));

/* ---------- Materials: Create, Update, Delete ---------- */
async function matFields(b) {
  const type = b.type, courseId = oid(b.courseId), title = clean(b.title, 140), link = clean(b.link, 400);
  if (!TYPES.includes(type)) fail('Choose a category');
  if (!courseId || !(await db.collection('courses').findOne({ _id: courseId }))) fail('Choose a course');
  if (!title) fail('Title is required');
  if (link && !/^https?:\/\//.test(link)) fail('Link must start with http:// or https://');
  return { courseId, type, title, link, description: clean(b.description, 600), author: clean(b.author, 80), year: clean(b.year, 9),
    language: clean(b.language, 20), code: String(b.code || '').slice(0, 30000) };
}
function storeFile(file) {
  if (!OK_EXT.test(file.originalname)) fail('This file type is not allowed');
  const fileName = path.basename(file.originalname);
  return new Promise((ok, no) => {
    const u = bucket.openUploadStream(fileName, { metadata: { type: file.mimetype } });
    u.on('error', no).on('finish', () => ok({ fileId: u.id, fileName, size: file.size }));
    fs.createReadStream(file.path).on('error', no).pipe(u);
  });
}
const needSomething = m => { if (!m.fileId && !m.link && !m.code) fail('Attach a file, add a link, or paste code (for programs)'); };

app.post('/api/materials', auth, upload.single('file'), wrap(async (q, s) => {
  rm(q, s); const d = await matFields(q.body), f = q.file ? await storeFile(q.file) : {};
  const doc = { fileId: null, fileName: null, size: 0, ...d, ...f, createdAt: new Date() }; needSomething(doc);
  doc._id = (await db.collection('materials').insertOne(doc)).insertedId;
  if (q.body.notify === 'true') { const c = await db.collection('courses').findOne({ _id: doc.courseId }); notifyBg(`${WHO}: new ${LABEL[doc.type]} "${short(doc.title, 60)}" for ${c.code}. ${PUBLIC}`, c.semester); }
  s.json(doc);
}));
app.put('/api/materials/:id', auth, upload.single('file'), wrap(async (q, s) => {
  rm(q, s); const id = oid(q.params.id), col = db.collection('materials'), old = id && await col.findOne({ _id: id }); if (!old) return s.sendStatus(404);
  const d = await matFields(q.body), f = q.file ? await storeFile(q.file) : {}; needSomething({ ...old, ...d, ...f });
  if (f.fileId && old.fileId) await bucket.delete(old.fileId).catch(() => {});
  await col.updateOne({ _id: id }, { $set: { ...d, ...f, updatedAt: new Date() } }); s.json({ ok: true });
}));
app.delete('/api/materials/:id', auth, wrap(async (q, s) => {
  const id = oid(q.params.id), col = db.collection('materials'), m = id && await col.findOne({ _id: id }); if (!m) return s.sendStatus(404);
  if (m.fileId) await bucket.delete(m.fileId).catch(() => {});
  await col.deleteOne({ _id: id }); s.json({ ok: true });
}));

app.use((err, q, s, n) => {
  console.error(err.message);
  if (err.code === 11000) return s.status(409).json({ error: 'A course with this code already exists' });
  if (err.code === 'LIMIT_FILE_SIZE') return s.status(413).json({ error: `File is over ${MAX_MB} MB` });
  s.status(err.status || 500).json({ error: err.status ? err.message : 'Server error' });
});

MongoClient.connect(E.MONGODB_URI).then(async c => {
  db = c.db(); bucket = new GridFSBucket(db);
  await db.collection('courses').createIndex({ code: 1 }, { unique: true });
  await db.collection('students').createIndex({ phone: 1 }, { unique: true });
  await db.collection('materials').createIndex({ courseId: 1, type: 1 });
  app.listen(PORT, () => console.log(`Faculty portal API running on port ${PORT}${TB ? ' (SMS via TextBee)' : ' (SMS demo mode)'}`));
}).catch(e => { console.error('MongoDB connection failed:', e.message); process.exit(1); });
