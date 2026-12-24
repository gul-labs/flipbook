/**
 * The scripted reader sessions `pnpm compare:release` plays, and the DOM log it
 * takes after every step. Nothing here knows which engine it is driving.
 */

const PAGE_WIDTH = 200;
const PAGE_HEIGHT = 300;
const LANDSCAPE = 600;
const PORTRAIT = 300;

/**
 * `class` and inline style as a page's author might write them, the engine's
 * own class names included. Page n takes entry n.
 */
const AUTHORED = [
  ['leaf --shown', 'color: red; z-index: 3;'],
  ['leaf --hard --left', 'position: relative; width: 10px;'],
  ['leaf --soft', 'transform: scale(2); --stf-paper: blue;'],
  ['--shown --simple mine', 'display: flex; background: green;'],
  ['stf__item --right --shown', ''],
  ['', 'left: 5px; clip-path: none; pointer-events: auto; background-color: tan;'],
  ['leaf --hard --shown', 'top: 1px;'],
];

const EVENTS = [
  'ready',
  'loaded',
  'pagesChanged',
  'flip',
  'changeState',
  'changeOrientation',
  'turnRejected',
  'turnProgress',
];

const QUERIES = [
  'getPageCount',
  'getCurrentPageIndex',
  'getState',
  'getVisiblePages',
  'getOrientation',
  'isAnimating',
];

/** Every book the sessions run on. */
export const BOOKS = [true, false].flatMap((hardCovers) =>
  [5, 6].flatMap((count) =>
    ['ltr', 'rtl'].flatMap((readingDirection) =>
      ['portrait', 'landscape'].flatMap((orientation) =>
        [false, true].flatMap((authored) =>
          [false, true].map((instant) => ({
            hardCovers,
            count,
            readingDirection,
            orientation,
            authored,
            instant,
          })),
        ),
      ),
    ),
  ),
);

// ---------------------------------------------------------------------------
// Scripts. `s.call` runs an engine method, `s.frames` lets time pass.

const settle = (s) => s.frames(200);
const turnAndSettle = (s, method, ...args) => {
  s.call(method, ...args);
  s.frames(3);
  settle(s);
};

const START = {
  opening: () => {},
  'at rest': (s) => {
    s.call('turnToPage', 2);
    settle(s);
  },
  'during next': (s) => {
    START['at rest'](s);
    s.call('flipNext');
    s.frames(2);
  },
  'during prev': (s) => {
    START['at rest'](s);
    s.call('flipPrev');
    s.frames(2);
  },
};

const load = (choose) => (s) => s.call('loadFromHTML', choose(s.pages, s.extra));
/** One frame on its own after it: `intended.mjs` needs what the release has by then. */
const update = (choose) => (s) => {
  s.call('updateFromHtml', choose(s.pages, s.extra));
  s.frames(1);
};

const SWAP = {
  'reload same': load((p) => p),
  'reload overlapping': load((p, x) => [p[2], x[0], p[1], x[1]]),
  'reload fewer': load((p) => p.slice(1, 4)),
  'update same': update((p) => p),
  'update append': update((p, x) => [...p, ...x]),
  'update insert': update((p, x) => [x[0], p[0], p[1], x[1], ...p.slice(2)]),
  'update drop last': update((p) => p.slice(0, -1)),
  'update drop first': update((p) => p.slice(1)),
  'update drop most': update((p) => p.slice(0, 3)),
  'update reorder': update((p) => [p[2], p[1], p[0], ...p.slice(3)]),
  'update reverse': update((p) => [...p].reverse()),
  'update insert and reorder': update((p, x) => [p[2], p[1], x[0], p[0]]),
  'update replace all': update((_, x) => x),
  'update to empty, refill': (s) => {
    update(() => [])(s);
    settle(s);
    update((p) => p)(s);
  },
  'two updates': (s) => {
    update((p, x) => [...x, p[0]])(s);
    settle(s);
    update((p) => p)(s);
  },
  clear: (s) => s.call('clear'),
  'clear, refill': (s) => {
    s.call('clear');
    settle(s);
    update((p) => p)(s);
  },
  destroy: (s) => s.call('destroy'),
};

