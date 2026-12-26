let courses = [], mats = [];
const token = () => sessionStorage.getItem('ft');
const view = () => { $('#login').hidden = !!token(); $('#dash').hidden = !token(); $('#out').hidden = !token(); if (token()) load(); };

$('#login').addEventListener('submit', async e => {
  e.preventDefault();
  try { const j = await api('/api/auth/login', { method: 'POST', json: { email: $('#em').value, password: $('#pw').value } }); sessionStorage.setItem('ft', j.token); $('#pw').value = ''; $('#loginMsg').textContent = ''; view(); }
  catch (err) { $('#loginMsg').textContent = err.message; }
});
$('#out').onclick = () => { sessionStorage.removeItem('ft'); view(); };

async function load() {
  try { [courses, mats] = await Promise.all([api('/api/courses'), api('/api/materials')]); render(); }
  catch (e) { toast(e.message, 'err'); }
}
const cname = id => { const c = courses.find(x => x._id === id); return c ? c.code : '?'; };
function render() {
  const opts = '<option value="">Choose course</option>' + courses.map(c => `<option value="${c._id}">${esc(c.code)} · ${esc(c.title)}</option>`).join('');
  const cur = $('#mCourse').value; $('#mCourse').innerHTML = opts; $('#mCourse').value = cur;
  const fc = $('#fCourse').value; $('#fCourse').innerHTML = '<option value="">All courses</option>' + courses.map(c => `<option value="${c._id}">${esc(c.code)}</option>`).join(''); $('#fCourse').value = fc;
  $('#cBody').innerHTML = courses.map(c => `<tr><td><b>${esc(c.code)}</b></td><td>${esc(c.title)}</td><td>${c.semester}</td><td>${c.credits}</td><td>${Object.values(c.counts).reduce((a, n) => a + n, 0)}</td>
    <td class="act"><button class="link" data-ec="${c._id}">Edit</button><button class="link del" data-dc="${c._id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="6" class="note">No courses yet.</td></tr>';
  const t = $('#fType').value, f = $('#fCourse').value;
  const list = mats.filter(m => (!t || m.type === t) && (!f || m.courseId === f));
  $('#mBody').innerHTML = list.map(m => `<tr><td>${esc(cname(m.courseId))}</td><td>${esc(TYPES[m.type])}</td><td>${esc(m.title)}</td><td>${m.fileName ? esc(m.fileName) : m.link ? 'Link' : 'Code'}</td>
    <td class="act"><button class="link" data-em="${m._id}">Edit</button><button class="link del" data-dm="${m._id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="5" class="note">Nothing here yet.</td></tr>';
}
['#fType', '#fCourse'].forEach(s => $(s).addEventListener('change', render));

/* ---- Course form: create or update ---- */
const cf = $('#cForm');
function resetCourse() { cf.reset(); cf.rid.value = ''; $('#cTitle').textContent = 'Add a course'; $('#cSave').textContent = 'Add course'; $('#cCancel').hidden = true; }
cf.addEventListener('submit', async e => {
  e.preventDefault(); const id = cf.rid.value, json = Object.fromEntries(new FormData(cf)); delete json.rid;
  try { await api(id ? '/api/courses/' + id : '/api/courses', { method: id ? 'PUT' : 'POST', auth: 1, json }); toast(id ? 'Course updated' : 'Course added'); resetCourse(); load(); }
  catch (err) { toast(err.message, 'err'); }
});
$('#cCancel').onclick = resetCourse;

/* ---- Material form: create or update ---- */
const mf = $('#mForm');
function typeFields() { const t = mf.type.value; $('#fAuthor').hidden = t !== 'textbooks'; $('#fYear').hidden = !['papers', 'textbooks'].includes(t); $('#fLang').hidden = t !== 'programs'; $('#fCode').hidden = t !== 'programs'; }
mf.type.addEventListener('change', typeFields);
function resetMat() { mf.reset(); mf.rid.value = ''; $('#mTitle').textContent = 'Add material'; $('#mSave').textContent = 'Upload'; $('#mCancel').hidden = true; $('#keepNote').hidden = true; typeFields(); }
mf.addEventListener('submit', e => {
  e.preventDefault(); const id = mf.rid.value, b = $('#mSave'), bar = mf.querySelector('progress'), fd = new FormData(mf); fd.delete('rid');
  b.disabled = true; bar.hidden = false; bar.value = 0;
  const x = new XMLHttpRequest(); x.open(id ? 'PUT' : 'POST', API + '/api/materials' + (id ? '/' + id : '')); x.setRequestHeader('Authorization', 'Bearer ' + token());
  x.upload.onprogress = ev => { if (ev.lengthComputable) bar.value = ev.loaded / ev.total * 100; };
  x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} b.disabled = false; bar.hidden = true;
    if (x.status < 300) { toast(id ? 'Material updated' : 'Material published'); resetMat(); load(); } else toast(j.error || 'Upload failed', 'err'); };
  x.onerror = () => { b.disabled = false; bar.hidden = true; toast('Could not reach the server', 'err'); }; x.send(fd);
});
$('#mCancel').onclick = resetMat;

/* ---- Edit and delete buttons ---- */
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return; const d = t.dataset;
  if (d.ec) { const c = courses.find(x => x._id === d.ec); for (const k of ['code', 'title', 'semester', 'credits', 'scheme', 'description', 'syllabus']) cf[k].value = c[k] ?? ''; cf.rid.value = c._id;
    $('#cTitle').textContent = 'Edit course'; $('#cSave').textContent = 'Save changes'; $('#cCancel').hidden = false; cf.scrollIntoView({ behavior: 'smooth' }); }
  if (d.em) { const m = mats.find(x => x._id === d.em); mf.courseId.value = m.courseId; mf.type.value = m.type; typeFields();
    for (const k of ['title', 'description', 'author', 'year', 'language', 'code', 'link']) mf[k].value = m[k] ?? ''; mf.rid.value = m._id;
    $('#mTitle').textContent = 'Edit material'; $('#mSave').textContent = 'Save changes'; $('#mCancel').hidden = false; $('#keepNote').hidden = !m.fileName; $('#keepNote').textContent = `Current file: ${m.fileName}. Choose a new file only to replace it.`; mf.scrollIntoView({ behavior: 'smooth' }); }
  if (d.dc) { const c = courses.find(x => x._id === d.dc); if (!confirm(`Delete ${c.code}? Its ${Object.values(c.counts).reduce((a, n) => a + n, 0)} materials and files will also be deleted.`)) return;
    try { await api('/api/courses/' + d.dc, { method: 'DELETE', auth: 1 }); toast('Course deleted'); load(); } catch (err) { toast(err.message, 'err'); } }
  if (d.dm) { if (!confirm('Delete this material and its file?')) return;
    try { await api('/api/materials/' + d.dm, { method: 'DELETE', auth: 1 }); toast('Material deleted'); load(); } catch (err) { toast(err.message, 'err'); } }
});
api('/api/info').then(i => { $('#maxMb').textContent = i.maxMb; }).catch(() => {});
typeFields(); view();
