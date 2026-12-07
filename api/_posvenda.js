// Pós-venda na carteira: situação de pagamento (Asaas), Cecília (assistente) e relatório mensal ao cliente.
// Chamado por /api/posvenda (vercel.json reescreve para /api/db?rota=posvenda).
// O prefixo "_" faz o Vercel não contar este arquivo como função.
const { validarSessao, cabecalhos } = require('./_sessao.js');
const PERSONAS = require('./_personas.js');

const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';
const ASAAS = 'https://api.asaas.com/v3';

const sb = (caminho) => {
  const K = process.env.SUPABASE_SERVICE_KEY;
  return fetch(`${SB_URL}/rest/v1/${caminho}`, { headers: { apikey: K, Authorization: `Bearer ${K}` } })
    .then(r => (r.ok ? r.json() : [])).catch(() => []);
};
const primeiroNome = s => String(s || '').trim().split(' ')[0].toLowerCase();
const hojeBahia = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

// A gestora só acessa clientes da própria carteira; a administradora acessa todos.
async function clienteDaCarteira(usuario, clienteId) {
  if (!/^[0-9a-f-]{8,}$/i.test(String(clienteId || ''))) return null;
  const [c] = await sb(`clientes?id=eq.${clienteId}&select=*&limit=1`);
  if (!c) return null;
  if (usuario.is_admin) return c;
  const eu = primeiroNome(usuario.nome);
  return [c.gestora_titular, c.co_gestora].some(g => primeiroNome(g) === eu) ? c : null;
}

// ── Pagamentos (Asaas) ─────────────────────────────────────────────────────
async function cobrancasVencidas() {
  const chaves = [process.env.ASAAS_KEY_ESCRITORIO, process.env.ASAAS_KEY_PESSOAL].filter(Boolean);
  const todas = [];
  for (const key of chaves) {
    for (let offset = 0; offset < 1000; offset += 100) {
      const r = await fetch(`${ASAAS}/payments?status=OVERDUE&limit=100&offset=${offset}`, { headers: { access_token: key } }).catch(() => null);
      if (!r || !r.ok) break;
      const d = await r.json();
      todas.push(...(d.data || []));
      if (!d.hasMore) break;
    }
  }
  return todas;
}

async function situacaoPagamentos(usuario) {
  const clientes = await sb('clientes?asaas_id=not.is.null&status_relacionamento=neq.Cancelado&select=id,asaas_id&limit=1000');
  const [vencidas, assinaturas] = await Promise.all([
    cobrancasVencidas(),
    require('./_assinaturas.js').assinaturasComClientes().catch(() => [])
  ]);
  const hoje = new Date(hojeBahia() + 'T12:00:00');
  // Cliente de cada cobrança: pelo cadastro do Asaas ou, se for mensalidade, pela assinatura.
  const porAsaasId = {};
  clientes.forEach(c => { porAsaasId[c.asaas_id] = c.id; });
  const porAssinatura = {};
  assinaturas.forEach(a => { if (a.cliente_id) porAssinatura[a.assinatura_id] = a.cliente_id; });
  const ids = new Set(clientes.map(c => c.id));
  assinaturas.forEach(a => { if (a.cliente_id) ids.add(a.cliente_id); });

  const porCliente = {};
  vencidas.forEach(p => {
    const id = porAsaasId[p.customer] || (p.subscription && porAssinatura[p.subscription]);
    if (!id) return;
    const a = porCliente[id] || (porCliente[id] = { valor: 0, qtd: 0, maisAntiga: p.dueDate, itens: [] });
    a.valor += Number(p.value || 0); a.qtd += 1;
    if (p.dueDate < a.maisAntiga) a.maisAntiga = p.dueDate;
    a.itens.push({ vencimento: p.dueDate, valor: Number(p.value || 0), mensalidade: !!p.subscription,
      link: p.invoiceUrl || null, boleto: p.bankSlipUrl || null });
  });
  const out = {};
  ids.forEach(id => {
    const a = porCliente[id];
    if (!a) { out[id] = { selo: 'em_dia' }; return; }
    out[id] = usuario.is_admin
      ? { selo: 'atrasado', valor: Math.round(a.valor * 100) / 100, cobrancas: a.qtd,
          dias: Math.max(0, Math.round((hoje - new Date(a.maisAntiga + 'T12:00:00')) / 86400000)),
          itens: a.itens.sort((x, y) => x.vencimento.localeCompare(y.vencimento)) }
      : { selo: 'atrasado' }; // gestoras veem só o selo (decisão da Mariana, 03/11/2026)
  });
  return out;
}

