// Coastal hero: layered sea waves with code symbols drifting up like bubbles. Move the mouse to push them; click to send a ripple.
(() => {
  const c = $('#bg'), g = c.getContext('2d'), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SYM = ['{ }', '</>', '01', '#', '( )', '=>', '&&', '[ ]', 'int', 'if', 'for', '0x', ';', '++'];
  let W, H, G = [], ripples = [], m = { x: -999, y: -999 }, t = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);
  function size() {
    const r = devicePixelRatio || 1; W = c.clientWidth; H = c.clientHeight; c.width = W * r; c.height = H * r; g.setTransform(r, 0, 0, r, 0, 0);
    G = Array.from({ length: Math.min(40, Math.floor(W / 28)) }, () => ({ x: rnd(0, W), y: rnd(0, H), s: rnd(13, 30), v: rnd(.25, .8), a: rnd(.15, .5), t: SYM[Math.floor(Math.random() * SYM.length)], ph: rnd(0, 6) }));
  }
  addEventListener('resize', size); size();
  const hero = c.parentElement;
  hero.addEventListener('mousemove', e => { const b = c.getBoundingClientRect(); m.x = e.clientX - b.left; m.y = e.clientY - b.top; });
  hero.addEventListener('mouseleave', () => m = { x: -999, y: -999 });
  hero.addEventListener('click', e => { const b = c.getBoundingClientRect(); ripples.push({ x: e.clientX - b.left, y: e.clientY - b.top, r: 0 }); });
  const layers = [['rgba(30,165,160,.28)', 0, 26, .9, .012], ['rgba(20,125,140,.35)', 14, 22, 1.3, .016], ['rgba(11,59,74,.6)', 30, 18, 1.7, .02], ['rgba(7,36,48,.9)', 48, 14, 2.1, .026]];
  (function frame() {
    if (hero.hidden) return requestAnimationFrame(frame);
    if (c.clientWidth !== W || c.clientHeight !== H) size();
    t += reduce ? 0 : .02; g.clearRect(0, 0, W, H);
    g.textAlign = 'center';
    G.forEach(p => {
      if (!reduce) p.y -= p.v; if (p.y < -30) { p.y = H + 20; p.x = rnd(0, W); }
      const dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy), near = d < 130;
      if (near && !reduce) { p.x += dx / d * 2; p.y += dy / d * 2; }
      g.font = `600 ${p.s}px 'JetBrains Mono',monospace`;
      g.fillStyle = near ? `rgba(217,98,43,${.9})` : `rgba(180,235,235,${p.a})`;
      g.fillText(p.t, p.x + Math.sin(t + p.ph) * 8, p.y);
    });
    layers.forEach(([col, off, amp, sp, f]) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) g.lineTo(x, H * .76 + off + Math.sin(x * f + t * sp) * amp + Math.sin(x * f * 2.3 - t) * amp * .3);
      g.lineTo(W, H); g.fill();
    });
    ripples.forEach(r => { r.r += 6; g.strokeStyle = `rgba(217,98,43,${Math.max(0, .8 - r.r / 420)})`; g.lineWidth = 3; g.beginPath(); g.arc(r.x, r.y, r.r, 0, 7); g.stroke(); });
    ripples = ripples.filter(r => r.r < 420);
    requestAnimationFrame(frame);
  })();
})();
