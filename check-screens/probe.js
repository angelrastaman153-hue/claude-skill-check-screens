// Замер вёрстки на текущей ширине. Только читает страницу, ничего не меняет.
// Определяет две функции:
//   window.__probe(win)              — замер окна win (обычно window), возвращает объект;
//   window.__probeAt(width, height, keep) — открывает ТУ ЖЕ страницу во временном iframe нужной
//       ширины (для расширения Claude in Chrome, когда окно развёрнуто и resize не работает),
//       меряет внутри; keep=true оставляет фрейм для скриншота (потом удалить: __probeClose()).
// Использование в javascript_tool:  <весь этот файл>;  JSON.stringify(await __probeAt(390, 844))
// cdp-check.mjs вставляет этот файл сам.
window.__probe = (win, viewH) => {
  // viewH — высота экрана; на телефонной эмуляции innerHeight растёт вместе с широкой страницей
  const doc = win.document, vw = doc.documentElement.clientWidth, vh = viewH || win.innerHeight;
  const out = { url: win.location.pathname + win.location.search + win.location.hash, width: vw, height: vh,
    docScrollX: doc.documentElement.scrollWidth - vw, offenders: [], clippedText: [], modals: [], smallTargets: [] };
  const cs = el => win.getComputedStyle(el);
  const visible = el => { const s = cs(el); return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0.05 && el.getClientRects().length > 0; };
  const label = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') +
    (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const ownText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1);
  const text = el => (el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.type || '').trim().replace(/\s+/g, ' ').slice(0, 24);

  for (const el of doc.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // целиком за краем экрана — это спрятанная шторка/боковое меню, не нарушение
    if (r.right <= 0 || r.left >= vw) continue;
    const s = cs(el);

    // 1. вылезает за край экрана (если не внутри блока со своей горизонтальной прокруткой)
    if (r.right > vw + 1 || r.left < -1) {
      let p = el.parentElement, inScroller = false;
      while (p && p !== doc.body && p !== doc.documentElement) {
        if (cs(p).overflowX !== 'visible') { inScroller = true; break; }
        p = p.parentElement;
      }
      if (!inScroller) out.offenders.push(`${label(el)} «${text(el)}» left=${Math.round(r.left)} right=${Math.round(r.right)} из ${vw}`);
    }

    // 2. текст не помещается в свой блок: обрезан (без многоточия) или вылезает наружу (длинное слово)
    if (ownText(el) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== 'ellipsis' && !['auto', 'scroll'].includes(s.overflowX))
      out.clippedText.push(`${label(el)} «${el.textContent.trim().slice(0, 30)}» ${s.overflowX === 'visible' ? 'вылезает из блока' : 'обрезан'} ${el.scrollWidth}>${el.clientWidth}`);

    // 3. модалка/шторка не влезает в экран
    if ((s.position === 'fixed' || s.position === 'absolute') && r.height > 100 && r.width > 200 &&
        /modal|dialog|popup|overlay|sheet|drawer/i.test(label(el) + ' ' + (el.getAttribute('role') || '')) && r.top < vh && r.bottom > 0) {
      const bad = r.bottom > vh + 1 || r.top < -1;
      out.modals.push(`${label(el)} top=${Math.round(r.top)} bottom=${Math.round(r.bottom)} из ${vh} ${bad ? 'НЕ ВЛЕЗАЕТ' : 'ok'}`);
    }

    // 4. мелкие цели для пальца (только на телефонной ширине)
    if (vw < 800 && el.matches('button, a[href], input:not([type=hidden]), select, textarea, [role=button], summary') &&
        r.top < vh * 3 && (r.height < 40 && !(el.matches('input[type=checkbox], input[type=radio]') && el.closest('label'))))
      out.smallTargets.push(`${label(el)} «${text(el)}» ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  out.offenders = [...new Set(out.offenders)].slice(0, 20);
  out.clippedText = [...new Set(out.clippedText)].slice(0, 15);
  out.modals = [...new Set(out.modals)].slice(0, 5);
  out.smallTargets = [...new Set(out.smallTargets)].slice(0, 15);
  return out;
};

window.__probeClose = () => document.getElementById('__probe_frame')?.remove();

window.__probeAt = async (width, height = 844, keep = false) => {
  if (Math.abs(document.documentElement.clientWidth - width) <= 2) return { mode: 'window', ...window.__probe(window) };
  window.__probeClose();
  const f = document.createElement('iframe');
  f.id = '__probe_frame';
  f.style.cssText = `position:fixed;top:0;left:0;width:${width}px;height:${height}px;outline:2px solid red;border:0;z-index:2147483647;background:#fff`;
  f.src = location.href;
  document.body.appendChild(f);
  await new Promise(res => f.addEventListener('load', res, { once: true }));
  await new Promise(res => setTimeout(res, 1500));
  // полоса прокрутки съедает ~15px — расширяем фрейм, чтобы контент был ровно width
  const sb = width - f.contentDocument.documentElement.clientWidth;
  if (sb > 0) { f.style.width = (width + sb) + 'px'; await new Promise(res => setTimeout(res, 300)); }
  const result = { mode: 'iframe', ...window.__probe(f.contentWindow) };
  if (!keep) f.remove();
  return result;
};
