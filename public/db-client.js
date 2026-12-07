// db-client.js — Helper seguro para chamadas ao banco de dados
// Todas as páginas usam este arquivo em vez de chamar o Supabase diretamente.
// As requisições vão para /api/db que usa a chave de serviço secreta.

(function () {
  const API = '/api/db';

  function getToken() {
    const raw = sessionStorage.getItem('cp_user');
    if (!raw) return null;
    try {
      const user = JSON.parse(raw);
      // Sessão antiga sem session_token → forçar novo login
      if (!user.session_token) {
        sessionStorage.removeItem('cp_user');
        if (!window.location.pathname.endsWith('/login.html')) {
          window.location.href = '/login.html';
        }
        return null;
      }
      return user.session_token;
    }
    catch { return null; }
  }

  function headers(extra = {}) {
    const token = getToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'x-session-token': token } : {}),
      ...extra
    };
  }

  // Rotas dos agentes (Natália, Laura, Helena, financeiro, marketing) exigem o crachá
  // de sessão. Este ajuste coloca o crachá automaticamente em toda chamada a elas,
  // sem precisar mexer em cada página.
  const ROTAS_AGENTES = ['/api/natalia', '/api/laura', '/api/helena', '/api/agente', '/api/agente-marketing', '/api/posvenda', '/api/artigos'];
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = function (url, opts = {}) {
    const caminho = typeof url === 'string' ? url.split('?')[0] : '';
    if (ROTAS_AGENTES.includes(caminho)) {
      const token = getToken();
      if (token) opts = { ...opts, headers: { ...(opts.headers || {}), 'x-session-token': token } };
    }
    return fetchOriginal(url, opts);
  };

  // ── API pública ──────────────────────────────────────────────────

  window.DB = {

    // Login — não requer token
    async login(username, senha_hash) {
      const r = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', username, senha_hash })
      });
      return r.json();
    },

    // SELECT: DB.get('clientes', 'order=nome.asc&limit=100')
    async get(tabela, filtros = '') {
      const r = await fetch(API, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ tabela, filtros })
      });
      if (!r.ok) { let e = {}; try { e = await r.json(); } catch {} throw new Error(e.erro || e.message || e.hint || r.status); }
      return r.json();
    },

    // INSERT: DB.insert('leads', { razao_social: '...' })
    async insert(tabela, dados) {
      const r = await fetch(API, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ tabela, dados, _op: 'insert' })
      });
      if (!r.ok) { let e = {}; try { e = await r.json(); } catch {} throw new Error(e.erro || e.message || e.hint || r.status); }
      return r.json();
    },

    // UPDATE: DB.update('leads', 'id=eq.xxx', { etapa: 'contato' })
    async update(tabela, filtros, dados) {
      const r = await fetch(API, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ tabela, filtros, dados })
      });
      if (!r.ok) { let e = {}; try { e = await r.json(); } catch {} throw new Error(e.erro || e.message || e.hint || r.status); }
      return r.json();
    },

    // ACTION: DB.action('comercial_painel', { gestora: 'Jade' })
    async action(nome, params = {}) {
      const r = await fetch(API, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ action: nome, ...params })
      });
      if (!r.ok) { let e = {}; try { e = await r.json(); } catch {} throw new Error(e.erro || e.message || e.hint || r.status); }
      return r.json();
    },

    // DELETE: DB.delete('leads', 'id=eq.xxx')
    async delete(tabela, filtros) {
      const r = await fetch(API, {
        method: 'DELETE',
        headers: headers(),
        body: JSON.stringify({ tabela, filtros })
      });
      return r.ok;
    }
  };

})();
