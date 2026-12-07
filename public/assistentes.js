// assistentes.js — Natália e Laura dentro da ficha do lead (CRM e Captação)
// Uso: CPAssistentes.montar(elemento, {
//   chave, nome, telefone, lead_id, contexto, caso, sugerirLaura, documentos,
//   registrar(tipo, descricao), aoDocumento(html)
// })
// O comercial cola a mensagem do cliente, escolhe o que precisa e recebe o texto
// pronto para copiar ou enviar pelo WhatsApp. Nada é enviado sem o clique dela.
(function () {
  const AGENTES = {
    natalia: { nome: 'Natália', papel: 'estratégia comercial', api: '/api/natalia' },
    laura:   { nome: 'Laura',   papel: 'transação tributária', api: '/api/laura' }
  };

  const ACOES = [
    { id: 'responder', rotulo: 'Sugerir resposta', precisaMsg: true,
      tarefa: 'uma resposta para a última mensagem do cliente, que está abaixo' },
    { id: 'objecao', rotulo: 'Contornar objeção', precisaMsg: true,
      tarefa: 'uma resposta que trate a objeção do cliente abaixo com respeito: reconheça o ponto dele, esclareça com segurança e proponha um próximo passo leve, como uma conversa rápida ou o envio de um documento' },
    { id: 'followup', rotulo: 'Mensagem de retomada', precisaMsg: false,
      tarefa: 'a próxima mensagem para retomar a conversa com este lead, coerente com a etapa atual e com o que já foi conversado' },
    { id: 'explicar', rotulo: 'Explicar de forma simples', precisaMsg: false,
      tarefa: 'uma explicação curta e simples, para um empresário que não é da área, do serviço que faz sentido para este lead e de como o escritório ajuda' }
  ];

  const EXTRAS = {
    natalia: [
      { rotulo: 'Como abordar este lead?', texto: 'Como devo abordar este lead? Me dê o ângulo principal, a primeira pergunta a fazer e o cuidado que devo ter.' },
      { rotulo: 'Preparar a reunião', texto: 'Preparar dossiê de reunião', doc: true },
      { rotulo: 'Gerar proposta', texto: 'Gerar proposta comercial', doc: true }
    ],
    laura: [
      { rotulo: 'Este caso cabe em transação?', texto: 'Com o que temos, este caso tem indício de caber em transação tributária? O que falta saber para afirmar?' },
      { rotulo: 'Que documentos pedir?', texto: 'Quais documentos e informações devo pedir ao cliente para a análise da transação? Lista objetiva.' }
    ]
  };

  function regrasWhatsApp(quem) {
    return 'Regras do texto: escreva como ' + quem + ', do comercial da Cavalcante Pinheiro Advocacia, falando direto com o cliente. '
      + 'Texto simples de WhatsApp: sem markdown, sem asteriscos, sem emojis, sem travessão. Frases curtas, tom cordial e profissional, no máximo 6 linhas. '
      + 'Respeite o Provimento 205/2021 da OAB: não prometa resultado, não garanta percentuais de desconto ou de economia, não fale mal de concorrentes ou do contador do cliente e não pressione. '
      + 'Se faltar informação para afirmar algo com segurança, faça uma pergunta ao cliente em vez de afirmar. '
      + 'Responda somente com o texto da mensagem, pronto para colar, sem comentários antes ou depois.';
  }

  let css = false;
  function estilos() {
    if (css) return; css = true;
    const s = document.createElement('style');
    s.textContent = `
.ast{display:flex;flex-direction:column;gap:12px;font-family:'Nunito',sans-serif;color:var(--v1,#1f3e3c);min-width:0}
.ast-agentes{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#eef5f4;padding:4px;border-radius:10px}
.ast-agentes button{border:0;background:transparent;border-radius:8px;padding:8px 6px;font-family:inherit;cursor:pointer;color:inherit;text-align:center;line-height:1.2}
.ast-agentes button b{display:block;font-size:13px}
.ast-agentes button span{font-size:11px;color:#5b6b68}
.ast-agentes button.on{background:#fff;box-shadow:0 1px 3px rgba(31,62,60,.18)}
.ast-agentes button.sug::after{content:'indicada';display:inline-block;margin-left:4px;font-size:9px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#8a6d1f}
.ast-dica{font-size:12px;color:#5b6b68;line-height:1.45}
.ast label{font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#5b6b68}
.ast textarea{width:100%;min-height:72px;padding:9px 11px;border:1px solid rgba(167,168,151,.5);border-radius:8px;font-family:inherit;font-size:13px;color:inherit;resize:vertical;outline:none;background:#fff}
.ast textarea:focus,.ast input:focus{border-color:#2b5050;box-shadow:0 0 0 3px rgba(43,80,80,.12)}
.ast-acoes{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.ast-acoes button,.ast-extras button{border:1px solid rgba(43,80,80,.28);background:#fff;color:inherit;border-radius:8px;padding:9px 8px;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;text-align:center}
.ast-acoes button:hover,.ast-extras button:hover{background:#f0f7f7}
.ast-acoes button:disabled,.ast-extras button:disabled{opacity:.5;cursor:wait}
.ast-extras{display:flex;flex-wrap:wrap;gap:6px}
.ast-extras button{font-weight:600;padding:6px 10px;border-radius:20px;font-size:11px}
.ast-livre{display:flex;gap:6px}
.ast-livre input{flex:1;min-width:0;padding:9px 11px;border:1px solid rgba(167,168,151,.5);border-radius:8px;font-family:inherit;font-size:13px;color:inherit;outline:none}
.ast-livre button{border:0;background:var(--v1,#1f3e3c);color:#fff;border-radius:8px;padding:0 14px;font-weight:800;cursor:pointer;font-family:inherit}
.ast-aviso{font-size:12px;color:#9a3f3f;font-weight:700}
.ast-msgs{display:flex;flex-direction:column;gap:10px}
.ast-r{background:#f3f8f7;border:1px solid rgba(167,168,151,.35);border-radius:10px;padding:11px 13px;font-size:13px;line-height:1.55;min-width:0;overflow-wrap:anywhere}
.ast-r .q{font-size:11px;color:#5b6b68;margin-bottom:6px;font-weight:700}
.ast-r .t{white-space:pre-wrap}
.ast-r.carregando .t{color:#8a8b7c;font-style:italic}
.ast-r .bts{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.ast-r .bts button{border:1px solid rgba(43,80,80,.3);background:#fff;border-radius:7px;padding:6px 11px;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;color:inherit}
.ast-r .bts button.wpp{background:#1f7a55;border-color:#1f7a55;color:#fff}
.ast-limpar{align-self:flex-start;border:0;background:none;color:#5b6b68;font-size:11px;text-decoration:underline;cursor:pointer;font-family:inherit;padding:0}
@media (max-width:420px){.ast-acoes{grid-template-columns:1fr}}`;
    document.head.appendChild(s);
  }

  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const limparMd = (t) => String(t || '').replace(/\*\*(.*?)\*\*/g, '$1').replace(/^#+\s*/gm, '').trim();

  function montar(el, o) {
    estilos();
    o = o || {};
    const quem = (window.CP_USER && window.CP_USER.nome) || 'a equipe comercial';
    const estado = { agente: o.sugerirLaura ? 'laura' : 'natalia', hist: { natalia: [], laura: [] }, ocupado: false };

    el.innerHTML = `
<div class="ast">
  <div class="ast-agentes" role="tablist">
    ${Object.entries(AGENTES).map(([k, a]) => `<button type="button" role="tab" data-ag="${k}" class="${o.sugerirLaura && k === 'laura' ? 'sug' : ''}"><b>${a.nome}</b><span>${a.papel}</span></button>`).join('')}
  </div>
  <div class="ast-dica" data-dica></div>
  <div>
    <label for="ast-msg-${esc(o.chave)}">Mensagem do cliente</label>
    <textarea id="ast-msg-${esc(o.chave)}" data-msg placeholder="Cole aqui o que o cliente escreveu no WhatsApp"></textarea>
  </div>
  <div class="ast-acoes">${ACOES.map(a => `<button type="button" data-acao="${a.id}">${a.rotulo}</button>`).join('')}</div>
  <div class="ast-aviso" data-aviso hidden></div>
  <div class="ast-extras" data-extras></div>
  <div class="ast-livre">
    <input data-livre placeholder="Ou pergunte qualquer coisa sobre este lead" aria-label="Pergunta livre">
    <button type="button" data-enviar aria-label="Enviar pergunta">→</button>
  </div>
  <div class="ast-msgs" data-msgs></div>
  <button type="button" class="ast-limpar" data-limpar hidden>Limpar conversa</button>
</div>`;

    const $ = (s) => el.querySelector(s);
    const aviso = (t) => { const a = $('[data-aviso]'); a.textContent = t || ''; a.hidden = !t; };

    function trocar(ag) {
      estado.agente = ag;
      el.querySelectorAll('[data-ag]').forEach(b => b.classList.toggle('on', b.dataset.ag === ag));
      const a = AGENTES[ag];
      $('[data-dica]').textContent = `A ${a.nome} já conhece os dados de ${o.nome || 'este lead'}. Cole a mensagem do cliente, se houver, e escolha o que precisa.`;
      $('[data-extras]').innerHTML = EXTRAS[ag]
        .filter(x => !x.doc || o.documentos)
        .map((x, i) => `<button type="button" data-extra="${i}">${esc(x.rotulo)}</button>`).join('');
      aviso('');
    }

    function bloquear(sim) {
      estado.ocupado = sim;
      el.querySelectorAll('.ast-acoes button,.ast-extras button,[data-enviar]').forEach(b => b.disabled = sim);
    }

    async function perguntar(textoApi, rotulo, paraCliente) {
      if (estado.ocupado) return;
      aviso('');
      const ag = estado.agente, a = AGENTES[ag];
      const card = document.createElement('div');
      card.className = 'ast-r carregando';
      card.innerHTML = `<div class="q">${esc(a.nome)} · ${esc(rotulo)}</div><div class="t">${esc(a.nome)} está escrevendo...</div>`;
      $('[data-msgs]').prepend(card);
      $('[data-limpar]').hidden = false;
      bloquear(true);

      const corpo = { mensagem: textoApi, historico: estado.hist[ag].slice(-10) };
      if (o.contexto) corpo.contexto = o.contexto;
      if (ag === 'natalia' && o.lead_id) corpo.lead_id = o.lead_id;
      if (ag === 'laura' && o.caso) corpo.caso = o.caso;

      try {
        const r = await fetch(a.api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.erro) throw new Error(d.erro ? String(d.erro).slice(0, 160) : 'HTTP ' + r.status);
        const resposta = paraCliente ? limparMd(d.resposta) : String(d.resposta || '').trim();
        estado.hist[ag].push({ role: 'user', content: textoApi }, { role: 'assistant', content: d.resposta || '' });
        card.classList.remove('carregando');
        const t = card.querySelector('.t');
        if (paraCliente) t.textContent = resposta;
        else t.innerHTML = esc(resposta).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        const bts = document.createElement('div'); bts.className = 'bts';
        if (resposta) {
          bts.innerHTML = `<button type="button" data-c>Copiar</button>`
            + (paraCliente && o.telefone ? `<button type="button" class="wpp" data-w>Enviar pelo WhatsApp</button>` : '');
          card.appendChild(bts);
          let registrado = false;
          bts.querySelector('[data-c]').onclick = async (ev) => {
            try { await navigator.clipboard.writeText(resposta); ev.target.textContent = 'Copiado'; }
            catch { const sel = window.getSelection(), rg = document.createRange(); rg.selectNodeContents(t); sel.removeAllRanges(); sel.addRange(rg); ev.target.textContent = 'Texto selecionado'; }
            if (paraCliente && !registrado && o.registrar) { registrado = true; o.registrar('nota', `${rotulo} sugerida pela ${a.nome} e copiada`); }
          };
          const w = bts.querySelector('[data-w]');
          if (w) w.onclick = () => {
            let tel = String(o.telefone).replace(/\D/g, ''); if (tel.length <= 11) tel = '55' + tel;
            window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(resposta), '_blank', 'noopener');
            if (o.registrar && !registrado) { registrado = true; o.registrar('whatsapp', `Mensagem com apoio da ${a.nome}: ${resposta.slice(0, 140)}`); }
          };
        }
        if (d.documento_html && o.aoDocumento) o.aoDocumento(d.documento_html);
      } catch (e) {
        card.classList.remove('carregando');
        card.querySelector('.t').textContent = 'Não consegui falar com a ' + a.nome + ' agora (' + e.message + '). Tente de novo em instantes.';
      } finally {
        bloquear(false);
      }
    }

    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b || !el.contains(b)) return;
      if (b.dataset.ag) return trocar(b.dataset.ag);
      if (b.hasAttribute('data-limpar')) { estado.hist = { natalia: [], laura: [] }; $('[data-msgs]').innerHTML = ''; b.hidden = true; return; }
      if (b.dataset.acao) {
        const ac = ACOES.find(x => x.id === b.dataset.acao);
        const msg = $('[data-msg]').value.trim();
        if (ac.precisaMsg && !msg) { aviso('Cole primeiro a mensagem do cliente no campo acima.'); $('[data-msg]').focus(); return; }
        const texto = `Estou atendendo este lead pelo WhatsApp. Escreva ${ac.tarefa}.\n\n${regrasWhatsApp(quem)}`
          + (msg ? `\n\nÚLTIMA MENSAGEM DO CLIENTE:\n"""${msg}"""` : '');
        return perguntar(texto, ac.rotulo, true);
      }
      if (b.dataset.extra != null) {
        const x = EXTRAS[estado.agente].filter(y => !y.doc || o.documentos)[+b.dataset.extra];
        return perguntar(x.texto, x.rotulo, false);
      }
      if (b.hasAttribute('data-enviar')) enviarLivre();
    });
    function enviarLivre() {
      const i = $('[data-livre]'); const q = i.value.trim(); if (!q) return;
      i.value = '';
      const msg = $('[data-msg]').value.trim();
      perguntar(q + (msg ? `\n\nMENSAGEM DO CLIENTE (para contexto):\n"""${msg}"""` : ''), 'Pergunta', false);
    }
    $('[data-livre]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enviarLivre(); } });

    trocar(estado.agente);
  }

  window.CPAssistentes = { montar };
})();
