(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    token: localStorage.getItem('token') || null,
    username: localStorage.getItem('username') || null,
    ws: null,
    backoff: 500,
    maxBackoff: 8000,
    items: new Map()
  };

  function setAuthUI(authed) {
    $('logoutBtn').style.display = authed ? '' : 'none';
    $('ws').style.display = authed ? '' : 'none';
    $('authStatus').textContent = authed ? `Connecté en tant que ${state.username}` : 'Non connecté';
    $('mState').textContent = state.ws?.readyState === 1 ? 'connecté' : 'déconnecté';
  }

  async function callJSON(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Erreur');
    return res.json();
  }

  function renderItems() {
    const ul = $('items');
    ul.innerHTML = '';
    [...state.items.values()].sort((a,b)=>a.id-b.id).forEach(item => {
      const li = document.createElement('li');
      li.innerHTML = `
        <span class="content">${escapeHtml(item.content)}</span>
        <span class="meta">(${item.owner})</span>
        ${item.owner === state.username ? `
          <button data-id="${item.id}" class="edit">Éditer</button>
          <button data-id="${item.id}" class="del">Supprimer</button>
        ` : ''}
      `;
      ul.appendChild(li);
    });

    ul.querySelectorAll('.edit').forEach(btn => btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-id'));
      const cur = state.items.get(id);
      const next = prompt('Nouveau contenu:', cur.content?.slice(0,200) || '');
      if (!next) return;
      send({ type: 'update_item', id, content: next });
    }));
    ul.querySelectorAll('.del').forEach(btn => btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-id'));
      if (confirm('Supprimer cet item ?')) send({ type: 'delete_item', id });
    }));
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function connectWS() {
    if (!state.token) return;
    const url = (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host;
    const ws = new WebSocket(url);
    state.ws = ws;

    ws.onopen = () => {
      state.backoff = 500;
      $('mState').textContent = 'connecté';
      ws.send(JSON.stringify({ type: 'auth', token: state.token }));
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'auth_ok') {
        setAuthUI(true);
      } else if (msg.type === 'sync') {
        state.items.clear();
        msg.items.forEach(it => state.items.set(it.id, it));
        renderItems();
      } else if (msg.type === 'item_added') {
        state.items.set(msg.item.id, msg.item);
        renderItems();
      } else if (msg.type === 'item_updated') {
        const cur = state.items.get(msg.item.id) || {};
        state.items.set(msg.item.id, { ...cur, ...msg.item });
        renderItems();
      } else if (msg.type === 'item_deleted') {
        state.items.delete(msg.id);
        renderItems();
      } else if (msg.type === 'users') {
        $('users').textContent = msg.users.join(', ') || '(personne)';
      } else if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
      } else if (msg.type === 'error') {
        console.warn('WS error:', msg.error);
      }
    };

    ws.onclose = () => {
      $('mState').textContent = 'déconnecté';
      retryConnect();
    };

    ws.onerror = () => {
      // noop, onclose will handle
    };
  }

  function retryConnect() {
    const delay = Math.min(state.backoff, state.maxBackoff) * (0.5 + Math.random());
    setTimeout(() => {
      if (state.token) connectWS();
    }, delay);
    state.backoff = Math.min(state.backoff * 2, state.maxBackoff);
  }

  function send(obj) {
    if (state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify(obj));
    } else {
      alert('Non connecté');
    }
  }

  // UI wiring
  $('registerBtn').onclick = async () => {
    try {
      const data = await callJSON('/api/register', {
        username: $('username').value.trim(),
        password: $('password').value
      });
      state.token = data.token;
      state.username = data.username;
      localStorage.setItem('token', state.token);
      localStorage.setItem('username', state.username);
      setAuthUI(true);
      connectWS();
    } catch (e) {
      $('authStatus').textContent = e.message;
    }
  };

  $('loginBtn').onclick = async () => {
    try {
      const data = await callJSON('/api/login', {
        username: $('username').value.trim(),
        password: $('password').value
      });
      state.token = data.token;
      state.username = data.username;
      localStorage.setItem('token', state.token);
      localStorage.setItem('username', state.username);
      setAuthUI(true);
      connectWS();
    } catch (e) {
      $('authStatus').textContent = e.message;
    }
  };

  $('logoutBtn').onclick = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    state.token = null;
    state.username = null;
    try { state.ws?.close(); } catch {}
    setAuthUI(false);
  };

  $('addBtn').onclick = () => {
    const val = $('newItem').value.trim();
    if (!val) return;
    send({ type: 'add_item', content: val });
    $('newItem').value = '';
  };

  // periodic metrics/logs
  async function refreshMetrics() {
    try {
      const m = await fetch('/metrics').then(r => r.json());
      $('mCurrent').textContent = m.currentConnections;
      $('mTotal').textContent = m.totalConnections;
      $('mMsgs').textContent = m.messagesProcessed;
      // RTT is estimated via server->client ping; we display last observed when available (client-side signal)
      // The server computes latency on its side; we approximate by measuring time between ping and our pong ack,
      // but since we don't keep that locally, we fallback to “-” and let user observe connectivity.
    } catch {}
  }
  async function refreshLogs() {
    try {
      const logs = await fetch('/logs').then(r => r.json());
      const ul = $('logs');
      ul.innerHTML = '';
      logs.forEach(l => {
        const li = document.createElement('li');
        const date = new Date(l.ts).toLocaleTimeString();
        li.textContent = `[${date}] ${l.username || '-'} ${l.action} ${l.payload ? JSON.stringify(l.payload) : ''}`;
        ul.appendChild(li);
      });
    } catch {}
  }
  setInterval(refreshMetrics, 3000);
  setInterval(refreshLogs, 5000);

  // Auto login if token present
  if (state.token && state.username) {
    setAuthUI(true);
    connectWS();
  } else {
    setAuthUI(false);
  }
})();
