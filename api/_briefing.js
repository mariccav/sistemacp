// api/_briefing.js — Dados do briefing diário de gestão da Mariana Pinheiro
// Acesso: GET /api/briefing com o cabeçalho x-briefing-chave (variável BRIEFING_CHAVE no Vercel).
// Junta numa resposta só: tarefas e horas da equipe, prazos de transação, follow-ups, diligências,
// Asaas (vencidos, a vencer, recebidos) e contratos aguardando assinatura no ClickSign.
// Traz nomes de clientes: a chave é exclusiva da rotina do briefing, que envia só para a Mariana.
// Chamado de dentro do api/db.js (limite de funções do Vercel).

const crypto = require('crypto');
const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';
const ASAAS = 'https://api.asaas.com/v3';
const CLICKSIGN = 'https://app.clicksign.com/api/v3';
const EQUIPE = ['Mariana Pinheiro', 'Diana', 'Jade', 'Mariana Barboza', 'Laila Costa'];
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

function chaveValida(recebida, esperada) {
  if (!recebida || !esperada) return false;
  const a = Buffer.from(String(recebida)), b = Buffer.from(String(esperada));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Datas sempre no fuso da Bahia (UTC-3, sem horário de verão)
const bahia = (d = new Date()) => new Date(d.getTime() - 3 * 36e5);
const iso = d => d.toISOString().slice(0, 10);
const somaDias = (s, n) => iso(new Date(new Date(s + 'T12:00:00Z').getTime() + n * 864e5));
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
const diaSemana = s => new Date(s + 'T12:00:00Z').getUTCDay();

function ultimoDiaUtil(hoje) {
  let d = somaDias(hoje, -1);
  while ([0, 6].includes(diaSemana(d))) d = somaDias(d, -1);
  return d;
}

function diasUteisRestantes(hoje) {
  const [a, m] = hoje.split('-').map(Number);
  const fim = iso(new Date(Date.UTC(a, m, 0)));
  let n = 0;
  for (let d = hoje; d <= fim; d = somaDias(d, 1)) if (![0, 6].includes(diaSemana(d))) n++;
  return n;
}

async function buscar(SH, tabela, query) {
  const r = await fetch(`${SB_URL}/rest/v1/${tabela}?${query}`, { headers: SH });
  if (!r.ok) throw new Error(`${tabela}: ${r.status}`);
  return r.json();
}
const seguro = p => p.catch(e => ({ _erro: e.message }));
const lista = x => (Array.isArray(x) ? x : []);

// Compara responsável pelo primeiro nome, para "Diana" casar com "Diana C." e vice-versa
function dono(resp) {
  const r = String(resp || '').trim().toLowerCase();
  if (!r) return null;
  const exato = EQUIPE.find(n => n.toLowerCase() === r);
  if (exato) return exato;
  if (r.includes('barboza')) return 'Mariana Barboza';
  if (r.includes('pinheiro')) return 'Mariana Pinheiro';
  return EQUIPE.find(n => n.split(' ')[0].toLowerCase() === r.split(' ')[0]) || resp;
}

async function asaasGet(key, caminho) {
  if (!key) return [];
  const r = await fetch(`${ASAAS}${caminho}`, { headers: { access_token: key } });
  if (!r.ok) throw new Error(`Asaas ${caminho.split('?')[0]}: ${r.status}`);
  const d = await r.json();
  return d.data || [];
}

async function financeiro(SH, hoje, ontemUtil) {
  const KEYS = { escritorio: process.env.ASAAS_KEY_ESCRITORIO, pessoal: process.env.ASAAS_KEY_PESSOAL };
  const contas = Object.entries(KEYS).filter(([, k]) => k);
  const em7 = somaDias(hoje, 7);
  const porConta = await Promise.all(contas.map(async ([conta, key]) => {
    const [venc, aVencer, receb] = await Promise.all([
      asaasGet(key, '/payments?status=OVERDUE&limit=100'),
      asaasGet(key, `/payments?status=PENDING&dueDate[ge]=${hoje}&dueDate[le]=${em7}&limit=100`),
      asaasGet(key, `/payments?paymentDate[ge]=${ontemUtil}&paymentDate[le]=${somaDias(hoje, -1)}&limit=100`)
    ]);
    const marca = p => ({ ...p, _conta: conta });
    return { venc: venc.map(marca), aVencer: aVencer.map(marca), receb: receb.filter(p => ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(p.status)).map(marca) };
  }));
  const todos = k => porConta.flatMap(c => c[k]);
  const venc = todos('venc'), aVencer = todos('aVencer'), receb = todos('receb');

  // Nome do cliente: primeiro pelo cadastro do sistema, depois pelo Asaas (no máximo 25 consultas)
  const ids = [...new Set([...venc, ...aVencer, ...receb].map(p => p.customer).filter(Boolean))];
  const nomes = {};
  if (ids.length) {
    lista(await seguro(buscar(SH, 'clientes', `asaas_id=in.(${ids.join(',')})&select=asaas_id,nome`))).forEach(c => { nomes[c.asaas_id] = c.nome; });
    const contaDe = {}; [...venc, ...aVencer, ...receb].forEach(p => { contaDe[p.customer] = contaDe[p.customer] || p._conta; });
    await Promise.all(ids.filter(id => !nomes[id]).slice(0, 25).map(async id => {
      const r = await fetch(`${ASAAS}/customers/${id}`, { headers: { access_token: KEYS[contaDe[id]] } }).catch(() => null);
      if (r && r.ok) { const c = await r.json(); if (c.name) nomes[id] = c.name; }
    }));
  }

  const item = p => ({
    cliente: nomes[p.customer] || p.description || 'Cliente sem nome',
    valor: p.value, vencimento: p.dueDate, conta: p._conta,
    descricao: p.description || null, link: p.invoiceUrl || null
  });
  // A pedido da Mariana: vencidos há mais de 60 dias ficam fora do briefing
  const vencidos = venc.map(p => ({ ...item(p), dias_atraso: diasEntre(p.dueDate, hoje) }))
    .filter(p => p.dias_atraso <= 60)
    .sort((a, b) => b.dias_atraso - a.dias_atraso);
  const soma = arr => Math.round(arr.reduce((s, p) => s + (p.valor || 0), 0) * 100) / 100;
  return {
    vencidos, total_vencido: soma(vencidos),
    vencem_7_dias: aVencer.map(item).sort((a, b) => a.vencimento.localeCompare(b.vencimento)), total_a_vencer: soma(aVencer.map(item)),
    recebidos_desde_ultimo_dia_util: receb.map(p => ({ ...item(p), pago_em: p.paymentDate })), total_recebido: soma(receb.map(item))
  };
}

async function clicksign() {
  const TOKEN = process.env.CLICKSIGN_TOKEN;
  if (!TOKEN) return { erro: 'CLICKSIGN_TOKEN ausente' };
  const H = { Authorization: TOKEN, Accept: 'application/vnd.api+json' };
  const r = await fetch(`${CLICKSIGN}/envelopes?filter[status]=running&page[size]=50`, { headers: H });
  if (!r.ok) return { erro: `ClickSign ${r.status}` };
  const envs = (await r.json()).data || [];
  const hoje = iso(bahia());
  const pendentes = await Promise.all(envs.slice(0, 30).map(async e => {
    const a = e.attributes || {};
    let signatarios = [];
    const rs = await fetch(`${CLICKSIGN}/envelopes/${e.id}/signers`, { headers: H }).catch(() => null);
    if (rs && rs.ok) signatarios = ((await rs.json()).data || []).map(s => (s.attributes || {}).name).filter(Boolean);
    const criado = String(a.created || a.created_at || '').slice(0, 10) || null;
    return {
      documento: a.name || 'Envelope sem nome', enviado_em: criado,
      dias_parado: criado ? diasEntre(criado, hoje) : null,
      prazo: String(a.deadline_at || '').slice(0, 10) || null, signatarios
    };
  }));
  return { pendentes: pendentes.sort((x, y) => (y.dias_parado || 0) - (x.dias_parado || 0)) };
}

// Contratos assinados nos últimos 45 dias cujo cliente não tem cobrança criada desde a assinatura
async function contratosSemCobranca(SH, hoje) {
  const desde = somaDias(hoje, -45);
  const cts = lista(await seguro(buscar(SH, 'contratos', `status=eq.assinado&created_at=gte.${desde}&select=*,clientes(nome,asaas_id)&limit=50`)));
  const KEYS = [process.env.ASAAS_KEY_ESCRITORIO, process.env.ASAAS_KEY_PESSOAL].filter(Boolean);
  const out = [];
  for (const c of cts.slice(0, 15)) {
    const cli = c.clientes || {};
    const data = String(c.created_at || '').slice(0, 10);
    let tem = false;
    if (cli.asaas_id) {
      for (const k of KEYS) {
        const p = await asaasGet(k, `/payments?customer=${cli.asaas_id}&dateCreated[ge]=${data}&limit=1`).catch(() => []);
        if (p.length) { tem = true; break; }
      }
    }
    if (!tem) out.push({ cliente: cli.nome || c.cliente_nome || 'Cliente', valor: c.valor || null, desde: data, sem_cadastro_asaas: !cli.asaas_id });
  }
  return out;
}

// Monta os dados do briefing. Usado pela rota /api/briefing e pelo envio automático (_briefing-envio.js).
async function montarDados() {
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!SERVICE_KEY) throw new Error('Configuração ausente.');
  const SH = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

  const agora = bahia();
  const hoje = iso(agora), d3 = somaDias(hoje, 3), d7 = somaDias(hoje, 7);
  const ontemUtil = ultimoDiaUtil(hoje);
  const iniHoras = `${ontemUtil}T03:00:00Z`, fimHoras = `${hoje}T03:00:00Z`; // meia-noite na Bahia
  const dSem = diaSemana(hoje), iniSemana = somaDias(hoje, -((dSem + 6) % 7));

  const [tarefas, sessoes, sessoesSem, abertas, prazosTr, dilig, followups, capSemResposta, agendaSis, fin, cs, semCobranca] = await Promise.all([
    seguro(buscar(SH, 'tarefas_astrea', 'status=neq.concluido&select=id,titulo,responsavel,cliente,prazo,prazo_fatal,status&limit=1000')),
    seguro(buscar(SH, 'sessoes', `inicio=gte.${iniHoras}&inicio=lt.${fimHoras}&fim=not.is.null&select=colaboradora,duracao_minutos,tipo_atividade`)),
    seguro(buscar(SH, 'sessoes', `inicio=gte.${iniSemana}T03:00:00Z&fim=not.is.null&select=colaboradora,duracao_minutos`)),
    seguro(buscar(SH, 'sessoes', 'fim=is.null&select=colaboradora,inicio')),
    seguro(buscar(SH, 'transacoes_prazos', `concluido=eq.false&data_prazo=lte.${d7}&select=descricao,data_prazo,transacao_id&order=data_prazo.asc&limit=100`)),
    seguro(buscar(SH, 'diligencias', `data_agendada=gte.${hoje}&data_agendada=lte.${d3}&select=*&order=data_agendada.asc&limit=50`)),
    seguro(buscar(SH, 'leads', `proximo_followup=lte.${hoje}&etapa=not.in.(convertido,Convertido,perdido,Perdido)&select=razao_social,responsavel,proximo_followup,etapa&order=proximo_followup.asc&limit=500`)),
    seguro(buscar(SH, 'leads_campanha', `status=eq.novo&criado_em=lt.${new Date(Date.now() - 864e5).toISOString()}&select=nome,empresa,produto,criado_em,responsavel&limit=50`)),
    seguro(buscar(SH, 'agenda', `data_inicio=gte.${hoje}T00:00:00&data_inicio=lte.${d3}T23:59:59&select=*&order=data_inicio.asc&limit=50`)),
    financeiro(SH, hoje, ontemUtil).catch(e => ({ erro: e.message })),
    clicksign().catch(e => ({ erro: e.message })),
    contratosSemCobranca(SH, hoje).catch(e => [{ erro: e.message }])
  ]);

  const pessoa = nome => ({ nome, horas_ultimo_dia_util_min: 0, horas_semana_min: 0, cronometro_aberto: false, atividades: {}, tarefas: { atrasadas: [], hoje: [], proximos_3_dias: [], abertas: 0 }, followups_atrasados: 0, followups_hoje: 0 });
  const equipe = Object.fromEntries(EQUIPE.map(n => [n, pessoa(n)]));
  const de = nome => equipe[dono(nome)] || (equipe[nome] = pessoa(nome));

  lista(sessoes).forEach(s => { const p = de(s.colaboradora); p.horas_ultimo_dia_util_min += s.duracao_minutos || 0; if (s.tipo_atividade) p.atividades[s.tipo_atividade] = (p.atividades[s.tipo_atividade] || 0) + (s.duracao_minutos || 0); });
  lista(sessoesSem).forEach(s => { de(s.colaboradora).horas_semana_min += s.duracao_minutos || 0; });
  lista(abertas).forEach(s => { if (s.inicio < fimHoras) de(s.colaboradora).cronometro_aberto = true; });

  const semResp = [];
  lista(tarefas).forEach(t => {
    const p = t.responsavel ? de(t.responsavel) : null;
    const prazo = t.prazo_fatal || t.prazo;
    const resumo = { titulo: t.titulo, cliente: t.cliente || null, prazo, fatal: !!t.prazo_fatal };
    if (!p) { if (prazo && prazo <= d3) semResp.push(resumo); return; }
    p.tarefas.abertas++;
    if (!prazo) return;
    if (prazo < hoje) p.tarefas.atrasadas.push({ ...resumo, dias_atraso: diasEntre(prazo, hoje) });
    else if (prazo === hoje) p.tarefas.hoje.push(resumo);
    else if (prazo <= d3) p.tarefas.proximos_3_dias.push(resumo);
  });
  Object.values(equipe).forEach(p => {
    p.tarefas.atrasadas.sort((a, b) => b.dias_atraso - a.dias_atraso);
    // Mais de 10h num dia costuma ser cronômetro esquecido ligado, não jornada real
    p.horas_suspeitas = p.horas_ultimo_dia_util_min > 600;
  });

  const idsTr = [...new Set(lista(prazosTr).map(p => p.transacao_id).filter(Boolean))];
  const casos = {};
  if (idsTr.length) lista(await seguro(buscar(SH, 'transacoes', `id=in.(${idsTr.join(',')})&select=id,cliente_nome,etapa`))).forEach(t => { casos[t.id] = t.cliente_nome; });

  lista(followups).forEach(l => { const p = de(l.responsavel || 'Sem responsável'); if (l.proximo_followup < hoje) p.followups_atrasados++; else p.followups_hoje++; });

  const erros = Object.entries({ tarefas, sessoes, prazosTr, dilig, followups, capSemResposta, agendaSis })
    .filter(([, v]) => v && v._erro).map(([k, v]) => `${k}: ${v._erro}`);
  if (fin.erro) erros.push('financeiro: ' + fin.erro);
  if (cs.erro) erros.push('clicksign: ' + cs.erro);

  return {
    gerado_em: new Date().toISOString(),
    calendario: {
      hoje, dia_semana: DIAS[dSem], dia_do_mes: Number(hoje.slice(8)), dias_uteis_restantes_no_mes: diasUteisRestantes(hoje),
      horas_referem_se_a: ontemUtil + (dSem === 1 ? ' (sexta; fim de semana não incluído)' : '')
    },
    equipe: Object.values(equipe),
    tarefas_sem_responsavel_ate_3_dias: semResp,
    transacao_prazos: lista(prazosTr).map(p => ({ descricao: p.descricao, data: p.data_prazo, transacao: casos[p.transacao_id] || null, atrasado: p.data_prazo < hoje })),
    diligencias_3_dias: lista(dilig),
    captacao_sem_resposta_24h: lista(capSemResposta),
    agenda_sistema_3_dias: lista(agendaSis).map(a => ({ titulo: a.titulo || a.descricao, inicio: a.data_inicio, responsavel: a.responsavel || null })),
    financeiro: fin,
    contratos_aguardando_assinatura: cs,
    contratos_assinados_sem_cobranca: semCobranca,
    erros
  };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (!chaveValida(req.headers['x-briefing-chave'], process.env.BRIEFING_CHAVE)) return res.status(401).json({ erro: 'Chave inválida.' });
  try {
    return res.status(200).json(await montarDados());
  } catch (e) {
    return res.status(500).json({ erro: e.message });
  }
};
module.exports.montarDados = montarDados;
module.exports.chaveValida = chaveValida;