const TURNS = {
  walk: (s) => {
    for (let i = 0; i < 4; i++) turnAndSettle(s, 'flipNext');
    for (let i = 0; i < 4; i++) turnAndSettle(s, 'flipPrev');
  },
  jumps: (s) => {
    turnAndSettle(s, 'flipToPage', 4);
    turnAndSettle(s, 'turnToPage', 1);
    turnAndSettle(s, 'flipToPage', 0);
    turnAndSettle(s, 'turnToPage', 99);
    turnAndSettle(s, 'flipToPage', 3);
    turnAndSettle(s, 'turnToNextPage');
    turnAndSettle(s, 'turnToPrevPage');
  },
  'quick turns': (s) => {
    for (const method of ['flipNext', 'flipNext', 'flipPrev', 'flipNext']) {
      s.call(method);
      s.frames(2);
    }
  },
  'cancel next': (s) => {
    START['during next'](s);
    s.call('cancelTurn');
  },
  'cancel prev': (s) => {
    START['during prev'](s);
    s.call('cancelTurn');
  },
  resize: (s) => {
    START['at rest'](s);
    for (const width of [300, 700, 250]) {
      s.resize(width);
      settle(s);
      turnAndSettle(s, 'flipNext');
    }
  },
  'resize during next': (s) => {
    START['during next'](s);
    s.rotate();
    settle(s);
  },
  'cancel, resize, turn': (s) => {
    START['during prev'](s);
    s.call('cancelTurn');
    s.rotate();
    settle(s);
    s.call('flipNext');
    s.frames(2);
  },
  settings: (s) => {
    START['during next'](s);
    s.call('updateSettings', { width: 150, pageBackground: '#eee' });
    settle(s);
    s.call('updateSettings', { readingDirection: 'rtl' });
    settle(s);
  },
  drag: (s) => {
    START['at rest'](s);
    const x = s.width() * 0.8;
    s.call('startUserTouch', { x, y: 300 });
    for (const distance of [12, 60, 260]) {
      s.call('userMove', { x: x - distance, y: 280 }, true);
      s.frames(1);
    }
    s.call('userStop', { x: x - 260, y: 280 });
  },
  hover: (s) => {
    START['at rest'](s);
    s.call('userMove', { x: s.width() === LANDSCAPE ? 498 : 248, y: 348 }, false);
    settle(s);
    s.call('userMove', { x: 150, y: 200 }, false);
  },
};

/** Name of the script to the script. Each one ends the same way, see `play`. */
export const SCRIPTS = { ...TURNS };
for (const [when, start] of Object.entries(START)) {
  for (const [what, swap] of Object.entries(SWAP)) {
    SCRIPTS[`${what} / ${when}`] = (s) => {
      start(s);
      swap(s);
    };
  }
}

// ---------------------------------------------------------------------------

/** The parts of a browser that jsdom has no layout or clock for. */
export function prepareWindow(window) {
  const screen = { width: LANDSCAPE, queue: [], now: 0 };

  for (const [name, get] of [
    ['offsetWidth', () => screen.width],
    ['clientWidth', () => screen.width],
    ['offsetHeight', () => 400],
    ['clientHeight', () => 400],
  ]) {
    Object.defineProperty(window.HTMLElement.prototype, name, { configurable: true, get });
  }
  window.requestAnimationFrame = (callback) => screen.queue.push(callback);
  window.cancelAnimationFrame = () => {
    screen.queue = [];
  };
  window.HTMLMediaElement.prototype.load = () => {};
  window.console.warn = () => {};
  screen.flushStyles = batchCanvasStyles(window.document);

  return screen;
}

/**
 * For a `<video>`, the copy of a turning page gets a canvas with every computed
 * property set one by one. jsdom writes the whole `style` attribute again for each,
 * hundreds of times, which took half of the run. So the writes to a canvas are
 * collected, and made in one go before anything is read. None is left out.
 *
 * Returns the function that makes the writes that are still waiting.
 */
function batchCanvasStyles(document) {
  const waiting = new Set();
  const createElement = document.createElement.bind(document);

  document.createElement = (tag, ...rest) => {
    const element = createElement(tag, ...rest);
    if (tag !== 'canvas') return element;

    const { style } = element;
    let writes = [];
    const flush = () => {
      waiting.delete(flush);
      if (writes.length === 0) return;
      const text = writes.map(([name, value]) => `${name}: ${value};`).join(' ');
      writes = [];
      style.cssText += text;
    };
    const setProperty = (name, value, priority) => {
      if (value === '' || priority) {
        flush();
        style.setProperty(name, value, priority);
        return;
      }
      writes.push([name, value]);
      waiting.add(flush);
    };
    const batched = new Proxy(style, {
      get(_, key) {
        if (key === 'setProperty') return setProperty;
        flush();
        const value = Reflect.get(style, key, style);
        return typeof value === 'function' ? value.bind(style) : value;
      },
      set(_, key, value) {
        flush();
        return Reflect.set(style, key, value, style);
      },
    });
    Object.defineProperty(element, 'style', { get: () => batched });
    return element;
  };

  return () => waiting.forEach((flush) => flush());
}

/**
 * Every attribute with its value, in order. Of `class` and `style` only that they
 * are there: their values are compared in a way of their own.
 */
function attributesOf(node) {
  return Array.from(node.attributes, ({ name, value }) =>
    name === 'class' || name === 'style' ? name : `${name}=${JSON.stringify(value)}`,
  ).join(' ');
}

/**
 * Play one script on a fresh book and return its log: per step, what was called
 * and a `Map` from the name of each thing observed to its value.
 */