// Mensalidades (assinaturas ativas do Asaas) com o cliente do sistema, próximo
// vencimento e link do boleto/Pix de cada cobrança em aberto. Só administradora.
async function mensalidades(body) {
  const A = require('./_assinaturas.js');
  const lista = await A.assinaturasComClientes({ semCache: !!body.atualizar });
  const clientes = await A.clientesDoSistema();
  const comAssinatura = new Set(lista.map(a => a.cliente_id).filter(Boolean));
  const telefone = {};
  clientes.forEach(c => { telefone[c.id] = c.contato || null; });
  const assinaturas = lista.map(a => ({
    ...a, telefone: (a.cliente_id && telefone[a.cliente_id]) || a.telefone_asaas || null
  })).sort((x, y) => String(x.proximo_vencimento).localeCompare(String(y.proximo_vencimento)));
  // Clientes de carteira ativos sem assinatura encontrada: conferir no Asaas.
  const semAssinatura = clientes
    .filter(c => c.gestora_titular && c.status_relacionamento !== 'Cancelado' && !comAssinatura.has(c.id))
    .map(c => ({ id: c.id, nome: c.nome, asaas_id: c.asaas_id || null }));
  return {
    hoje: hojeBahia(),
    total_mensal: Math.round(assinaturas.filter(a => a.ciclo === 'MONTHLY').reduce((s, a) => s + a.valor, 0) * 100) / 100,
    assinaturas,
    sem_vinculo: assinaturas.filter(a => !a.cliente_id).length,
    carteira_sem_assinatura: semAssinatura
  };
}

async function seloDoCliente(cliente) {
  if (!cliente.asaas_id) return 'sem cadastro no Asaas';
  const vencidas = await cobrancasVencidas();
  return vencidas.some(p => p.customer === cliente.asaas_id) ? 'pagamento em atraso' : 'em dia';
}

// ── Claude ─────────────────────────────────────────────────────────────────
async function claude({ system, messages, tool, max_tokens = 4000 }) {
  // Módulo comum: modelo atual e sem "tool_choice" obrigatório (os modelos novos recusam).
  const C = require('./_claude.js');
  if (tool) return C.chamarComFerramenta({ modelo: 'sonnet', system, messages, tool, max_tokens });
  return C.textoDe(await C.chamarClaude({ modelo: 'sonnet', system, messages, max_tokens }));
}

// ── Cecília ────────────────────────────────────────────────────────────────
const PEDIDOS = {
  contato_valor: 'Redija a mensagem de WhatsApp do contato de valor deste mês: um resumo curto do que o escritório acompanhou e fez para este cliente no mês, tirado só dos dados, e o que vem a seguir. Não mencione pagamento, mensalidade, boleto ou cobrança. Responda só com o texto pronto para colar.',
  contato_cardapio: 'Redija a mensagem de WhatsApp do contato do meio do mês. Escolha o assunto mais adequado aos dados entre: prazo chegando, novidade que afeta o setor, reforma tributária, pergunta sobre o negócio, celebração, material útil, convite para reunião trimestral. Diga em uma linha, antes do texto, qual assunto escolheu e por quê; depois escreva só a mensagem pronta para colar.',
  contato_mes: 'Redija a mensagem de WhatsApp do contato proativo deste mês para este cliente, com um motivo concreto tirado do histórico. Responda só com o texto pronto para colar.',
  revisao: 'Prepare a pauta da revisão trimestral com este cliente: o que fizemos (com base nos dados), o que vem a seguir, riscos percebidos e 4 a 6 perguntas para fazer. Escreva para a gestora, em tópicos curtos.',
  venda_adicional: 'Sugira até 2 oportunidades de venda adicional coerentes com o produto e o perfil deste cliente. Para cada uma: por que faz sentido agora, o que precisaria confirmar e a pergunta que abre o assunto sem pressão. Escreva para a gestora.',
  responder: 'Sugira uma resposta para a mensagem do cliente abaixo. Responda só com o texto pronto para colar no WhatsApp.'
};

