// Sistema de notificações em tempo real — Cavalcante Pinheiro
// Inclua este script em qualquer página autenticada para receber e enviar notificações.
(function () {
  let _desde = new Date().toISOString();
  let _meuNome = null;
  let _container = null;

  const ICONES = {
    concluiu:      '✅',
    atribuiu:      '📋',
    iniciou_timer: '▶',
    criou:         '🆕',
    comentou:      '💬',
  };

  function init() {
    const U = window.CP_USER;
    if (!U) { setTimeout(init, 600); return; }
    _meuNome = U.nome;
    _container = document.createElement('div');
    _container.id = 'notif-toasts';
    _container.style.cssText =
      'position:fixed;top:72px;right:16px;z-index:99999;display:flex;' +
      'flex-direction:column;gap:8px;max-width:320px;pointer-events:none;';
    document.body.appendChild(_container);

    // Injetar keyframe de animação
    if (!document.getElementById('notif-style')) {
      const s = document.createElement('style');
      s.id = 'notif-style';
      s.textContent = `
        @keyframes notifIn{from{opacity:0;transform:translateX(32px)}to{opacity:1;transform:none}}
        @keyframes notifOut{from{opacity:1;transform:none}to{opacity:0;transform:translateX(32px)}}
        .notif-toast{animation:notifIn .25s ease;border-radius:10px;padding:11px 14px;
          font-family:'Nunito',sans-serif;font-size:12px;background:#1f3e3c;color:#fff;
          box-shadow:0 4px 20px rgba(0,0,0,.28);pointer-events:all;cursor:pointer;
          border-left:3px solid rgba(167,168,151,.5);}
        .notif-toast:hover{background:#2b5050;}
        .notif-toast strong{font-weight:700;display:block;margin-bottom:2px;}
        .notif-toast small{opacity:.65;font-size:10px;}`;
      document.head.appendChild(s);
    }

    poll();
    setInterval(poll, 15000);
  }

  async function poll() {
    const corte = _desde;
    _desde = new Date().toISOString();
    try {
      const enc = encodeURIComponent(_meuNome);
      const rows = await DB.get('notificacoes',
        `criado_em=gt.${encodeURIComponent(corte)}&or=(destinatario.is.null,destinatario.eq.${enc})&order=criado_em.asc&limit=10`);
      if (!rows || !rows.length) return;
      rows.forEach(r => {
        if (r.autor === _meuNome) return;
        mostrarToast(r);
      });
    } catch (e) {}
  }

  function mostrarToast(n) {
    const icone = ICONES[n.tipo] || '🔔';
    const hora  = new Date(n.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const el = document.createElement('div');
    el.className = 'notif-toast';
    el.innerHTML = `<strong>${icone} ${n.mensagem}</strong><small>${hora}</small>`;
    el.onclick = () => remover(el);
    _container.appendChild(el);
    setTimeout(() => remover(el), 7000);
  }

  function remover(el) {
    el.style.animation = 'notifOut .2s ease forwards';
    setTimeout(() => el.remove(), 200);
  }

  // API pública: window.notificar(tipo, mensagem)
  window.notificar = async function (tipo, mensagem) {
    const U = window.CP_USER;
    if (!U) return;
    try {
      await DB.insert('notificacoes', {
        tipo,
        mensagem,
        autor: U.nome,
        criado_em: new Date().toISOString(),
      });
    } catch (e) {}
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 400);
  }
})();
