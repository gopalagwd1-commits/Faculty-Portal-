const app = $('#app'); let courses = [], info = {}, stats = {}, CM = {};
const KEYS = Object.keys(TYPES);

function matCard(m, showCourse = true) {
  const c = CM[m.courseId], href = m.fileId ? `${API}/api/files/${m.fileId}` : m.link, isPdf = /\.pdf$/i.test(m.fileName || '');
  const bits = [m.author && 'by ' + esc(m.author), m.year && esc(m.year), m.language && esc(m.language), m.size ? fmtSize(m.size) : '', fmtDate(m.createdAt)].filter(Boolean);
  return `<article class="mat t-${m.type}"><div class="ext">${esc(ABBR[m.type])}</div><div class="body"><h3>${esc(m.title)}</h3>
    <div class="meta">${showCourse && c ? `<a class="chip" href="#/course/${c._id}/${m.type}">${esc(c.code)}</a>` : ''}${bits.map(b => `<span>${b}</span>`).join('')}</div>
    ${m.description ? `<p>${esc(m.description)}</p>` : ''}
    ${m.code ? `<details><summary>View code</summary><button class="btn small ghost" data-copy="c${m._id}" type="button">Copy code</button><pre id="c${m._id}"><code>${esc(m.code)}</code></pre></details>` : ''}</div>
    <div class="acts">${m.fileId ? `${isPdf ? `<a class="btn small ghost" target="_blank" rel="noopener" href="${href}?inline=1">View</a>` : ''}<a class="btn small" href="${href}" download>Download</a>`
      : m.link ? `<a class="btn small" target="_blank" rel="noopener" href="${esc(m.link)}">Open link</a>` : ''}</div></article>`;
}
function courseCard(c) {
  const pills = KEYS.filter(k => c.counts[k]).map(k => `<span class="cnt t-${k}" title="${TYPES[k]}">${esc(ABBR[k])} ${c.counts[k]}</span>`).join('') || '<span class="note">No material yet</span>';
  return `<a class="course" href="#/course/${c._id}"><span class="sem">Sem ${c.semester}</span><span class="code">${esc(c.code)}</span><h3>${esc(c.title)}</h3>
    <p class="meta"><span>${c.credits} credits</span>${c.scheme ? `<span>Scheme ${esc(c.scheme)}</span>` : ''}</p><div class="pills">${pills}</div></a>`;
}
const empty = t => `<p class="note empty">${t}</p>`;

