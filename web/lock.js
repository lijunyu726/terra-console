// 锁着的面板：没登录时背后只有星空（globe.js 不画地球），正中一栏登录（账号、密码〔可显示 / 隐藏〕、30 天内免登录、登录），样子和左右两栏一样。
// 对了：正中一道光缝，栏沿着它裂成两半，各自滑向左右两栏的位置淡掉；地球从中间推近（globe.js 的 openUp），真正的两栏在那里亮起。
// 错了：两行描红、密码那格抖一下清空，按钮下面写原因；试错太多（429）就倒数，数完再让填。
import { login } from './feed.js';

const SCRAMBLE = '0123456789.·abcdefx';

// 把 el 里的文字一位一位翻成 html 的文字（只翻 <b> 里的 IP，后面的说明淡入），ms 毫秒翻完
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

// form：<form id="lock">（在 .vault 里）；status：按钮下面那行（出错的原因、倒数）。
// onVerified()：服务器认了账号密码就调（让面板趁栏还在裂开时先取数据）；onOk()：两半让开一道缝时调；
// targets()：左右两栏中线的横坐标 { left, right }（没有就滑出屏幕）
export function createLock(form, status, { onOk, onVerified, targets }) {
  const vault = form.closest('.vault');
  const user = form.querySelector('[name=username]'), pass = form.querySelector('[name=password]'), go = form.querySelector('button[type=submit]');
  const remember = form.querySelector('[name=remember]'), say = status.querySelector('span'), goText = go.textContent, eye = form.querySelector('.eye');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let busy = false, waitTimer = 0;
  const set = (cls, text) => { status.className = 'lst ' + cls; say.textContent = text; status.hidden = !text; };

  function lockedFor(sec) {                // 试错太多：数到 0 才能再填
    clearInterval(waitTimer);
    let left = Math.max(1, sec | 0);
    form.classList.add('wait'); user.disabled = pass.disabled = go.disabled = eye.disabled = true;
    const show = () => set('bad', `尝试次数过多，请 ${left >= 60 ? `${Math.floor(left / 60)} 分 ${left % 60} 秒` : `${left} 秒`}后再试`);   // 别写 09:59，像几点钟
    show();
    waitTimer = setInterval(() => {
      if (--left > 0) return show();
      clearInterval(waitTimer); form.classList.remove('wait'); user.disabled = pass.disabled = go.disabled = eye.disabled = false; set('', ''); pass.focus();
    }, 1000);
  }
  // 显示 / 隐藏密码：切的是输入框的 type；焦点留在密码格、光标放到末尾，接着打字不用再点
  function reveal(on) {
    pass.type = on ? 'text' : 'password';
    eye.textContent = on ? '隐藏' : '显示'; eye.setAttribute('aria-pressed', String(on)); eye.setAttribute('aria-label', on ? '隐藏密码' : '显示密码');
  }
  eye.addEventListener('click', () => { reveal(pass.type === 'password'); pass.focus(); pass.setSelectionRange(pass.value.length, pass.value.length); });
  eye.addEventListener('mousedown', e => e.preventDefault());      // 点按钮时密码格不失焦，手机上键盘不收起
  function shake() { form.classList.remove('no'); void form.offsetWidth; form.classList.add('no'); }

  // 对开：复制两份栏，一份只露左半、一份只露右半，原来的藏起来；正中的光缝先从中间往上下拉开，两半再往左右滑
  function split() {
    if (still) { vault.remove(); onOk(); return; }
    const r = form.getBoundingClientRect(), t = targets?.() || {}, mid = r.left + r.width / 2;
    const half = clip => {
      const c = form.cloneNode(true);
      c.removeAttribute('id'); c.classList.add('half');
      Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', clipPath: clip });
      return c;
    };
    const L = half('inset(-24px 50% -24px -24px)'), R = half('inset(-24px -24px -24px 50%)'), seam = document.createElement('i');
    seam.className = 'seam'; seam.style.left = mid + 'px';
    form.style.visibility = 'hidden'; vault.append(seam, L, R);
    setTimeout(onOk, SPLIT_MS * 0.42);    // 两半先让开一道缝，地球再从缝里出来，别压在字上
    seam.animate([{ transform: 'scaleY(0)', opacity: 1 }, { transform: 'scaleY(1)', opacity: 1, offset: 0.3 }, { transform: 'scaleY(1)', opacity: 0 }],
      { duration: SPLIT_MS, easing: 'ease-out', fill: 'forwards' });
    const to = (el, x) => el.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${x * 0.55}px)`, opacity: 1, offset: 0.55 }, { transform: `translateX(${x}px)`, opacity: 0 }],
      { duration: SPLIT_MS, delay: 160, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'forwards' });
    to(L, (t.left ?? -r.width) - (r.left + r.width * 0.25));
    to(R, (t.right ?? innerWidth + r.width) - (r.left + r.width * 0.75)).onfinish = () => vault.remove();
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const u = user.value.trim(), p = pass.value;
    if (!u) { set('bad', '请填写账号'); user.focus(); return; }
    if (!p) { set('bad', '请填写密码'); pass.focus(); return; }
    reveal(false);                       // 提交前遮回去：对开时栏会被复制两份，明文会跟着露出来；密码管理器也认密码框
    busy = true; form.classList.add('busy'); go.disabled = true; go.textContent = '正在登录…'; set('', '');
    const r = await login(u, p, remember.checked);
    form.classList.remove('busy'); go.textContent = goText;
    if (r.ok) { onVerified?.(); document.activeElement?.blur(); set('ok', '已登录'); setTimeout(split, still ? 0 : 220); return; }   // 登录成了就一直占着：对开前这 220 毫秒里再按一次不该再登一遍
    busy = false; go.disabled = false;
    pass.value = '';
    if (r.status === 429) { lockedFor(r.retryAfter || 600); return; }
    if (r.status === 0) { set('bad', '无法连接服务器，请检查网络后重试'); return; }
    set('bad', r.error || '账号或密码不对'); pass.focus(); shake();
  });
  for (const x of [user, pass]) x.addEventListener('input', () => { form.classList.remove('no'); if (status.classList.contains('bad') && !form.classList.contains('wait')) set('', ''); });

  vault.hidden = false; form.hidden = false;
  set('', '');
  (user.value ? pass : user).focus();
  return { stop() { clearInterval(waitTimer); } };
}