async function contextoCliente(c, usuario) {
  const [contatos, demandas, mapa, tarefas, projetos] = await Promise.all([
    sb(`carteira_contatos?cliente_id=eq.${c.id}&select=data_contato,iniciativa,canal,tipo,resumo&order=data_contato.desc&limit=10`),
    sb(`carteira_demandas?cliente_id=eq.${c.id}&select=servico_proposto,status,criado_em&order=criado_em.desc&limit=10`),
    sb(`carteira_mapa?cliente_id=eq.${c.id}&select=trimestre,nivel_risco,motivo_risco,oportunidade&order=criado_em.desc&limit=2`),
    sb(`tarefas_astrea?cliente_id=eq.${c.id}&status=neq.concluido&select=titulo,status,prazo,numero_processo&order=prazo.asc.nullslast&limit=15`),
    sb(`projetos_cp?cliente_id=eq.${c.id}&status=neq.arquivado&select=nome,status,situacao_atual,proximos_passos&limit=8`)
  ]);
  const selo = await seloDoCliente(c).catch(() => 'não consultado');
  return {
    cliente: { nome: c.nome, segmento: c.segmento, cliente_desde: c.data_entrada, gestora: c.gestora_titular,
      produto: c.produto, contrato_inicio: c.contrato_inicio, contrato_fim: c.contrato_fim, renovacao: c.renovacao_status },
    pagamento: selo, contatos_recentes: contatos, oportunidades: demandas, mapa_de_risco: mapa,
    tarefas_abertas: tarefas, projetos, quem_esta_pedindo: usuario.nome, hoje: hojeBahia()
  };
}

async function cecilia(usuario, body) {
  const c = await clienteDaCarteira(usuario, body.cliente_id);
  if (!c) return { status: 403, json: { erro: 'Cliente fora da sua carteira.' } };
  const pedido = PEDIDOS[body.pedido] || String(body.pergunta || '').slice(0, 1500);
  if (!pedido) return { status: 400, json: { erro: 'Diga o que precisa.' } };
  const ctx = await contextoCliente(c, usuario);
  const msg = `DADOS DO CLIENTE (use só isto):\n${JSON.stringify(ctx)}\n\nPEDIDO DA GESTORA:\n${pedido}`
    + (body.mensagem ? `\n\nMENSAGEM DO CLIENTE:\n${String(body.mensagem).slice(0, 3000)}` : '');
  const historico = Array.isArray(body.historico) ? body.historico.slice(-6) : [];
  const resposta = await claude({ system: PERSONAS.cecilia, messages: [...historico, { role: 'user', content: msg }] });
  return { status: 200, json: { resposta } };
}

// ── Relatório mensal ao cliente ────────────────────────────────────────────
const FERRAMENTA_RELATORIO = {
  name: 'relatorio_mensal',
  description: 'Conteúdo do relatório mensal ao cliente, escrito só a partir dos dados fornecidos.',
  input_schema: {
    type: 'object',
    properties: {
      resumo: { type: 'string', description: 'Dois parágrafos curtos para o cliente: o que avançou no mês e o que isso significa para ele. Sem juridiquês.' },
      destaques: { type: 'array', items: { type: 'string' }, description: 'Até 4 frases curtas com os pontos mais importantes do mês.' },
      frentes: {
        type: 'array',
        description: 'Uma entrada por processo ou frente de trabalho com movimento no mês.',
        items: { type: 'object', properties: {
          titulo: { type: 'string', description: 'Ex.: Execução fiscal nº ..., ou Projeto de recuperação de créditos' },
          o_que_aconteceu: { type: 'string' },
          o_que_significa: { type: 'string', description: 'Em linguagem simples, para o empresário.' },
          proximo_passo: { type: 'string' }
        }, required: ['titulo', 'o_que_aconteceu', 'o_que_significa', 'proximo_passo'] }
      },
      linha_do_tempo: { type: 'array', items: { type: 'object', properties: { data: { type: 'string', description: 'DD/MM' }, evento: { type: 'string' } }, required: ['data', 'evento'] } },
      proximos_passos: { type: 'array', items: { type: 'string' }, description: 'Até 5 próximos passos, incluindo o que dependemos do cliente.' },
      sem_movimento: { type: 'boolean', description: 'true se os dados do mês não trazem movimento relevante.' }
    },
    required: ['resumo', 'destaques', 'frentes', 'linha_do_tempo', 'proximos_passos', 'sem_movimento']
  }
};