async function home() {
  const latest = await api('/api/materials?limit=8');
  app.innerHTML = `<h2>Study material by category</h2><div class="tiles">${KEYS.map(k => `<a class="tile t-${k}" href="#/${k}"><span class="ico">${esc(ABBR[k])}</span><b>${stats.byType?.[k] || 0}</b><span>${TYPES[k]}</span></a>`).join('')}</div>
    <h2>Latest uploads</h2><div class="grid">${latest.map(m => matCard(m)).join('') || empty('Nothing uploaded yet.')}</div>`;
}
function coursesView() {
  app.innerHTML = `<h2>All courses</h2><div class="toolbar"><input id="cq" type="search" placeholder="Search by code or title" aria-label="Search courses">
    <select id="sem" aria-label="Semester"><option value="">All semesters</option>${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}">Semester ${n}</option>`).join('')}</select></div><div id="cg" class="cgrid"></div>`;
  const draw = () => {
    const q = $('#cq').value.toLowerCase(), s = $('#sem').value;
    const list = courses.filter(c => (!s || c.semester == s) && (c.code + ' ' + c.title).toLowerCase().includes(q));
    $('#cg').innerHTML = list.map(courseCard).join('') || empty('No courses found.');
  };
  $('#cq').oninput = draw; $('#sem').onchange = draw; draw();
}
async function courseView(id, type) {
  const c = CM[id]; if (!c) { app.innerHTML = empty('Course not found.'); return; }
  const t = TYPES[type] ? type : (KEYS.find(k => c.counts[k]) || 'notes');
  const list = await api(`/api/materials?course=${id}&type=${t}`);
  app.innerHTML = `<a class="back" href="#/courses">All courses</a><div class="chead"><span class="code">${esc(c.code)}</span><h2>${esc(c.title)}</h2>
    <p class="meta"><span>Semester ${c.semester}</span><span>${c.credits} credits</span>${c.scheme ? `<span>Scheme ${esc(c.scheme)}</span>` : ''}</p>
    ${c.description ? `<p>${esc(c.description)}</p>` : ''}${c.syllabus ? `<details class="syl"><summary>Syllabus</summary><pre>${esc(c.syllabus)}</pre></details>` : ''}</div>
    <div class="tabs" role="tablist">${KEYS.map(k => `<a role="tab" aria-selected="${k === t}" class="t-${k}" href="#/course/${id}/${k}">${TYPES[k]} <small>${c.counts[k] || 0}</small></a>`).join('')}</div>
    <div class="grid">${list.map(m => matCard(m, false)).join('') || empty(`No ${TYPES[t].toLowerCase()} uploaded for this course yet.`)}</div>`;
}
async function typeView(t) {
  const list = await api('/api/materials?type=' + t);
  app.innerHTML = `<h2 class="t-${t} hd">${TYPES[t]}</h2><div class="toolbar"><input id="mq" type="search" placeholder="Search ${TYPES[t].toLowerCase()}" aria-label="Search">
    <select id="mc" aria-label="Course"><option value="">All courses</option>${courses.map(c => `<option value="${c._id}">${esc(c.code)} · ${esc(c.title)}</option>`).join('')}</select></div><div id="ml" class="grid"></div>`;
  const draw = () => {
    const q = $('#mq').value.toLowerCase(), cid = $('#mc').value;
    const r = list.filter(m => (!cid || m.courseId === cid) && (m.title + ' ' + m.description + ' ' + m.author).toLowerCase().includes(q));
    $('#ml').innerHTML = r.map(m => matCard(m)).join('') || empty(`No ${TYPES[t].toLowerCase()} found.`);
  };
  $('#mq').oninput = draw; $('#mc').onchange = draw; draw();
}

async function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/'), r = p[0] || 'home';
  document.querySelectorAll('#menu a[data-r]').forEach(a => a.classList.toggle('on', a.dataset.r === r || (r === 'course' && a.dataset.r === 'courses')));
  $('#hero').hidden = r !== 'home'; $('#menu').classList.remove('open'); $('#burger').setAttribute('aria-expanded', 'false'); scrollTo(0, 0);
  try { if (r === 'home') await home(); else if (r === 'courses') coursesView(); else if (r === 'course') await courseView(p[1], p[2]); else if (TYPES[r]) await typeView(r); else app.innerHTML = empty('Page not found.'); }
  catch (e) { app.innerHTML = `<p class="note err">${esc(e.message)}</p>`; }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  navigator.clipboard.writeText($('#' + b.dataset.copy).textContent).then(() => { b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy code', 1500); });
});
$('#burger').onclick = () => { const o = $('#menu').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', o); };
addEventListener('hashchange', route);

Promise.all([api('/api/info'), api('/api/stats'), api('/api/courses')]).then(([i, s, c]) => {
  info = i; stats = s; courses = c; CM = Object.fromEntries(c.map(x => [x._id, x]));
  document.title = `${i.faculty} | ${i.dept}`; $('#college').textContent = `${i.dept}, ${i.college}`;
  $('#heroP').textContent = `Courses, notes, text books, question papers, projects, programs and presentations by ${i.faculty}.`;
  $('#foot').textContent = `© ${new Date().getFullYear()} ${i.faculty}. ${i.dept}, ${i.college}.`;
  $('#stats').innerHTML = [[s.courses, 'courses'], [s.total, 'study materials'], [s.byType.programs || 0, 'programs']].map(([n, l]) => `<div><b>0</b><span>${l}</span></div>`).join('');
  document.querySelectorAll('#stats b').forEach((el, k) => countUp(el, [s.courses, s.total, s.byType.programs || 0][k]));
  route();
}).catch(() => { app.innerHTML = '<p class="note err">Could not reach the server. Please try again in a minute.</p>'; });

['#heroSms', '#menuSms'].forEach(s => $(s).addEventListener('click', e => { e.preventDefault(); $('#menu').classList.remove('open'); $('#joinbox').scrollIntoView({ behavior: 'smooth' }); }));
$('#join').addEventListener('submit', async e => {
  e.preventDefault(); const b = e.submitter, msg = $('#joinMsg'); b.disabled = true; msg.className = 'note'; msg.textContent = 'Saving…';
  try { await api('/api/students', { method: 'POST', json: { name: $('#jn').value, phone: $('#jp').value, semester: $('#js').value } }); msg.className = 'note ok'; msg.textContent = 'You are in. You will get an SMS when new material is published.'; e.target.reset(); }
  catch (err) { msg.className = 'note err'; msg.textContent = err.message; }
  b.disabled = false;
});
