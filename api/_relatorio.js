// api/_relatorio.js — Relatório numérico do comercial para o Guto e para o resumo semanal
// Acesso: GET/POST /api/relatorio?dias=7 com o cabeçalho x-relatorio-chave (variável RELATORIO_CHAVE no Vercel).
// Devolve SÓ números agrupados (sem nome, telefone, CNPJ ou empresa), comparando o período
// atual com o anterior de mesmo tamanho. Chamado de dentro do api/db.js (limite de funções do Vercel).

const crypto = require('crypto');
const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';

const NIVEL_CRM = { novo:0, contato_tentado:1, contato_feito:2, reuniao_agendada:3, proposta_enviada:4, convertido:5, perdido:0 };
const NIVEL_CAP = { novo:0, contato_tentado:1, em_conversa:2, reuniao_agendada:3, reuniao_realizada:3, proposta_enviada:4, convertido:5, agora_nao:0, desqualificado:0 };
const ROTULO_CRM = { 'Novo':'novo','Contato Tentado':'contato_tentado','Contato Feito':'contato_feito','Reunião Agendada':'reuniao_agendada','Proposta Enviada':'proposta_enviada','Convertido':'convertido','Perdido':'perdido' };
const ETAPAS = ['entrou','abordado','em_conversa','reuniao','proposta','contrato'];

