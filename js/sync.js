/* MapForge – second-screen transports: Presentation API (cast / extended display) + BroadcastChannel (same-device window) */
(function (g) {
  'use strict';
  const DM = g.DM;
  const listeners = { message: [], hello: [], status: [] };
  const conns = new Set();
  let bc = null, request = null, availability = null;
  const emit = (k, v) => listeners[k].forEach((f) => f(v));
  DM.Sync = {
    _listeners: listeners,
    on(k, f) { listeners[k].push(f); },
    castSupported: typeof g.PresentationRequest !== 'undefined',
    castAvailable: false,
    count() { return conns.size; },
    isReceiver: !!(g.navigator && navigator.presentation && navigator.presentation.receiver),
    send(obj) {
      const s = JSON.stringify(obj);
      conns.forEach((c) => { try { if (c.state === 'connected') c.send(s); } catch (e) { /* ignore */ } });
      if (bc) try { bc.postMessage(obj); } catch (e) { /* ignore */ }
    },
    hello() { if (bc) bc.postMessage({ k: 'hello' }); },
    /* ---- DM side ---- */
    initDM() {
      if (g.BroadcastChannel) {
        bc = new BroadcastChannel('mapforge-sync');
        bc.onmessage = (e) => { if (e.data && e.data.k === 'hello') emit('hello'); };
      }
      if (this.castSupported) {
        try {
          const u = new URL(location.href); u.hash = ''; u.search = '?view=player';
          request = new PresentationRequest([u.toString()]);
          navigator.presentation.defaultRequest = request;
          request.addEventListener('connectionavailable', (e) => this._attach(e.connection));
          request.getAvailability().then((a) => {
            availability = a; this.castAvailable = a.value; emit('status');
            a.onchange = () => { this.castAvailable = a.value; emit('status'); };
          }).catch(() => {});
          const id = sessionStorage.getItem('mapforge.pres');
          if (id) request.reconnect(id).then((c) => this._attach(c)).catch(() => sessionStorage.removeItem('mapforge.pres'));
        } catch (e) { this.castSupported = false; }
      }
    },
    startCast() {
      if (!request) return Promise.reject(new Error('unsupported'));
      return request.start().then((c) => { this._attach(c); return c; });
    },
    stopCast() { conns.forEach((c) => { try { c.terminate(); } catch (e) { /* ignore */ } }); conns.clear(); emit('status'); },
    _attach(c) {
      conns.add(c);
      try { sessionStorage.setItem('mapforge.pres', c.id); } catch (e) { /* ignore */ }
      const done = () => { conns.delete(c); emit('status'); };
      c.onclose = done; c.onterminate = done;
      c.onconnect = () => { emit('status'); emit('hello'); };
      c.onmessage = (e) => { try { const m = JSON.parse(e.data); if (m.k === 'hello') emit('hello'); } catch (x) { /* ignore */ } };
      if (c.state === 'connected') { emit('status'); emit('hello'); }
    },
    /* ---- player side ---- */
    initPlayer() {
      if (g.BroadcastChannel) {
        bc = new BroadcastChannel('mapforge-sync');
        bc.onmessage = (e) => { if (e.data && e.data.k !== 'hello') emit('message', e.data); };
        bc.postMessage({ k: 'hello' });
      }
      if (this.isReceiver) {
        navigator.presentation.receiver.connectionList.then((list) => {
          const add = (c) => {
            conns.add(c);
            c.onmessage = (e) => { try { emit('message', JSON.parse(e.data)); } catch (x) { /* ignore */ } };
            try { c.send(JSON.stringify({ k: 'hello' })); } catch (x) { /* ignore */ }
            emit('status');
          };
          list.connections.forEach(add);
          list.onconnectionavailable = (e) => add(e.connection);
        });
      }
    },
  };
})(window);

/* =====================================================================================================================
 * Room-code sync (v1-31): live DM -> player/TV sync across different browsers and devices over Wi-Fi / internet.
 * Transport: MQTT 3.1.1 over secure WebSocket to a public broker (no account, no server of ours): HiveMQ first, EMQX as fallback.
 * Topics  mapforge/v1/<CODE>/s  DM -> players (full state, retained so a TV that joins later gets the current map)
 *         mapforge/v1/<CODE>/u  players -> DM ({k:'hello'} asks for the state, {k:'tv'} presence heartbeat, {k:'bye'} on leave)
 * Payloads over CHUNK chars are split into numbered pieces and reassembled. Auto-reconnect with backoff, and at once when the
 * page becomes visible again / the network comes back (phones switching apps or locking the screen).
 * ===================================================================================================================== */
