/* MapForge – second-screen transports: Presentation API (cast / extended display) + BroadcastChannel (same-device window) */
(function (g) {
  'use strict';
  const DM = g.DM;
  const listeners = { message: [], hello: [], status: [] };
  const conns = new Set();
  let bc = null, request = null, availability = null;
  const emit = (k, v) => listeners[k].forEach((f) => f(v));
  DM.Sync = {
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