function chaveValida(recebida, esperada) {
  if (!recebida || !esperada) return false;
  const a = Buffer.from(String(recebida)), b = Buffer.from(String(esperada));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function buscar(SH, tabela, query) {
  const r = await fetch(`${SB_URL}/rest/v1/${tabela}?${query}`, { headers: SH });
  if (!r.ok) throw new Error(`${tabela}: ${r.status}`);
  return r.json();
}

const dentro = (iso, ini, fim) => { if (!iso) return false; const d = new Date(iso); return d >= ini && d < fim; };
const soma = (obj, k, n = 1) => { const c = k || 'não informado'; obj[c] = (obj[c] || 0) + n; };
const funilVazio = () => Object.fromEntries(ETAPAS.map(e => [e, 0]));
function acumular(funil, nivel) { ETAPAS.forEach((e, i) => { if (nivel >= i) funil[e]++; }); }

function produtoPadrao(t) {
  const x = String(t || '').toLowerCase();
  if (!x) return 'não informado';
  if (/transa|d[eé]bito|d[ií]vida|pgfn/.test(x)) return 'Transação tributária';
  if (/equipara|cl[ií]nica|m[eé]dic|hospital/.test(x)) return 'Equiparação hospitalar';
  if (/recupera|cr[eé]dito/.test(x)) return 'Recuperação de créditos';
  if (/planejamento|regime/.test(x)) return 'Planejamento tributário';
  if (/execu|defesa|penhora|bloqueio/.test(x)) return 'Execução fiscal e defesa';
  if (/simples|cbs|das\b/.test(x)) return 'Simples Nacional';
  if (/contencioso|auto de infra|carf/.test(x)) return 'Contencioso e defesas administrativas';
  return 'Outro';
}

function campanhaDe(l) {
  if (l.utm_campaign) return l.utm_campaign;
  const p = String(l.ref || '').split('-');
  return p[1] || (l.ref ? l.ref : 'sem campanha');
}

function calcular(dados, ini, fim) {
  const { crm, interacoes, cap, eventos } = dados;
  const agora = new Date();

  // ── Captação (campanhas, não comissionada) ──
  const evPorLead = {};
  eventos.forEach(e => (evPorLead[e.lead_id] = evPorLead[e.lead_id] || []).push(e));
  const capEntraram = cap.filter(l => dentro(l.criado_em, ini, fim));
  const capFunil = funilVazio(), porCanal = {}, porCampanha = {}, porProduto = {};
  capEntraram.forEach(l => {
    let n = NIVEL_CAP[l.status] ?? 0;
    if (l.primeiro_contato_em) n = Math.max(n, 1);
    if (l.reuniao_em) n = Math.max(n, 3);
    if (l.proposta_em) n = Math.max(n, 4);
    if (l.contrato_em) n = Math.max(n, 5);
    (evPorLead[l.id] || []).forEach(e => { if (e.para && NIVEL_CAP[e.para] != null) n = Math.max(n, NIVEL_CAP[e.para]); });
    acumular(capFunil, n);
    soma(porCanal, l.canal); soma(porCampanha, campanhaDe(l)); soma(porProduto, produtoPadrao(l.produto));
  });
  const tempos = capEntraram.filter(l => l.primeiro_contato_em)
    .map(l => (new Date(l.primeiro_contato_em) - new Date(l.criado_em)) / 36e5).filter(h => h >= 0);
  const capContratos = cap.filter(l => l.status === 'convertido' && dentro(l.contrato_em && l.contrato_em + 'T12:00:00', ini, fim));
  const evPeriodo = eventos.filter(e => dentro(e.criado_em, ini, fim));

  // ── Prospecção (CRM comissionado) ──
  const histPorLead = {};
  interacoes.forEach(i => { if (i.criado_por === 'Sistema' && /Etapa alterada/.test(i.descricao || '')) (histPorLead[i.lead_id] = histPorLead[i.lead_id] || []).push(i); });
  const crmEntraram = crm.filter(l => dentro(l.created_at, ini, fim));
  const crmFunil = funilVazio(), crmPorProduto = {}, crmPorPorte = {}, crmPorLista = {};
  crmEntraram.forEach(l => {
    let n = NIVEL_CRM[l.etapa] ?? 0;
    (histPorLead[l.id] || []).forEach(h => { const m = /para "([^"]+)"/.exec(h.descricao || ''); if (m && ROTULO_CRM[m[1]]) n = Math.max(n, NIVEL_CRM[ROTULO_CRM[m[1]]] ?? 0); });
    acumular(crmFunil, n);
    soma(crmPorProduto, l.produto || (l.modalidade_transacao ? 'Transação tributária' : 'não informado')); soma(crmPorPorte, l.porte); soma(crmPorLista, l.lista);
  });
  const respCrm = {}; crm.forEach(l => respCrm[l.id] = l.responsavel);
  const acoesPorTipo = {}, mudancas = {}, porPessoa = {};
  const pessoa = (q) => (porPessoa[q || 'sem responsável'] = porPessoa[q || 'sem responsável'] || { abordagens:0, reunioes:0, propostas:0, contratos:0 });
  interacoes.filter(i => dentro(i.created_at, ini, fim)).forEach(i => {
    if (i.criado_por === 'Sistema') {
      const m = /para "([^"]+)"/.exec(i.descricao || ''); const k = m && ROTULO_CRM[m[1]];
      if (k) { soma(mudancas, k); const p = pessoa(respCrm[i.lead_id]);
        if (k === 'reuniao_agendada') p.reunioes++; if (k === 'proposta_enviada') p.propostas++; if (k === 'convertido') p.contratos++; }
    } else {
      soma(acoesPorTipo, i.tipo);
      if (['ligacao','whatsapp','email'].includes(i.tipo)) pessoa(i.criado_por || respCrm[i.lead_id]).abordagens++;
    }
  });
  evPeriodo.forEach(e => {
    const p = pessoa(e.criado_por);
    if (e.tipo === 'whatsapp') p.abordagens++;
    if (e.tipo === 'etapa' && ['reuniao_agendada','reuniao_realizada'].includes(e.para)) p.reunioes++;
    if (e.tipo === 'etapa' && e.para === 'proposta_enviada') p.propostas++;
  });
  capContratos.forEach(l => pessoa(l.responsavel).contratos++);
  const hoje = agora.toISOString().slice(0, 10);

  return {
    captacao: {
      entraram: capEntraram.length, por_canal: porCanal, por_campanha: porCampanha, por_produto: porProduto,
      funil: capFunil,
      primeira_resposta_media_horas: tempos.length ? Math.round(tempos.reduce((a, b) => a + b, 0) / tempos.length * 10) / 10 : null,
      contratos: capContratos.length,
      valor_contratos: capContratos.reduce((s, l) => s + (Number(l.valor_contrato) || 0), 0),
      acoes: { whatsapp: evPeriodo.filter(e => e.tipo === 'whatsapp').length, mudancas_de_etapa: evPeriodo.filter(e => e.tipo === 'etapa').length, registros_manuais: evPeriodo.filter(e => e.tipo === 'registro').length }
    },
    prospeccao: {
      entraram: crmEntraram.length, por_produto: crmPorProduto, por_porte: crmPorPorte, por_lista: crmPorLista,
      funil: crmFunil, acoes_por_tipo: acoesPorTipo, mudancas_de_etapa: mudancas
    },
    por_pessoa: porPessoa,
    situacao_atual: {
      captacao_sem_resposta_24h: cap.filter(l => l.status === 'novo' && (agora - new Date(l.criado_em)) > 24 * 36e5).length,
      captacao_em_andamento: cap.filter(l => ['contato_tentado','em_conversa','reuniao_agendada','reuniao_realizada','proposta_enviada'].includes(l.status)).length,
      prospeccao_followups_atrasados: crm.filter(l => l.proximo_followup && l.proximo_followup < hoje && !['convertido','perdido'].includes(l.etapa)).length,
      prospeccao_na_fila: crm.filter(l => l.etapa === 'novo').length
    }
  };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const chave = req.headers['x-relatorio-chave'];
  if (!chaveValida(chave, process.env.RELATORIO_CHAVE)) return res.status(401).json({ erro: 'Chave inválida.' });
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!SERVICE_KEY) return res.status(500).json({ erro: 'Configuração ausente.' });

  const dias = Math.min(Math.max(parseInt((req.query && req.query.dias) || '7', 10) || 7, 1), 365);
  const fim = new Date(), ini = new Date(fim - dias * 864e5), iniAnt = new Date(ini - dias * 864e5);
  const SH = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
  const desde = iniAnt.toISOString();

  try {
    const [crm, interacoes, cap, eventos] = await Promise.all([
      buscar(SH, 'leads', 'select=id,created_at,etapa,responsavel,porte,produto,lista,modalidade_transacao,proximo_followup&limit=20000'),
      buscar(SH, 'leads_interacoes', `select=lead_id,tipo,descricao,criado_por,created_at&created_at=gte.${desde}&limit=50000`),
      buscar(SH, 'leads_campanha', 'select=id,criado_em,status,canal,produto,ref,utm_campaign,responsavel,primeiro_contato_em,reuniao_em,proposta_em,contrato_em,valor_contrato&limit=20000'),
      buscar(SH, 'leads_campanha_eventos', `select=lead_id,tipo,para,criado_por,criado_em&criado_em=gte.${desde}&limit=50000`)
    ]);
    const dados = { crm, interacoes, cap, eventos };
    return res.status(200).json({
      gerado_em: fim.toISOString(),
      periodo: { dias, inicio: ini.toISOString(), fim: fim.toISOString() },
      atual: calcular(dados, ini, fim),
      anterior: calcular(dados, iniAnt, ini),
      observacao: 'Somente números agregados. Etapas do funil: entrou, abordado, em_conversa, reuniao, proposta, contrato (coorte de leads que entraram no período).'
    });
  } catch (e) {
    return res.status(500).json({ erro: 'Falha ao montar o relatório: ' + e.message });
  }
};
