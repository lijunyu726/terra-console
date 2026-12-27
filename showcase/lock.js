// 公开展示包极简星空序幕：沿用原版星空背景与光缝对开动效，点击「进入体验」或按 Enter 直接进入。
// 无账号口令表单，不在浏览器中保存任何凭据。
import { enterDemo } from './feed.js';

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
  const quick = form.querySelector('[data-demo-quick]') || form.querySelector('button[type=submit]');
  const say = status.querySelector('span');
  const quickText = quick ? quick.textContent : '进入体验';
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
    if (quick) {
      quick.disabled = on;
      quick.textContent = on && label ? label : quickText;
    }
  }

  function split() {
    if (still) { vault.remove(); onOk(); return; }
    const r = form.getBoundingClientRect(), t = targets?.() || {}, mid = r.left + r.width / 2;
    const half = clip => {
      const c = form.cloneNode(true);
      c.removeAttribute('id');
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

  async function enter() {
    if (busy) return;
    setBusy(true, '正在进入…');
    set('', '');
    const r = await enterDemo();
    if (r.ok) {
      onVerified?.();
      document.activeElement?.blur();
      set('ok', '已进入公开演示');
      setTimeout(split, still ? 0 : 220);
      return;
    }
    setBusy(false);
    set('bad', '无法启动演示，请刷新重试');
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    enter();
  });

  vault.hidden = false;
  form.hidden = false;
  set('', '');
  quick?.focus();
  return { stop() {} };
}