const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

async function dadosDoMes(c, mes) {
  const ini = `${mes}-01`;
  const [a, m] = mes.split('-').map(Number);
  const fim = `${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`;
  const [processos, sessoes, tarefas, projetos, contatos] = await Promise.all([
    sb(`processos?cliente_id=eq.${c.id}&select=id,numero_processo,assunto,tribunal,vara,status&limit=50`),
    sb(`sessoes?cliente_id=eq.${c.id}&inicio=gte.${ini}&inicio=lt.${fim}&select=inicio,tipo_atividade,comentario,processo&order=inicio.asc&limit=120`),
    sb(`tarefas_astrea?cliente_id=eq.${c.id}&or=(and(prazo.gte.${ini},prazo.lt.${fim}),and(criado_em.gte.${ini},criado_em.lt.${fim}))&select=titulo,status,prazo,numero_processo,descricao&limit=60`),
    sb(`projetos_cp?cliente_id=eq.${c.id}&select=id,nome,status,situacao_atual,proximos_passos&limit=20`),
    sb(`carteira_contatos?cliente_id=eq.${c.id}&data_contato=gte.${ini}&data_contato=lt.${fim}&select=data_contato,canal,tipo&limit=40`)
  ]);
  const numeros = processos.map(p => p.numero_processo).filter(Boolean);
  const ids = processos.map(p => p.id);
  const filtroPub = [ids.length ? `processo_id.in.(${ids.join(',')})` : null,
    numeros.length ? `numero_processo.in.(${numeros.map(n => `"${n}"`).join(',')})` : null].filter(Boolean).join(',');
  const publicacoes = filtroPub
    ? await sb(`publicacoes?or=(${filtroPub})&data_publicacao=gte.${ini}&data_publicacao=lt.${fim}&select=data_publicacao,numero_processo,tribunal,conteudo&order=data_publicacao.asc&limit=40`)
    : [];
  const projIds = projetos.map(p => p.id);
  const etapas = projIds.length
    ? await sb(`projetos_etapas?projeto_id=in.(${projIds.join(',')})&data_conclusao=gte.${ini}&data_conclusao=lt.${fim}&select=titulo,descricao,data_conclusao,projeto_id&limit=60`)
    : [];
  return {
    processos, projetos: projetos.map(({ id, ...p }) => p),
    publicacoes: publicacoes.map(p => ({ ...p, conteudo: String(p.conteudo || '').slice(0, 700) })),
    atividades_da_equipe: sessoes.map(s => ({ data: s.inicio.slice(0, 10), tipo: s.tipo_atividade, descricao: s.comentario, processo: s.processo })),
    tarefas, etapas_concluidas: etapas,
    contatos_com_cliente: contatos.length,
    reunioes: contatos.filter(x => /reuni|video/i.test(`${x.canal} ${x.tipo}`)).length
  };
}

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function htmlRelatorio(c, mes, r, dados, base) {
  const [a, m] = mes.split('-').map(Number);
  const nomeMes = `${NOMES_MES[m - 1]} de ${a}`;
  const ficha = PERSONAS.FICHA;
  const sobre = (ficha.split('## 5.')[1] || '').split('\n').slice(2).join(' ').split('Uso:')[0].trim();
  const depo = (ficha.match(/^\s+- "([^"]+)" \(([^)]+)\)$/gm) || []).map(l => l.match(/"([^"]+)" \(([^)]+)\)/)).slice(0, 3);
  const kpis = [
    ['Processos acompanhados', dados.processos.length],
    ['Andamentos publicados', dados.publicacoes.length],
    ['Etapas concluídas', dados.etapas_concluidas.length],
    ['Contatos com a empresa', dados.contatos_com_cliente]
  ];
  const topo = (num, titulo) => `<div class="topo"><div><div class="num">${num}</div><h2>${titulo}</h2></div><img src="${base}/logo-bege.png" alt="Cavalcante Pinheiro Advocacia"></div>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório mensal · ${esc(c.nome)} · ${nomeMes}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Nunito:wght@400;600;700;800&display=swap');
@font-face{font-family:'HeadingSerif';font-weight:400 800;src:url('https://fonts.gstatic.com/s/ebgaramond/v33/SlGUmQSNjdsmc35JDF1K5GR1SDk_YAPI.woff2') format('woff2');unicode-range:U+00CA,U+00EA}
:root{--v:#1f3e3c;--v2:#2b5050;--b:#a7a897;--c:#f2fdff;--cinza:#5d6b69;--linha:#dcdfd6}
@page{size:A4;margin:16mm 15mm 18mm}@page:first{margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:'Nunito',sans-serif;color:var(--v);font-size:10pt;line-height:1.55;background:#fff}
h1,h2,h3{font-family:'HeadingSerif','Cormorant Garamond',Georgia,serif;color:var(--v);font-weight:600}
h2{font-size:21pt;margin:0 0 4mm;line-height:1.15}h3{font-size:13.5pt;margin:6mm 0 2mm}
p{margin:0 0 3mm;text-align:justify}
.capa{height:297mm;width:210mm;background:var(--v);color:#fff;position:relative;padding:24mm 20mm;page-break-after:always;overflow:hidden}
.capa .logo{height:17mm}.capa .tag{margin-top:60mm;font-size:9pt;letter-spacing:.35em;text-transform:uppercase;color:var(--b)}
.capa h1{color:#fff;font-size:36pt;font-weight:500;line-height:1.08;margin:5mm 0 8mm}
.capa .cliente{font-size:13pt;font-weight:700}.capa .rodape{position:absolute;bottom:20mm;left:20mm;right:20mm;font-size:8.5pt;color:var(--b);border-top:1px solid rgba(167,168,151,.4);padding-top:4mm}
.capa .aro{position:absolute;right:-40mm;top:-30mm;width:150mm;height:150mm;border-radius:50%;border:1px solid rgba(167,168,151,.35)}
.secao{page-break-before:always}.topo{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1.5px solid var(--v2);padding-bottom:3mm;margin-bottom:6mm}
.topo .num{font-size:8pt;letter-spacing:.3em;text-transform:uppercase;color:#8d8f7d;font-weight:800}.topo img{height:8mm}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin:3mm 0 6mm}
.kpi{background:var(--c);border:1px solid var(--linha);border-radius:2.5mm;padding:4mm}.kpi .r{font-size:7.5pt;text-transform:uppercase;letter-spacing:.1em;color:var(--cinza);font-weight:800}
.kpi .v{font-family:'HeadingSerif','Cormorant Garamond',serif;font-size:24pt;line-height:1.1;margin-top:1mm}
.dest li{margin-bottom:1.5mm}.card{border:1px solid var(--linha);border-radius:2.5mm;padding:4.5mm 5mm;margin-bottom:4mm;page-break-inside:avoid}
.card h3{margin-top:0}.card .rot{font-size:7.5pt;text-transform:uppercase;letter-spacing:.1em;color:var(--cinza);font-weight:800;margin-top:2mm}
.tl{border-left:2px solid var(--b);padding-left:5mm}.tl div{margin-bottom:2.5mm}.tl b{display:inline-block;min-width:14mm}
.sobre{display:grid;grid-template-columns:1fr 62mm;gap:6mm;align-items:start}.sobre img{width:100%;border-radius:2.5mm}
.estrelas{color:#b08d3c;letter-spacing:.1em}.depo{font-style:italic;margin-bottom:2mm}
.servicos span{display:inline-block;border:1px solid var(--b);border-radius:99px;padding:1mm 3mm;margin:0 1.5mm 1.5mm 0;font-size:8.5pt}
.fim{background:var(--v);color:#fff;border-radius:2.5mm;padding:6mm;margin-top:6mm}.fim h3{color:#fff;margin-top:0}
.barra{position:fixed;top:12px;right:12px;display:flex;gap:8px;font-family:'Nunito',sans-serif;z-index:9}
.barra button{background:#1f3e3c;color:#fff;border:0;border-radius:8px;padding:10px 14px;font-weight:700;cursor:pointer}
.aviso{background:#fff7e0;border:1px solid #e6c97a;color:#5c4a12;padding:10px 14px;font-size:9.5pt;margin:12px;border-radius:8px}
@media print{.barra,.aviso{display:none}}
</style></head><body>
<div class="barra"><button onclick="window.print()">Salvar em PDF</button></div>
<div class="aviso">Rascunho gerado pela Cecília a partir dos registros do sistema. Revise e ajuste o texto clicando nele antes de salvar o PDF e enviar ao cliente. Este aviso não sai no PDF.</div>
<div contenteditable="true">
<section class="capa"><div class="aro"></div><img class="logo" src="${base}/logo-oficial-01.png" alt="Cavalcante Pinheiro Advocacia">
<div class="tag">Relatório mensal</div><h1>O que fizemos por você em ${nomeMes}</h1><div class="cliente">${esc(c.nome)}</div>
<div class="rodape">Cavalcante Pinheiro Advocacia · Documento confidencial</div></section>
<section class="secao">${topo('01 · Resumo do mês', `O que avançou em ${NOMES_MES[m - 1]}`)}
<div class="kpis">${kpis.map(([r, v]) => `<div class="kpi"><div class="r">${r}</div><div class="v">${v}</div></div>`).join('')}</div>
${String(r.resumo || '').split(/\n+/).map(p => `<p>${esc(p)}</p>`).join('')}
${(r.destaques || []).length ? `<h3>Destaques</h3><ul class="dest">${r.destaques.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}</section>
${(r.frentes || []).length ? `<section class="secao">${topo('02 · Frentes de trabalho', 'Cada avanço, frente a frente')}
${r.frentes.map(f => `<div class="card"><h3>${esc(f.titulo)}</h3><div class="rot">O que aconteceu</div><p>${esc(f.o_que_aconteceu)}</p><div class="rot">O que significa para a empresa</div><p>${esc(f.o_que_significa)}</p><div class="rot">Próximo passo</div><p>${esc(f.proximo_passo)}</p></div>`).join('')}</section>` : ''}
<section class="secao">${topo('03 · Linha do tempo', 'O mês em sequência')}
<div class="tl">${(r.linha_do_tempo || []).map(e => `<div><b>${esc(e.data)}</b> ${esc(e.evento)}</div>`).join('') || '<div>Sem eventos registrados no mês.</div>'}</div>
<h3>Próximos passos</h3><ul class="dest">${(r.proximos_passos || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul></section>
<section class="secao">${topo('04 · Sobre o escritório', 'Cavalcante Pinheiro Advocacia')}
<div class="sobre"><div><p>${esc(sobre)}</p>
<p class="estrelas">★★★★★ <span style="color:var(--v)">5,0 no Google · 14 avaliações</span></p>
${depo.map(d => `<p class="depo">“${esc(d[1])}” <span style="font-style:normal">(${esc(d[2])})</span></p>`).join('')}
<div class="servicos"><span>Transação Tributária</span><span>Recuperação de Créditos</span><span>Planejamento Tributário</span><span>Gestão de Passivo</span><span>Contencioso Judicial</span></div></div>
<img src="${base}/foto-escritorio.jpg" alt="Escritório Cavalcante Pinheiro"></div>
<div class="fim"><h3>Fale com a nossa equipe</h3>Mariana Pinheiro, OAB/BA nº 49.675 · Empresarial Mundo Plaza, sala 1006, Caminho das Árvores, Salvador/BA<br>(71) 99110-2804 · mariana@cavalcantepinheiroadv.com.br</div></section>
</div></body></html>`;
}

async function relatorio(usuario, body, base) {
  const c = await clienteDaCarteira(usuario, body.cliente_id);
  if (!c) return { status: 403, json: { erro: 'Cliente fora da sua carteira.' } };
  const mes = /^\d{4}-\d{2}$/.test(body.mes || '') ? body.mes : hojeBahia().slice(0, 7);
  const dados = await dadosDoMes(c, mes);
  const instrucao = `Escreva o relatório mensal de ${mes} para o cliente ${c.nome}, usando a ferramenta relatorio_mensal.
Use SOMENTE os dados abaixo. Não invente andamento, prazo, valor nem resultado. Traduza os andamentos processuais para linguagem simples.
Não cite nomes de pessoas da equipe, horas trabalhadas, valores de honorários ou pagamentos. Não cite o tamanho da equipe.
Se os dados forem poucos, seja breve e honesto: diga o que foi acompanhado e marque sem_movimento = true.
DADOS DO MÊS:\n${JSON.stringify(dados)}`;
  const r = await claude({ system: PERSONAS.cecilia, messages: [{ role: 'user', content: instrucao }], tool: FERRAMENTA_RELATORIO, max_tokens: 6000 });
  return { status: 200, json: { html: htmlRelatorio(c, mes, r, dados, base), sem_movimento: !!r.sem_movimento } };
}

// ── Entrada ────────────────────────────────────────────────────────────────
module.exports = async (req, res) => {
  cabecalhos(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });
  const usuario = await validarSessao(req);
  if (!usuario) return res.status(401).json({ erro: 'Sessão inválida. Entre de novo no sistema.' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const base = `https://${req.headers.host || 'sistemacp.vercel.app'}`;
  try {
    if (body.acao === 'pagamentos') return res.status(200).json({ por_cliente: await situacaoPagamentos(usuario), admin: !!usuario.is_admin });
    if (body.acao === 'cecilia') { const r = await cecilia(usuario, body); return res.status(r.status).json(r.json); }
    if (body.acao === 'relatorio') { const r = await relatorio(usuario, body, base); return res.status(r.status).json(r.json); }
    if (body.acao === 'asaas_status') {
      // Diagnóstico das chaves do Asaas (só administradora). Nunca devolve a chave, só o resultado.
      if (!usuario.is_admin) return res.status(403).json({ erro: 'Só a administradora.' });
      const chaves = { escritorio: process.env.ASAAS_KEY_ESCRITORIO, pessoal: process.env.ASAAS_KEY_PESSOAL };
      const out = {};
      for (const [nome, key] of Object.entries(chaves)) {
        if (!key) { out[nome] = { configurada: false }; continue; }
        const teste = async (rota) => {
          const r = await fetch(`${ASAAS}/${rota}`, { headers: { access_token: key } }).catch(e => ({ status: 0, text: async () => String(e) }));
          let detalhe = '';
          let total = null;
          try { const t = await r.text(); const j = JSON.parse(t); total = j.totalCount ?? null; detalhe = (j.errors || []).map(e => e.code + ': ' + e.description).join('; '); } catch (e) {}
          return { http: r.status, total, erro: detalhe || null };
        };
        out[nome] = { configurada: true, ambiente: key.includes('_hmlg_') ? 'sandbox' : 'produção',
          clientes: await teste('customers?limit=1'), assinaturas: await teste('subscriptions?limit=1&status=ACTIVE'), cobrancas: await teste('payments?limit=1') };
        if (body.detalhar) {
          const r = await fetch(`${ASAAS}/subscriptions?status=ACTIVE&limit=100`, { headers: { access_token: key } }).then(x => x.json()).catch(() => ({}));
          out[nome].ativas = await Promise.all((r.data || []).map(async a => {
            const c = await fetch(`${ASAAS}/customers/${a.customer}`, { headers: { access_token: key } }).then(x => x.json()).catch(() => ({}));
            return { customer: a.customer, nome: c.name || null, cpfCnpj: c.cpfCnpj || null, vencimento: a.nextDueDate };
          }));
        }
      }
      return res.status(200).json(out);
    }
    if (body.acao === 'mensalidades') {
      if (!usuario.is_admin) return res.status(403).json({ erro: 'Só a administradora.' });
      return res.status(200).json(await mensalidades(body));
    }
    if (body.acao === 'agenda') { const r = await require('./_agenda.js').agenda(usuario, body); return res.status(r.status).json(r.json); }
    return res.status(400).json({ erro: 'Ação desconhecida.' });
  } catch (e) {
    return res.status(500).json({ erro: String(e.message || e).slice(0, 200) });
  }
};
