// 两个版本只传入各自已启用的入口。图标均为源码常量，名称作为纯文本写入。
export const dockIcons = Object.freeze({
  visits: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12.5L5.5 8.5L8.8 10.5L14 4"/><path d="M11 4h3v3"/></svg>',
  hosts: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.5" width="11.6" height="4.2" rx="1.2"/><rect x="2.2" y="9.3" width="11.6" height="4.2" rx="1.2"/><circle cx="4.8" cy="4.6" r=".6" fill="currentColor" stroke="none"/><circle cx="4.8" cy="11.4" r=".6" fill="currentColor" stroke="none"/></svg>',
  search: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7.2" cy="7.2" r="4.6"/><path d="M10.8 10.8L14 14"/></svg>',
});

export function mountDock(root, items, {key, search}) {
  const hint = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K';
  function button(className, label, icon) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.setAttribute('aria-label', label);
    el.innerHTML = icon;
    el.querySelector('svg').setAttribute('aria-hidden', 'true');
    return el;
  }
  const buttons = items.map(({id, label, icon}) => {
    const el = button('dock-item', label, icon);
    el.dataset[key] = id;
    el.dataset.tip = label;
    if (key === 'view') el.setAttribute('aria-haspopup', 'dialog');
    else el.setAttribute('aria-pressed', 'false');
    const caption = document.createElement('span');
    caption.textContent = label;
    el.append(caption);
    return el;
  });
  const rule = document.createElement('span');
  rule.className = 'dock-sep';
  rule.setAttribute('aria-hidden', 'true');
  const find = button('dock-k', '全局搜索', dockIcons.search);
  Object.assign(find.dataset, search);
  find.title = `全局搜索（${hint}）`;
  find.setAttribute('aria-keyshortcuts', 'Meta+k Control+k');
  find.setAttribute('aria-haspopup', 'dialog');
  const kbd = document.createElement('kbd');
  kbd.textContent = hint;
  find.append(kbd);
  root.replaceChildren(...buttons, rule, find);
}
