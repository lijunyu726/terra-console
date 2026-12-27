// 公开展示包星空登录栏：沿用原版星空背景与光缝对开动效，支持「一键体验」直接进入与手输 demo / terra 进入。
// 绝不将输入口令写入 sessionStorage、localStorage、Cookie 或保留在已解锁 DOM 中。
import { DEMO_LOGIN, login } from './feed.js';

const SCRAMBLE = '0123456789.·abcdefx';

// 把 el 里的文字一位一位翻成 html 的文字（与生产 web/lock.js 保持一致）
export function flipTo(el, html, ms = 700) {
  el.innerHTML = html;
  const b = el.querySelector('b'), rest = [...el.children].filter(x => x !== b);
  if (!b || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const target = b.textContent, t0 = performance.now();
  for (const x of rest) x.style.opacity = '0';
  const tick = now => {
    const k = Math.min(1, (now - t0) / ms), fixed = Math.floor(k * target.length);
    b.textContent = target.slice(0, fixed) + [...target.slice(fixed)].map(c => c === ' ' ? c : SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0]).join('');
    if (k < 1) requestAnimationFrame(tick);
    else { b.innerHTML = html.match(/<b>([\s\S]*?)<\/b>/)?.[1] ?? target; for (const x of rest) { x.style.transition = 'opacity .5s'; x.style.opacity = ''; } }
  };
  requestAnimationFrame(tick);
}

const SPLIT_MS = 900;

export function createLock(form, status, { onOk, onVerified, targets }) {
  const vault = form.closest('.vault');
  const user = form.querySelector('[name=username]');
  const pass = form.querySelector('[name=password]');
  const go = form.querySelector('button[type=submit]');
  const quick = form.querySelector('[data-demo-quick]');
  const say = status.querySelector('span');
  const eye = form.querySelector('.eye');
  const goText = go ? go.textContent : '登录';
  const quickText = quick ? quick.textContent : '一键体验';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let busy = false;

  const set = (cls, text) => {
    status.className = 'lst ' + cls;
    say.textContent = text;
    status.hidden = !text;
  };

  function setBusy(on, label = '') {
    busy = on;
    form.classList.toggle('busy', on);
    if (go) go.disabled = on;
    if (quick) quick.disabled = on;
    if (eye) eye.disabled = on;
    if (on && label) {
      if (quick && label === '正在进入…') quick.textContent = label;
      else if (go) go.textContent = label;
    } else {
      if (go) go.textContent = goText;
      if (quick) quick.textContent = quickText;
    }
  }

  function reveal(on) {
    if (!pass || !eye) return;
    pass.type = on ? 'text' : 'password';
    eye.textContent = on ? '隐藏' : '显示';
    eye.setAttribute('aria-pressed', String(on));
    eye.setAttribute('aria-label', on ? '隐藏口令' : '显示口令');
  }

  if (eye && pass) {
    eye.addEventListener('click', () => {
      reveal(pass.type === 'password');
      pass.focus();
      pass.setSelectionRange(pass.value.length, pass.value.length);
    });
    eye.addEventListener('mousedown', e => e.preventDefault());
  }

  function shake() {
    form.classList.remove('no');
    void form.offsetWidth;
    form.classList.add('no');
  }

  function split() {
    if (still) { vault.remove(); onOk(); return; }
    const r = form.getBoundingClientRect(), t = targets?.() || {}, mid = r.left + r.width / 2;
    const half = clip => {
      const c = form.cloneNode(true);
      c.removeAttribute('id');
      for (const inp of c.querySelectorAll('input')) {
        inp.removeAttribute('id');
        if (inp.name === 'password') inp.value = '';
      }
      for (const btn of c.querySelectorAll('[id]')) btn.removeAttribute('id');
      c.classList.add('half');
      Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', clipPath: clip });
      return c;
    };
    const L = half('inset(-24px 50% -24px -24px)'), R = half('inset(-24px -24px -24px 50%)'), seam = document.createElement('i');
    seam.className = 'seam'; seam.style.left = mid + 'px';
    form.style.visibility = 'hidden'; vault.append(seam, L, R);
    setTimeout(onOk, SPLIT_MS * 0.42);
    seam.animate([{ transform: 'scaleY(0)', opacity: 1 }, { transform: 'scaleY(1)', opacity: 1, offset: 0.3 }, { transform: 'scaleY(1)', opacity: 0 }],
      { duration: SPLIT_MS, easing: 'ease-out', fill: 'forwards' });
    const to = (el, x) => el.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${x * 0.55}px)`, opacity: 1, offset: 0.55 }, { transform: `translateX(${x}px)`, opacity: 0 }],
      { duration: SPLIT_MS, delay: 160, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'forwards' });
    to(L, (t.left ?? -r.width) - (r.left + r.width * 0.25));
    to(R, (t.right ?? innerWidth + r.width) - (r.left + r.width * 0.75)).onfinish = () => vault.remove();
  }

  async function enter(u, p, mode) {
    if (busy) return;
    reveal(false);
    setBusy(true, mode === 'quick' ? '正在进入…' : '正在验证…');
    set('', '');
    const r = await login(u, p, false);
    if (r.ok) {
      if (pass) pass.value = '';
      onVerified?.();
      document.activeElement?.blur();
      set('ok', '已进入公开演示');
      setTimeout(split, still ? 0 : 220);
      return;
    }
    setBusy(false);
    if (pass) pass.value = '';
    set('bad', r.error || `公开体验账号为 ${DEMO_LOGIN.user}，演示口令为 ${DEMO_LOGIN.password}`);
    pass?.focus();
    shake();
  }

  if (quick) {
    quick.addEventListener('click', () => {
      if (pass) pass.value = '';
      enter(DEMO_LOGIN.user, DEMO_LOGIN.password, 'quick');
    });
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    if (busy) return;
    const u = user ? user.value.trim() : '';
    const p = pass ? pass.value : '';
    if (!u) { set('bad', '请填写公开体验账号 demo'); user?.focus(); shake(); return; }
    if (!p) { set('bad', '请填写公开演示口令 terra'); pass?.focus(); shake(); return; }
    enter(u, p, 'manual');
  });

  for (const x of [user, pass].filter(Boolean)) {
    x.addEventListener('input', () => {
      form.classList.remove('no');
      if (status.classList.contains('bad')) set('', '');
    });
  }

  vault.hidden = false;
  form.hidden = false;
  set('', '');
  (quick || user)?.focus();
  return { stop() {} };
}