export function play({ window, screen, PageFlip }, book, script) {
  const { document } = window;
  screen.width = book.orientation === 'portrait' ? PORTRAIT : LANDSCAPE;
  screen.queue = [];
  screen.now = 0;
  document.head.replaceChildren();

  const makePage = (n) => {
    const page = document.createElement('div');
    page.id = `p${n}`;
    page.innerHTML = `<h1>t</h1><select><option>a<option>b</select>${n === 4 ? '<video></video>' : ''}`;
    if (book.authored) {
      const [className, style] = AUTHORED[n % AUTHORED.length];
      if (className) page.className = className;
      if (style) page.style.cssText = style;
      if (n === 3) page.dataset.density = 'hard';
    }
    return page;
  };
  const pages = Array.from({ length: book.count }, (_, i) => makePage(i));
  const extra = [makePage(10), makePage(11)];
  const all = [...pages, ...extra];
  const authoredClass = new Map(all.map((page) => [page.id, page.className]));

  const host = document.createElement('div');
  host.className = 'mine';
  host.style.cssText = 'color: blue;';
  host.append(document.createElement('header'), ...pages, document.createElement('footer'));
  document.body.replaceChildren(host);

  const engine = new PageFlip(host, {
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
    sizing: 'fixed',
    flippingTime: book.instant ? 0 : 128,
    respectReducedMotion: false,
    hardCovers: book.hardCovers,
    readingDirection: book.readingDirection,
  });
  let events = [];
  for (const name of EVENTS) {
    engine.on(name, (e) => events.push(`${name} ${JSON.stringify(e.data)}`));
  }

  const isPage = (node) => all.includes(node);
  const nameOf = (node) => {
    if (node === null) return 'nowhere';
    if (node.hasAttribute('data-stf-clone')) return `${node.id}(copy)`;
    return node.id || node.classList[0] || node.localName;
  };

  const observe = (returned) => {
    screen.flushStyles();
    const seen = new Map([
      ['returned', returned],
      ['events', events.join('\n')],
    ]);
    const describe = (name, node) => {
      seen.set(`class of ${name}`, node.className);
      seen.set(`style of ${name}`, node.style.cssText);
      seen.set(`attributes of ${name}`, attributesOf(node));
      if (isPage(node) || node.hasAttribute('data-stf-clone')) {
        seen.set(`content of ${name}`, node.innerHTML);
      }
    };

    for (const page of all) {
      describe(page.id, page);
      seen.set(`parent of ${page.id}`, nameOf(page.parentElement));
    }
    describe('host', host);
    seen.set('order in host', Array.from(host.children, nameOf).join(' '));

    const wrapper = host.querySelector('.stf__wrapper');
    const block = host.querySelector('.stf__block');
    if (wrapper) {
      describe('wrapper', wrapper);
      seen.set('order in wrapper', Array.from(wrapper.children, nameOf).join(' '));
    }
    if (block) {
      describe('block', block);
      const children = Array.from(block.children);
      seen.set('order in block', children.map(nameOf).join(' '));
      children
        .filter((node) => !isPage(node))
        .forEach((node, i) => describe(`engine element ${i} (${nameOf(node)})`, node));
    }
    seen.set('style sheets', String(document.head.querySelectorAll('style').length));

    for (const query of QUERIES) {
      let answer;
      try {
        answer = JSON.stringify(engine[query]());
      } catch (error) {
        answer = `throws ${error.code ?? error}`;
      }
      seen.set(query, answer);
    }
    return seen;
  };

  const steps = [];
  const step = (name, run, call = null) => {
    events = [];
    let returned;
    try {
      const value = run();
      if (value === engine) returned = 'the book';
      else returned = typeof value === 'object' ? JSON.stringify(value) : String(value);
    } catch (error) {
      returned = `throws ${error.code ?? error}`;
    }
    steps.push({ name, call, seen: observe(returned) });
  };

  const session = {
    pages,
    extra,
    width: () => screen.width,
    call: (method, ...args) =>
      step(method, () => engine[method](...args), {
        method,
        pages: Array.isArray(args[0]) ? args[0].map((page) => page.id) : [],
      }),
    frames: (count) =>
      step(`${count} frames`, () => {
        for (let i = 0; screen.queue.length > 0 && i < count; i++) {
          const due = screen.queue;
          screen.queue = [];
          screen.now += 16;
          for (const callback of due) callback(screen.now);
        }
      }),
    resize: (width) =>
      step(`resize to ${width}`, () => {
        screen.width = width;
        engine.update();
      }),
    rotate: () => session.resize(screen.width === LANDSCAPE ? PORTRAIT : LANDSCAPE),
  };

  session.call('loadFromHTML', pages);
  settle(session);
  script(session);
  // Whatever the script did, the book has to go on working and come apart.
  settle(session);
  session.call('flipNext');
  settle(session);
  session.call('flipPrev');
  settle(session);
  session.call('destroy');

  return { steps, authoredClass };
}
