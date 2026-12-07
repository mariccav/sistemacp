// api/captura.js — Entrada pública de leads de campanha (captação própria)
// Recebe os formulários do site, das landings e das páginas de campanha e grava
// na tabela leads_campanha (separada do CRM comissionado). Não exige login:
// por isso valida tudo, limita tamanhos, bloqueia robôs e envios repetidos.
// Em seguida espelha o lead na planilha "Leads CP" (backup + e-mail de aviso).

const crypto = require('crypto');

const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';

// Planilha Leads CP (Apps Script): espelho e aviso por e-mail ao comercial
const PLANILHA_ESPELHO = 'https://script.google.com/macros/s/AKfycbw0_wzjaFQZLxXClGh8v8r9_fdmKL6tMM3Sqx3jCRjHL9jDe9rZOzgXs70FrYh43LPE/exec';

const ORIGENS_PERMITIDAS = [
  'https://www.cavalcantepinheiroadv.com.br',
  'https://cavalcantepinheiroadv.com.br',
  'https://paginas.cavalcantepinheiroadv.com.br',
  'https://sistemacp.vercel.app'
];

const CANAIS = new Set(['site','landing','whatsapp','manychat','instagram','anuncio',
  'parceiro_contador','indicacao','evento','outro']);

// Corta, limpa espaços e devolve null quando vazio
function campo(v, max = 200) {
  if (v === undefined || v === null) return null;
  const t = String(v).replace(/\s+/g, ' ').trim().slice(0, max);
  return t || null;
}

function lerCorpo(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === 'object') return b;
  const texto = String(b);
  try { return JSON.parse(texto); } catch {}
  return Object.fromEntries(new URLSearchParams(texto)); // formulário (application/x-www-form-urlencoded)
}

// Campos que já têm coluna própria; todo o resto do formulário vira "respostas extras"
const CONHECIDOS = new Set(['nome','empresa','cnpj','whatsapp','email','produto','assunto','canal','ref','pagina',
  'utm_source','utm_medium','utm_campaign','utm_content','utm_term','gclid','fbclid','faixa','consentimento',
  'site_url','action','rota']);

// Perguntas adicionais do formulário (ex.: faturamento, regime) guardadas em Observações
function respostasExtras(p) {
  const linhas = [];
  for (const [k, v] of Object.entries(p)) {
    if (CONHECIDOS.has(k) || linhas.length >= 20) continue;
    const valor = campo(v, 500);
    if (!valor) continue;
    const rotulo = campo(k, 60).replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase());
    linhas.push(`- ${rotulo}: ${valor}`);
  }
  return linhas.length ? 'Respostas do formulário:\n' + linhas.join('\n') : null;
}

function montarLead(p, pagina) {
  const whatsapp = campo(p.whatsapp, 30);
  const canalInformado = campo(p.canal, 30);
  return {
    nome: campo(p.nome, 120),
    empresa: campo(p.empresa, 160),
    cnpj: campo(p.cnpj, 20),
    whatsapp: whatsapp ? whatsapp.replace(/[^\d+()\s-]/g, '') : null,
    email: campo(p.email, 160),
    produto: campo(p.produto || p.assunto, 120),
    canal: CANAIS.has(canalInformado) ? canalInformado
      : (pagina && /cavalcantepinheiroadv\.com\.br/.test(pagina) && !/paginas\./.test(pagina) ? 'site' : 'landing'),
    ref: campo(p.ref, 120),
    pagina: campo(pagina || p.pagina, 200),
    utm_source: campo(p.utm_source, 80),
    utm_medium: campo(p.utm_medium, 80),
    utm_campaign: campo(p.utm_campaign, 120),
    utm_content: campo(p.utm_content, 120),
    utm_term: campo(p.utm_term, 120),
    gclid: campo(p.gclid, 200),
    fbclid: campo(p.fbclid, 200),
    faixa_qualificacao: campo(p.faixa, 160),
    consentimento: ['on', 'true', '1', 'sim'].includes(String(p.consentimento || '').toLowerCase()),
    observacoes: respostasExtras(p),
    status: 'novo',
    comissionavel: false
  };
}

async function espelharNaPlanilha(lead) {
  try {
    const dados = new URLSearchParams({
      nome: lead.nome || '', empresa: lead.empresa || '', cnpj: lead.cnpj || '',
      whatsapp: lead.whatsapp || '', produto: lead.produto || '',
      utm_source: lead.utm_source || '', utm_campaign: lead.utm_campaign || '',
      utm_content: lead.utm_content || '', ref: lead.ref || '',
      gclid: lead.gclid || '', fbclid: lead.fbclid || '',
      faixa: [lead.faixa_qualificacao, lead.pagina].filter(Boolean).join(' · '),
      consentimento: lead.consentimento ? 'on' : ''
    });
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    await fetch(PLANILHA_ESPELHO, { method: 'POST', body: dados, signal: ctrl.signal });
    clearTimeout(t);
  } catch (e) {
    console.log('[captura] espelho na planilha falhou:', e.message);
  }
}

module.exports = async (req, res) => {
  const origem = req.headers.origin || '';
  if (ORIGENS_PERMITIDAS.includes(origem)) res.setHeader('Access-Control-Allow-Origin', origem);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido.' });

  const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!SERVICE_KEY) return res.status(500).json({ erro: 'Configuração ausente.' });

  const p = lerCorpo(req);

  // Robô: o campo invisível "site_url" só é preenchido por robôs. Responde ok e descarta.
  if (campo(p.site_url)) return res.status(200).json({ ok: true });

  // Página de onde veio: campo enviado pelo formulário ou cabeçalho Referer
  let pagina = campo(p.pagina, 200);
  if (!pagina && req.headers.referer) {
    try { const u = new URL(req.headers.referer); pagina = u.host + u.pathname; } catch {}
  }

  const lead = montarLead(p, pagina);
  if (!lead.nome) return res.status(400).json({ erro: 'Informe o nome.' });
  if (!lead.whatsapp && !lead.email) return res.status(400).json({ erro: 'Informe o WhatsApp ou o e-mail.' });
  if (lead.whatsapp && lead.whatsapp.replace(/\D/g, '').length < 10) {
    return res.status(400).json({ erro: 'Informe o WhatsApp com DDD.' });
  }

  const SH = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };

  // Limite: no máximo 3 envios por minuto vindos do mesmo endereço
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'desconhecido';
  lead.ip_hash = crypto.createHash('sha256').update('cp-captura:' + ip).digest('hex').slice(0, 32);
  try {
    const desde = new Date(Date.now() - 60 * 1000).toISOString();
    const r = await fetch(`${SB_URL}/rest/v1/leads_campanha?select=id&ip_hash=eq.${lead.ip_hash}&criado_em=gte.${desde}`, { headers: SH });
    const recentes = r.ok ? await r.json() : [];
    if (recentes.length >= 3) return res.status(429).json({ erro: 'Muitos envios. Tente novamente em instantes.' });
  } catch {}

  const ins = await fetch(`${SB_URL}/rest/v1/leads_campanha`, {
    method: 'POST', headers: { ...SH, Prefer: 'return=minimal' }, body: JSON.stringify(lead)
  });
  if (!ins.ok) {
    console.log('[captura] erro ao gravar:', ins.status, await ins.text());
    return res.status(500).json({ erro: 'Não foi possível registrar agora.' });
  }

  await espelharNaPlanilha(lead);
  return res.status(200).json({ ok: true });
};
