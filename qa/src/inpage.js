// Runs inside each robot's browser. It only reads what a person could see on the
// screen, and reports it. Plain JavaScript: it is injected as-is.
(() => {
  const one = (s, root = document) => root.querySelector(s);
  const all = (s, root = document) => [...root.querySelectorAll(s)];
  const id = (t) => `[data-testid="${t}"]`;
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const tick = () => new Promise((r) => setTimeout(r, 40));
  const openTab = async (name) => {
    one(id(`tab-${name}`))?.click();
    await tick();
  };
  const BUTTONS = ['mark', 'report', 'ask-drone', 'share-location', 'place-me', 'show-all', 'tab-drones', 'tab-messages', 'tab-places', 'tab-people', 'tab-incident'];

  /** Whether a finger or mouse at the middle of the element would actually hit it. */
  function reachable(el) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (r.width === 0 || r.height === 0) return 'is not visible';
    if (x < 0 || x > innerWidth || y < 0 || y > innerHeight) return 'is off the screen';
    const hit = document.elementFromPoint(x, y);
    return hit && (hit === el || el.contains(hit)) ? null : 'is covered by something else';
  }

  function readMap() {
    const map = one(id('incident-map'));
    if (!map) return null;
    const rect = map.getBoundingClientRect();
    return {
      center: (map.dataset.center ?? '0,0').split(',').map(Number),
      zoom: Number(map.dataset.zoom),
      width: rect.width,
      height: rect.height,
      clipped: getComputedStyle(map).overflow !== 'visible',
      markers: all('.leaflet-marker-icon', map).map((icon) => {
        const mk = icon.firstElementChild;
        const r = icon.getBoundingClientRect();
        return {
          test: mk?.dataset.testid ?? '',
          label: text(mk?.querySelector('.mk-label')),
          fresh: mk?.dataset.freshness ?? null,
          x: r.left + r.width / 2 - rect.left,
          y: r.top + r.height / 2 - rect.top,
        };
      }),
    };
  }

  async function observe() {
    const seen = { screen: 'other', errors: [] };
    if (!one(id('incident-map'))) {
      const body = text(document.body);
      seen.screen = /Incident ended/.test(body) ? 'ended' : /You left the incident/.test(body) ? 'left' : /No access/.test(body) ? 'no_access' : 'other';
      seen.message = body.slice(0, 200);
      return seen;
    }
    seen.screen = 'incident';
    seen.link = text(one(id('incident-link')));
    const before = all('[role=tab]').find((t) => t.getAttribute('aria-selected') === 'true');

    await openTab('people');
    seen.people = all(id('participant')).map((li) => ({
      id: li.dataset.participant,
      name: text(one('.device-name', li)).replace(/ \(you\)$/, ''),
      sub: text(one('.device-sub', li)),
      status: text(one(id('participant-status'), li)),
      fresh: one(id('position-freshness'), li)?.dataset.freshness ?? null,
    }));
    await openTab('places');
    seen.places = all(id('place')).map((li) => ({
      version: Number(li.dataset.version),
      label: text(one('header strong', li)),
      removed: li.classList.contains('removed'),
    }));
    await openTab('messages');
    seen.posts = all(id('post')).map((li) => ({
      kind: li.dataset.kind,
      from: text(one('header strong', li)),
      text: text(one(id('post-text'), li)),
      status: one(id('request-status'), li)?.dataset.status ?? null,
      receipts: all(id('receipt'), li).map(text),
      picture: !!one('img', li),
    }));
    seen.pending = all(id('pending')).map(text);
    await openTab('incident');
    seen.area = text(one(id('area-info')));
    if (before) before.click();
    await tick();

    seen.map = readMap();
    seen.urgent = one(id('urgent')) ? { text: text(one(id('urgent-text'))) } : null;
    seen.catchUp = !!one(id('catch-up'));
    seen.sideways = document.scrollingElement.scrollWidth - innerWidth;
    seen.blocked = [];
    if (!seen.urgent && !seen.catchUp) {
      for (const name of BUTTONS) {
        const el = one(id(name));
        if (!el) {
          seen.blocked.push(`“${name}” is missing`);
          continue;
        }
        el.scrollIntoView({ block: 'center' });
        const problem = reachable(el);
        if (problem) seen.blocked.push(`“${name}” ${problem}`);
      }
      all('.incident, .incident-main, .incident-side, .tab-body').forEach((el) => (el.scrollTop = 0));
      scrollTo(0, 0);
    }
    return seen;
  }

  /** The drone being looked at, without leaving the tab (which would restart the video). */
  function drone() {
    const panel = one(id('drone-panel'));
    if (!panel) return null;
    return {
      id: panel.dataset.drone,
      status: text(one(id('drone-status'), panel)),
      fresh: one(id('drone-freshness'), panel)?.dataset.freshness ?? null,
      video: one(id('video-freshness'), panel)?.dataset.freshness ?? null,
      facts: all('[data-testid^="fact-"]', panel).map((f) => ({
        key: f.dataset.testid.slice(5),
        fresh: f.dataset.freshness,
        value: text(one('dd', f)),
      })),
    };
  }

  /** A small grey copy of the picture in a video element, for comparing. */
  function sample(video) {
    if (!video || !video.videoWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 27;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, 0, 0, 48, 27);
    const data = g.getImageData(0, 0, 48, 27).data;
    const grey = [];
    for (let i = 0; i < data.length; i += 4) grey.push(Math.round(data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11));
    return grey;
  }

  const players = new Map();

  async function offer() {
    const pc = new RTCPeerConnection();
    pc.addTransceiver('video', { direction: 'recvonly' });
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((r) => {
      if (pc.iceGatheringState === 'complete') return r();
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r());
      setTimeout(r, 1500);
    });
    return pc;
  }

  const post = (url, token, sdp) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/sdp', authorization: `Bearer ${token}` }, body: sdp });

  /** The tester's own video player, independent of the app's. */
  async function play(key, url, token) {
    stop(key);
    const pc = await offer();
    const video = document.createElement('video');
    video.muted = true;
    document.body.append(video);
    pc.ontrack = (e) => {
      video.srcObject = e.streams[0];
      video.play().catch(() => {});
    };
    const res = await post(url, token, pc.localDescription.sdp);
    if (!res.ok) {
      pc.close();
      video.remove();
      return res.status;
    }
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    players.set(key, { pc, video });
    return 200;
  }

  async function frames(key) {
    const p = players.get(key);
    let n = 0;
    if (p) (await p.pc.getStats()).forEach((s) => s.type === 'inbound-rtp' && (n += s.framesDecoded ?? 0));
    return n;
  }

  function stop(key) {
    const p = players.get(key);
    p?.pc.close();
    p?.video.remove();
    players.delete(key);
  }

  /** The status a new viewing request gets with this token. */
  async function ask(url, token) {
    const pc = await offer();
    const res = await post(url, token, pc.localDescription.sdp);
    pc.close();
    return res.status;
  }

  // The robots' camera: a picture that moves, so a frozen one can be told apart.
  const media = navigator.mediaDevices;
  if (media?.getUserMedia) {
    const real = media.getUserMedia.bind(media);
    media.getUserMedia = async (constraints) => {
      if (!constraints?.video) return real(constraints);
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const g = canvas.getContext('2d');
      let n = 0;
      setInterval(() => {
        n += 1;
        g.fillStyle = `hsl(${(n * 12) % 360} 70% 40%)`;
        g.fillRect(0, 0, 320, 240);
        g.fillStyle = '#fff';
        g.font = '48px sans-serif';
        g.fillText(String(n), 40 + (n % 20) * 8, 130);
      }, 100);
      return canvas.captureStream(10);
    };
  }

  /** Buttons and fields a thumb would struggle to hit (under 24 px either way). */
  function smallTargets() {
    return all('button, select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=file]), [role=tab]')
      .filter((el) => !el.closest('.leaflet-control-container'))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < 24 || r.height < 24))
      .map(({ el, r }) => `“${text(el) || el.getAttribute('aria-label') || el.dataset.testid || el.tagName}” ${Math.round(r.width)}×${Math.round(r.height)}`);
  }

  /**
   * Button text too close in shade to its own background (WCAG 1.4.3). Measured
   * from the styles, because the accessibility library gives up on buttons it
   * believes something overlaps.
   */
  function faintButtons() {
    const rgb = (css) => {
      const m = css.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/);
      return m && (m[4] === undefined || Number(m[4]) === 1) ? [+m[1], +m[2], +m[3]] : null;
    };
    const light = (c) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const seeThrough = (el) => {
      for (let n = el; n; n = n.parentElement) if (Number(getComputedStyle(n).opacity) < 1) return true;
      return false;
    };
    return all('button:not(:disabled), [role=tab]').flatMap((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const fore = rgb(s.color);
      const back = rgb(s.backgroundColor);
      if (!r.width || !r.height || !text(el) || !fore || !back || s.backgroundImage !== 'none' || s.visibility === 'hidden' || seeThrough(el)) return [];
      const [hi, lo] = [light(fore), light(back)].sort((a, b) => b - a);
      const ratio = (hi + 0.05) / (lo + 0.05);
      const size = parseFloat(s.fontSize);
      const needed = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
      return ratio < needed ? [`“${text(el)}” ${ratio.toFixed(1)}:1`] : [];
    });
  }

  /** How long a recording is, and how loud at its loudest. */
  async function audio(src) {
    try {
      const data = await (await fetch(src)).arrayBuffer();
      const context = new OfflineAudioContext(1, 1, 44100);
      const buffer = await context.decodeAudioData(data);
      let peak = 0;
      for (const v of buffer.getChannelData(0)) if (Math.abs(v) > peak) peak = Math.abs(v);
      return { seconds: buffer.duration, peak };
    } catch {
      return { seconds: 0, peak: 0 };
    }
  }

  window.__qa = {
    smallTargets,
    faintButtons,
    audio,
    observe,
    drone,
    picture: () => sample(one(id('video-player'))),
    reference: (key) => sample(players.get(key)?.video),
    play,
    frames,
    stop,
    ask,
    reachable: (testid) => {
      const el = one(id(testid));
      return el ? reachable(el) : 'is missing';
    },
  };
})();