(function (g) {
  'use strict';
  const DM = g.DM, S = DM.Sync;
  const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', CHUNK = 24000, TV_TTL = 50000, KEY_DM = 'mapforge.room.dm';
  const enc = new TextEncoder(), dec = new TextDecoder();
  const listeners = [];
  const norm = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  const valid = (c) => /^[A-Z0-9]{4}$/.test(c);
  const R = (S.room = {
    role: null, code: null, state: 'off', broker: -1, connected: false, tvs: new Map(), lastRx: 0, seq: 0, rxSeq: 0, peers: new Map(),
    onChange(f) { listeners.push(f); },
    status() {
      if (!this.role) return { state: 'off', text: '' };
      const live = [...this.tvs.values()].filter((t) => Date.now() - t < TV_TTL).length;
      if (this.state === 'connecting') return { state: 'connecting', text: `Room ${this.code} · connecting…`, live };
      if (this.state === 'reconnecting') return { state: 'reconnecting', text: `Room ${this.code} · Reconnecting…`, live };
      if (this.state === 'failed') return { state: 'failed', text: `Room ${this.code} · can't reach the sync server (check Wi-Fi)`, live };
      if (this.role === 'dm') return { state: 'on', text: `Room ${this.code} · ${live ? (live > 1 ? live + ' TVs connected' : 'TV connected') : 'waiting for TV…'}`, live };
      return { state: 'on', text: `Room ${this.code} · ${this.gotState ? 'connected' : 'connected · waiting for the DM…'}`, live };
    },
    newCode() { const a = new Uint32Array(4); (g.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => (a[i] = Math.random() * 1e9)); return [...a].map((n) => ALPHABET[n % ALPHABET.length]).join(''); },
  });
  const changed = () => { listeners.forEach((f) => { try { f(R.status()); } catch (e) { /* ignore */ } }); };
  let ws = null, gen = 0, pingT = 0, retryT = 0, tries = 0, helloT = 0, checkT = 0, lastState = null, pid = 1, buf = new Uint8Array(0), opened = 0;

  /* ---- MQTT 3.1.1 packets ---- */
  const rl = (n) => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; o.push(d); } while (n); return o; };
  const mstr = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const send = (h, body) => { if (ws && ws.readyState === 1) ws.send(new Uint8Array([h, ...rl(body.length), ...body])); };
  const topic = (k) => `mapforge/v1/${R.code}/${k}`;
  const publish = (t, payload, retain) => { const p = enc.encode(payload); send(0x30 | (retain ? 1 : 0), [...mstr(t), ...p]); };
  const subscribe = (t) => { send(0x82, [pid >> 8, pid++ & 255, ...mstr(t), 0]); };

  function connect() {
    clearTimeout(retryT);
    const my = ++gen;
    if (ws) { try { ws.onclose = null; ws.close(); } catch (e) { /* ignore */ } }
    clearInterval(pingT);
    const bi = (R.broker < 0 ? 0 : R.broker + (tries >= 2 ? 1 : 0)) % BROKERS.length;
    R.broker = bi; R.connected = false;
    R.state = tries ? 'reconnecting' : 'connecting'; changed();
    let sock;
    try { sock = new WebSocket(BROKERS[bi], 'mqtt'); } catch (e) { return retry(); }
    ws = sock; sock.binaryType = 'arraybuffer'; buf = new Uint8Array(0);
    const openT = setTimeout(() => { if (my === gen && !R.connected) { try { sock.close(); } catch (e) { /* ignore */ } } }, 9000);
    sock.onopen = () => {
      if (my !== gen) return;
      const id = 'mf' + Math.random().toString(36).slice(2, 12);
      // clean session, keep-alive 30 s; a player leaves a retained "bye" behind if it drops without saying goodbye
      const flags = R.role === 'player' ? 0x02 | 0x04 | 0x20 : 0x02;
      const body = [...mstr('MQTT'), 4, flags, 0, 30, ...mstr(id)];
      if (R.role === 'player') body.push(...mstr(topic('u')), ...mstr(JSON.stringify({ k: 'bye', id: R.me })));
      send(0x10, body);
    };
    sock.onmessage = (e) => { if (my === gen) onBytes(new Uint8Array(e.data), () => { clearTimeout(openT); }); };
    sock.onclose = () => { clearTimeout(openT); if (my !== gen) return; clearInterval(pingT); retry(); };
    sock.onerror = () => { /* onclose follows */ };
  }
  function retry() {
    if (!R.role) return;
    R.connected = false; tries++;
    R.state = tries >= 6 && !opened ? 'failed' : 'reconnecting'; changed();
    clearTimeout(retryT);
    retryT = setTimeout(connect, Math.min(15000, 800 * Math.pow(1.7, Math.min(tries, 6))) * (0.8 + Math.random() * 0.4));
  }
  function onBytes(n, connacked) {
    const b = new Uint8Array(buf.length + n.length); b.set(buf); b.set(n, buf.length); buf = b;
    for (;;) {
      if (buf.length < 2) return;
      let i = 1, mult = 1, len = 0, d;
      do { if (i >= buf.length) return; d = buf[i++]; len += (d & 127) * mult; mult *= 128; if (mult > 128 ** 3) return; } while (d & 128);
      if (buf.length < i + len) return;
      const type = buf[0] >> 4, body = buf.subarray(i, i + len); buf = buf.slice(i + len);
      if (type === 2) {
        connacked();
        if (body[1] !== 0) { try { ws.close(); } catch (e) { /* ignore */ } return; }
        R.connected = true; R.state = 'on'; tries = 0; opened++;
        pingT = setInterval(() => send(0xc0, []), 20000);
        if (R.role === 'dm') { subscribe(topic('u')); if (lastState) sendState(lastState); }
        else { subscribe(topic('s')); hello(); }
        changed();
      } else if (type === 3) {
        const tl = (body[0] << 8) | body[1];
        onPublish(dec.decode(body.subarray(2, 2 + tl)), dec.decode(body.subarray(2 + tl)));
      }
    }
  }

  /* ---- payloads: plain JSON, or {"z":1,"i":..,"n":..,"id":..,"d":..} chunks ---- */
  function sendPayload(t, obj, retain) {
    const s = JSON.stringify(obj);
    if (s.length <= CHUNK) return publish(t, s, retain);
    const n = Math.ceil(s.length / CHUNK), id = ++R.seq;
    for (let i = 0; i < n; i++) publish(t, JSON.stringify({ z: 1, id, i, n, d: s.slice(i * CHUNK, (i + 1) * CHUNK) }), false);
  }
  const parts = new Map();
  function onPublish(t, text) {
    let m; try { m = JSON.parse(text); } catch (e) { return; }
    if (m && m.z === 1) {
      const key = t + '|' + m.id; let p = parts.get(key);
      if (!p) { p = { n: m.n, got: [], have: 0, at: Date.now() }; parts.set(key, p); }
      if (p.got[m.i] === undefined) { p.got[m.i] = m.d; p.have++; }
      for (const [k, v] of parts) if (Date.now() - v.at > 60000) parts.delete(k);
      if (p.have < p.n) return;
      parts.delete(key);
      try { m = JSON.parse(p.got.join('')); } catch (e) { return; }
    }
    if (!m || typeof m !== 'object') return;
    if (R.role === 'dm' && t === topic('u')) {
      if (m.k === 'hello' || m.k === 'tv') { if (m.id) R.tvs.set(m.id, Date.now()); if (m.k === 'hello') S._emitHello(); }
      else if (m.k === 'bye' && m.id) R.tvs.delete(m.id);
      changed();
    } else if (R.role === 'player' && t === topic('s') && m.k === 'state') {
      R.gotState = true; R.lastRx = Date.now();
      S._emitMessage(m); changed();
    }
  }
  function sendState(st) { if (R.role === 'dm' && R.connected) sendPayload(topic('s'), st, true); }
  function hello() { if (R.role === 'player' && R.connected) publish(topic('u'), JSON.stringify({ k: 'hello', id: R.me }), false); }
  function beat() { if (R.role === 'player' && R.connected) publish(topic('u'), JSON.stringify({ k: 'tv', id: R.me }), false); }

  function start(role, code) {
    stop(true);
    R.role = role; R.code = code; R.me = Math.random().toString(36).slice(2, 10); R.gotState = false; R.broker = -1; tries = 0; opened = 0; R.tvs.clear();
    connect();
    clearInterval(helloT); clearInterval(checkT);
    if (role === 'player') helloT = setInterval(beat, 20000);
    checkT = setInterval(() => { if (role === 'dm') changed(); }, 10000);
  }
  function stop(silent) {
    if (R.role === 'player' && R.connected) publish(topic('u'), JSON.stringify({ k: 'bye', id: R.me }), false);
    if (R.role === 'dm' && R.connected) publish(topic('s'), '', true); // clear the retained state
    gen++; clearTimeout(retryT); clearInterval(pingT); clearInterval(helloT); clearInterval(checkT);
    if (ws) { try { ws.onclose = null; ws.close(); } catch (e) { /* ignore */ } ws = null; }
    R.role = null; R.connected = false; R.state = 'off'; R.tvs.clear();
    if (!silent) changed();
  }
  R.startDM = (code) => { code = norm(code); if (!valid(code)) code = R.newCode(); start('dm', code); try { sessionStorage.setItem(KEY_DM, code); } catch (e) { /* ignore */ } return code; };
  R.join = (code) => { code = norm(code); if (!valid(code)) return false; start('player', code); return true; };
  R.stop = () => { stop(); try { sessionStorage.removeItem(KEY_DM); } catch (e) { /* ignore */ } };
  R.norm = norm;
  R._drop = () => { if (ws) try { ws.close(); } catch (e) { /* ignore */ } }; // test hook: simulate a dropped connection

  // hook into the existing transports
  const send0 = S.send.bind(S), hello0 = S.hello.bind(S);
  S.send = function (obj) { send0(obj); if (R.role === 'dm' && obj && obj.k === 'state') { lastState = obj; sendState(obj); } };
  S.hello = function () { hello0(); hello(); };
  S._emitHello = () => S._listeners.hello.forEach((f) => f());
  S._emitMessage = (m) => S._listeners.message.forEach((f) => f(m));

  const wake = () => {
    if (!R.role) return;
    if (!R.connected || !ws || ws.readyState > 1) { tries = Math.max(tries, 1); connect(); }
    else if (R.role === 'player') hello();
    else if (lastState) sendState(lastState);
  };
  g.document.addEventListener('visibilitychange', () => { if (g.document.visibilityState === 'visible') wake(); });
  g.addEventListener('online', wake);
  g.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
  g.addEventListener('pagehide', () => { if (R.role === 'player' && R.connected) publish(topic('u'), JSON.stringify({ k: 'bye', id: R.me }), false); });

  /* ---- UI (built here so index.html only needs the script) ---- */
  const $ = (id) => g.document.getElementById(id);
  const el = (tag, attrs, html) => { const e = g.document.createElement(tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); if (html != null) e.innerHTML = html; return e; };
  const css = `
#roomBox [hidden]{display:none!important}
#roomBox{margin:10px 0 4px;padding:10px;border:1px solid var(--line);border-radius:12px}
#roomBox h4{margin:0 0 6px;font-size:14px}
#roomCodeBig{font:700 40px/1.1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.25em;text-align:center;padding:8px 0 8px .25em;margin:6px 0;background:#120e0a;border-radius:10px;color:#ffd36b}
#roomStatus{font-size:13px;margin:4px 0 2px}
#roomStatus.tv{color:#7ee08a}
#waitRoom{margin-top:22px;display:flex;flex-direction:column;align-items:center;gap:10px}
#waitRoom .lbl{font-size:18px;opacity:.85}
#waitRoomRow{display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap}
#roomIn{width:5.2em!important;font:700 44px/1 ui-monospace,Menlo,Consolas,monospace!important;letter-spacing:.2em;text-align:center;text-transform:uppercase;min-height:72px!important;padding:0 0 0 .2em!important}
#btnRoomGo{min-height:72px;font-size:22px;padding:0 26px}
#roomWaitStatus{font-size:16px;min-height:1.4em;opacity:.9}
#roomPill{position:fixed;right:10px;bottom:10px;z-index:40;min-height:40px;padding:0 12px;border-radius:20px;font-size:15px;opacity:.62;background:rgba(20,15,10,.86)}
#pvControls #roomPill{position:static;right:auto;bottom:auto}
#roomPill:focus,#roomPill:hover{opacity:1}
#roomOverlay{position:fixed;inset:0;z-index:45;display:flex;align-items:center;justify-content:center;background:rgba(11,9,7,.94);color:var(--dim);text-align:center}
#roomOverlay[hidden]{display:none}
#roomOverlay .card{display:flex;flex-direction:column;align-items:center;gap:12px;padding:20px}
#roomOverlay h2{margin:0;color:var(--accent2);font-size:26px}
#roomOverlay input{width:5.2em;font:700 44px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.2em;text-align:center;text-transform:uppercase;min-height:72px;padding:0 0 0 .2em;background:#120e0a;border:1px solid var(--line);border-radius:10px;color:inherit}
#roomOverlay .rowb{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center}
#roomOverlay button.big{min-height:72px;font-size:22px;padding:0 26px}
#roomOvStatus{font-size:16px;min-height:1.4em}`;
  function uiDM() {
    const anchor = $('castStatus'); if (!anchor || $('roomBox')) return;
    g.document.head.appendChild(el('style', {}, css));
    const box = el('div', { id: 'roomBox' }, `<h4>Room code <span style="font-weight:normal;opacity:.7">(TV on another browser or device)</span></h4>
      <div class="row tools" id="roomStartRow"><button id="btnRoomStart" class="accent">🔑 Start TV room</button></div>
      <div id="roomActive" hidden><div id="roomCodeBig" aria-live="polite"></div>
        <div class="row tools"><button id="btnRoomCopy">📋 Copy link</button><button id="btnRoomNew">🔄 New code</button><button id="btnRoomStop">⏹ Stop</button></div></div>
      <div id="roomStatus" role="status">Show the map on a TV or second browser: start a room, then enter the code on the player view.</div>`);
    anchor.parentNode.insertBefore(box, anchor.nextSibling);
    const refresh = () => {
      const on = R.role === 'dm', st = R.status();
      $('roomStartRow').hidden = on; $('roomActive').hidden = !on;
      if (on) $('roomCodeBig').textContent = R.code;
      $('roomStatus').textContent = on ? st.text : 'Show the map on a TV or second browser: start a room, then enter the code on the player view.';
      $('roomStatus').className = on && st.live ? 'tv' : '';
    };
    R.onChange(refresh);
    const begin = (code) => { R.startDM(code); refresh(); S._emitHello(); };
    $('btnRoomStart').onclick = () => begin();
    $('btnRoomNew').onclick = () => begin();
    $('btnRoomStop').onclick = () => { R.stop(); refresh(); };
    $('btnRoomCopy').onclick = async () => {
      const u = new URL(location.href); u.hash = ''; u.search = '?view=player&room=' + R.code;
      if (location.protocol === 'file:') { u.protocol = 'https:'; u.host = 'dakotaroberts62.github.io'; u.pathname = '/mapforge/'; }
      const link = u.toString(); let ok = false;
      try { await navigator.clipboard.writeText(link); ok = true; } catch (e) { /* ignore */ }
      if (!ok) try { const t = el('textarea'); t.value = link; g.document.body.appendChild(t); t.select(); ok = g.document.execCommand('copy'); t.remove(); } catch (e) { /* ignore */ }
      $('roomStatus').textContent = ok ? `Link copied: ${link}` : link;
    };
    let saved = null; try { saved = sessionStorage.getItem(KEY_DM); } catch (e) { /* ignore */ }
    if (saved && valid(saved)) begin(saved); else refresh();
  }
  function uiPlayer() {
    const w = $('waiting'); if (!w || $('waitRoom')) return;
    g.document.head.appendChild(el('style', {}, css));
    const box = el('div', { id: 'waitRoom' }, `<div class="lbl">Or enter the DM's room code</div>
      <div id="waitRoomRow"><input id="roomIn" type="text" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" aria-label="Room code" placeholder="CODE">
      <button id="btnRoomGo" class="accent">Connect</button></div><div id="roomWaitStatus" role="status"></div>`);
    (w.firstElementChild || w).appendChild(box);
    for (const ev of ['click', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'dblclick']) box.addEventListener(ev, (e) => e.stopPropagation());
    const inp = $('roomIn');
    inp.addEventListener('input', () => { const p = inp.selectionStart; inp.value = norm(inp.value); try { inp.setSelectionRange(p, p); } catch (e) { /* ignore */ } });
    const go = () => { const c = norm(inp.value); if (!valid(c)) { $('roomWaitStatus').textContent = 'Type the 4-character code shown on the DM screen'; return; } R.join(c); try { history.replaceState(null, '', location.pathname + '?view=player&room=' + c); } catch (e) { /* ignore */ } };
    $('btnRoomGo').onclick = go;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); inp.blur(); } });
    R.onChange(() => { if (R.role === 'player') $('roomWaitStatus').textContent = R.status().text; });
    // small corner button + overlay so a room code can be entered or changed even when a map is already showing
    // (e.g. the player view already got the map from a DM tab in the same browser through BroadcastChannel, which hides #waiting)
    const pill = el('button', { id: 'roomPill', type: 'button', title: 'Enter or change the room code' }, '🔑 Room');
    const ov = el('div', { id: 'roomOverlay', hidden: '' }, `<div class="card"><h2>Room code</h2><div class="lbl">Enter the 4-character code shown on the DM screen</div>
      <div class="rowb"><input id="roomOvIn" type="text" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room code" placeholder="CODE"><button id="btnRoomOvGo" class="accent big">Connect</button></div>
      <div id="roomOvStatus" role="status"></div><div class="rowb"><button id="btnRoomOvClose">Close</button><button id="btnRoomOvLeave" hidden>Leave room</button></div></div>`);
    ($('pvControls') || g.document.body).appendChild(pill); g.document.body.appendChild(ov);
    for (const ev of ['click', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'dblclick']) { pill.addEventListener(ev, (e) => e.stopPropagation()); ov.addEventListener(ev, (e) => e.stopPropagation()); }
    const oin = $('roomOvIn');
    oin.addEventListener('input', () => { oin.value = norm(oin.value); });
    const openOv = () => { ov.hidden = false; oin.value = R.role === 'player' ? R.code : ''; $('btnRoomOvLeave').hidden = R.role !== 'player'; $('roomOvStatus').textContent = R.role === 'player' ? R.status().text : ''; setTimeout(() => { try { oin.focus(); } catch (e) { /* ignore */ } }, 50); };
    const closeOv = () => { ov.hidden = true; };
    pill.onclick = openOv;
    $('btnRoomOvClose').onclick = closeOv;
    $('btnRoomOvLeave').onclick = () => { R.stop(); try { history.replaceState(null, '', location.pathname + '?view=player'); } catch (e) { /* ignore */ } $('roomOvStatus').textContent = 'Left the room'; $('btnRoomOvLeave').hidden = true; };
    const goOv = () => { const c = norm(oin.value); if (!valid(c)) { $('roomOvStatus').textContent = 'Type the 4-character code shown on the DM screen'; return; } inp.value = c; R.join(c); try { history.replaceState(null, '', location.pathname + '?view=player&room=' + c); } catch (e) { /* ignore */ } $('btnRoomOvLeave').hidden = false; };
    $('btnRoomOvGo').onclick = goOv;
    oin.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goOv(); oin.blur(); } if (e.key === 'Escape') closeOv(); });
    R.onChange(() => {
      if (R.role !== 'player' || ov.hidden) return;
      $('roomOvStatus').textContent = R.status().text;
      if (R.gotState && !closeT) closeT = setTimeout(() => { closeT = 0; if (R.gotState) closeOv(); }, 900);
    });
    S._listeners.message.push(() => { // a state arrived through the room: close the overlay
      if (R.role === 'player' && R.gotState && !ov.hidden && !closeT) closeT = setTimeout(() => { closeT = 0; if (R.gotState) closeOv(); }, 900);
    });
    const q = norm(new URLSearchParams(location.search).get('room'));
    if (valid(q)) { inp.value = q; R.join(q); }
  }
  let closeT = 0;
  const boot = () => { if (new URLSearchParams(location.search).get('view') === 'player' || S.isReceiver) uiPlayer(); else uiDM(); };
  if (g.document.readyState === 'loading') g.document.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
