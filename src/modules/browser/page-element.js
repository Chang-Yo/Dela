// 在网页的隔离环境中执行。复读用原节点，不再按鼠标坐标命中新内容。
(() => {
  const elements = new Map();
  window.addEventListener('pagehide', () => elements.clear());
  window.navigation?.addEventListener('currententrychange', () => elements.clear());
  return ({ x, y, token, read, element, offset = 0, viewport = false }) => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const skip =
      'script,style,noscript,iframe,object,embed,input,textarea,select,[contenteditable]:not([contenteditable="false"]),[hidden],[inert],[aria-hidden="true"],[role="textbox"],[role="searchbox"],[role="advertisement"]';
    let target;
    let box;
    if (read) {
      target = element ? elements.get(element)?.node.deref() : document.body;
    } else {
      const hit = document.elementFromPoint(x * width, y * height);
      if (!hit || hit.closest(skip)) return null;
      target =
        hit.closest('tr') ??
        hit.closest(
          'pre,p,li,blockquote,h1,h2,h3,h4,h5,h6,a,button,summary,[role="link"],[role="button"],[role="heading"]',
        ) ??
        hit;
      if (target === document.body || target === document.documentElement) return null;
      const rect = target.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const top = Math.max(0, rect.top);
      box = {
        left: left / width,
        top: top / height,
        width: (Math.min(width, rect.right) - left) / width,
        height: (Math.min(height, rect.bottom) - top) / height,
        text: '',
      };
      if (!token) return box;
    }
    if (!target?.isConnected || target.closest(skip)) return null;
    // 单页应用可能在同一节点切换另一项作业。标题或行标识改变时，不把新内容当成原选区。
    if (element || token) {
      const section = target.closest('tr,li,article,section,[role="dialog"],[data-id]') ?? target;
      const heading =
        section.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"],th,[role="rowheader"]') ??
        (section instanceof HTMLTableRowElement ? section.cells[0] : null);
      const identity = JSON.stringify([
        location.href,
        section.id,
        section.getAttribute('data-id'),
        target.id,
        target.getAttribute('href'),
        heading?.textContent?.slice(0, 300),
      ]);
      if (element && elements.get(element).identity !== identity) {
        elements.delete(element);
        return null;
      }
      if (token) {
        for (const [id, item] of elements) {
          if (!item.node.deref()?.isConnected) elements.delete(id);
        }
        elements.set(token, { node: new WeakRef(target), identity });
      }
    }
    const end = read ? offset + 12000 : 4000;
    let limit = end;
    const clean = (text) =>
      text
        .replace(/[\uE000-\uF8FF]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const screen = { left: 0, top: 0, right: width, bottom: height };
    const intersects = (rect, clip) =>
      rect.right > clip.left &&
      rect.bottom > clip.top &&
      rect.left < clip.right &&
      rect.top < clip.bottom;
    const clipAt = (node, clip) => {
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height && !intersects(rect, clip)) return null;
      const { overflowX, overflowY } = getComputedStyle(node);
      if (overflowX === 'visible' && overflowY === 'visible') return clip;
      const bounds = {
        left: overflowX === 'visible' ? clip.left : Math.max(rect.left, clip.left),
        right: overflowX === 'visible' ? clip.right : Math.min(rect.right, clip.right),
        top: overflowY === 'visible' ? clip.top : Math.max(rect.top, clip.top),
        bottom: overflowY === 'visible' ? clip.bottom : Math.min(rect.bottom, clip.bottom),
      };
      return bounds.left < bounds.right && bounds.top < bounds.bottom ? bounds : null;
    };
    // 选区也可能位于滚动面板内。
    let initial = screen;
    if (viewport && element) {
      for (
        let parent = target.parentElement;
        parent && parent !== document.body;
        parent = parent.parentElement
      ) {
        initial = clipAt(parent, initial);
        if (!initial) return { text: '', scrollY: window.scrollY };
      }
    }
    // 同一段文字可能跨好几屏。只把跨过边缘的文字二分，直接取落在屏幕内的连续片段。
    const range = viewport && document.createRange();
    const screenText = (node, clip, start = 0, stop = node.length) => {
      if (start === stop) return '';
      range.setStart(node, start);
      range.setEnd(node, stop);
      const rect = range.getBoundingClientRect();
      if (!intersects(rect, clip)) return '';
      if (
        stop - start === 1 ||
        (rect.left >= clip.left &&
          rect.right <= clip.right &&
          rect.top >= clip.top &&
          rect.bottom <= clip.bottom)
      )
        return node.data.slice(start, stop);
      const mid = Math.floor((start + stop) / 2);
      return screenText(node, clip, start, mid) + screenText(node, clip, mid, stop);
    };
    // 按文档顺序记录语义节点。只读文本节点，避免把父容器和子元素的文字重复抄进摘录。
    let text = '';
    const visit = (node, inCode = false, plain = false, clip = initial) => {
      if (text.length > limit) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const part = viewport ? screenText(node, clip) : node.data.slice(0, limit + 1);
        text += inCode ? part : part.replace(/\s+/g, ' ');
        return;
      }
      if (!(node instanceof Element) || node.matches(skip)) return;
      if (
        !node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        getComputedStyle(node).display !== 'contents'
      )
        return;
      if (viewport && node !== document.body) {
        clip = clipAt(node, clip);
        if (!clip) return;
      }
      if (!read && node !== target && node.matches('nav,[role="navigation"],[role="menu"]')) return;
      if (node.matches('svg')) return;
      if (node.tagName === 'BR') {
        text += '\n';
        return;
      }
      const tag = node.localName;
      const role = node.getAttribute('role');
      const heading = role === 'heading' && node.getAttribute('aria-level');
      let label = '';
      if (!plain) {
        if (heading && /^[1-6]$/.test(heading)) label = 'h' + heading;
        else if (
          node.matches(
            'a,button,summary,h1,h2,h3,h4,h5,h6,li,blockquote,pre,img,caption,th,td,figcaption,dialog',
          )
        )
          label = tag;
        else if (
          role &&
          /^(button|link|heading|tab|checkbox|switch|status|alert|listitem|dialog|alertdialog|radio|option)$/.test(
            role,
          )
        )
          label = role;
        else if (tag === 'p' && !node.closest('td,th,li')) label = 'p';
      }
      // 段落、标题和表格中的链接保留在原句中，避免把句子拆成多行。
      const inlineLink =
        label === 'a' &&
        node !== target &&
        node.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote');
      const block =
        (!!label && !inlineLink) || node.matches('div,section,article,ul,ol,tr,header,footer');
      const start = text.length;
      if (block) text += '\n';
      let description = label;
      if (label === 'a' && node instanceof HTMLAnchorElement && node.getAttribute('href')?.trim()) {
        const link = URL.parse(node.href);
        if (link && /^https?:$/.test(link.protocol)) {
          // 仅保留能定位到本页实际元素的锚点。查询串与其他片段可能包含登录凭据。
          const anchor =
            node.getAttribute('href')?.startsWith('#') &&
            link.origin === location.origin &&
            link.pathname === location.pathname &&
            document.getElementById(link.hash.slice(1))
              ? link.hash
              : '';
          const address = link.origin + link.pathname + anchor;
          description +=
            ' href="' + (address.length > 320 ? address.slice(0, 320) + '…' : address) + '"';
        }
      }
      if (label) {
        if (node.hasAttribute('aria-current') && node.getAttribute('aria-current') !== 'false')
          description += ' [current]';
        if (node.matches(':disabled,[aria-disabled="true"]')) description += ' [disabled]';
        for (const state of ['expanded', 'pressed', 'checked', 'selected']) {
          const value = node.getAttribute('aria-' + state);
          if (value === 'true' || value === 'false')
            description += ' [' + state + '=' + value + ']';
        }
        if (!inlineLink) text += description + ': ';
      }
      const content = text.length;
      if (node instanceof HTMLTableCellElement && label === 'td') {
        const table = node.closest('table');
        const header = (table?.tHead?.rows[0] ?? table?.rows[0])?.cells[node.cellIndex];
        if (
          header?.tagName === 'TH' &&
          header.parentElement !== node.parentElement &&
          !header.closest(skip)
        ) {
          visit(header, false, true, clip);
          const name = clean(text.slice(content));
          text = text.slice(0, content);
          if (name) text += name.slice(0, 120) + '：';
        }
      }
      for (const child of node.childNodes) {
        if (text.length > limit) break;
        visit(child, inCode || tag === 'pre', plain, clip);
      }
      if (label && !clean(text.slice(content))) {
        const name =
          node.getAttribute('aria-label') ||
          node.getAttribute('alt') ||
          node.getAttribute('title') ||
          '';
        if (!clean(name) && description === label) {
          text = text.slice(0, start);
          return;
        }
        text += clean(name).slice(0, 240);
      }
      if (inlineLink && description !== label) text += ' [' + description + ']';
      if (block) text += '\n';
    };

    // 去除留白后仍然要给下一段一个能前进的偏移量。
    for (;;) {
      text = '';
      visit(target);
      const complete = text.length <= limit;
      text = text
        .replace(/[\uE000-\uF8FF]/g, '')
        .replace(/[ \t]*\n(?:[ \t]*\n)*/g, '\n')
        .trim();
      if (complete || text.length > end) break;
      limit *= 2;
    }
    if (read) {
      return {
        text: text.slice(offset, end),
        ...(text.length > end ? { nextOffset: end } : {}),
        scrollY: window.scrollY,
      };
    }
    box.text = text.length > end ? text.slice(0, end) + '…' : text;
    return box;
  };
})();
