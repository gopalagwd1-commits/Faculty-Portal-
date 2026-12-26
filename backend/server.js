require('dotenv').config();
const express = require('express'), cors = require('cors'), multer = require('multer');
const jwt = require('jsonwebtoken'), bcrypt = require('bcryptjs'), path = require('path'), fs = require('fs'), os = require('os');
const { MongoClient, ObjectId, GridFSBucket } = require('mongodb');
const E = process.env, PORT = E.PORT || 5000, MAX_MB = Number(E.MAX_UPLOAD_MB) || 100;
const TYPES = ['notes', 'textbooks', 'papers', 'projects', 'programs', 'ppts'];
for (const k of ['MONGODB_URI', 'JWT_SECRET', 'TEACHER_EMAIL', 'TEACHER_PASSWORD']) if (!E[k]) { console.error(`Missing ${k} in .env`); process.exit(1); }

const app = express();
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

/* ---------- Courses: Create, Update, Delete ---------- */
function courseDoc(b) {
  const code = clean(b.code, 20).toUpperCase(), title = clean(b.title, 140), sem = parseInt(b.semester, 10);
  if (!code || !title || !(sem >= 1 && sem <= 8)) fail('Course code, title and a semester (1 to 8) are required');
  return { code, title, semester: sem, credits: Math.min(10, Math.max(0, Number(b.credits) || 0)), scheme: clean(b.scheme, 20),
    description: clean(b.description, 600), syllabus: clean(b.syllabus, 5000) };
}
app.post('/api/courses', auth, wrap(async (q, s) => {
  const d = { ...courseDoc(q.body), createdAt: new Date() }; d._id = (await db.collection('courses').insertOne(d)).insertedId; s.json(d);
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
  doc._id = (await db.collection('materials').insertOne(doc)).insertedId; s.json(doc);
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
  await db.collection('materials').createIndex({ courseId: 1, type: 1 });
  app.listen(PORT, () => console.log(`Faculty portal API running on port ${PORT}`));
}).catch(e => { console.error('MongoDB connection failed:', e.message); process.exit(1); });
