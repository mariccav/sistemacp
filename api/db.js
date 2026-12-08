// api/db.js — Proxy seguro para o Supabase
// O frontend chama este endpoint em vez de acessar o Supabase diretamente.
// Usa a SUPABASE_SERVICE_KEY (secreta, no servidor) para bypassar o RLS.
// Verifica a sessão do usuário antes de qualquer operação.

const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';

// ── Helpers: E-mail (Gmail Apps Script) e arquivos (Supabase Storage) ──
const BUCKET_PORTAL = 'portal-docs';

// Webhook do Gmail Apps Script (mesmo que usa para alertas de tarefas)
const WEBHOOK_EMAIL_PORTAL = 'https://script.google.com/macros/s/AKfycbzf8-XI0ojhmNDWAMbOgWepyJdwltcXCdzAisfHqInu-6pop32NdmBRz906O5HMFN7W/exec';

// E-mails fixos da equipe
const EMAILS_EQUIPE = {
  'Mariana Pinheiro': 'mariana@cavalcantepinheiroadv.com.br',
  'Diana':            'diana@cavalcantepinheiroadv.com.br',
  'Jade':             'juridico@cavalcantepinheiroadv.com.br',
  'Mariana Barboza':  'comercial@cavalcantepinheiroadv.com.br',
  'Laila Costa':      'lailabomfim01@gmail.com'
};

async function enviarEmail(para, assunto, corpo) {
  return false; // notificações por e-mail desativadas
  if (!para) return false;
  try {
    await fetch(WEBHOOK_EMAIL_PORTAL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: para, subject: assunto, body: corpo })
    });
    console.log('[Email] enviado para:', para, '| assunto:', assunto);
    return true;
  } catch(e) {
    console.error('[Email] ERRO:', e.message);
    return false;
  }
}

async function notificarEquipe(assunto, corpo) {
  await Promise.all([
    enviarEmail('mariana@cavalcantepinheiroadv.com.br', assunto, corpo),
    enviarEmail('diana@cavalcantepinheiroadv.com.br', assunto, corpo)
  ]);
}

// Mantém compatibilidade: chama enviarEmail em vez de WhatsApp
async function enviarWhatsApp(ignorado, mensagem, emailPara) {
  return enviarEmail(emailPara, '🔔 Portal CP — Notificação', mensagem);
}

// E-mail da colaboradora responsável
async function telefoneDoUsuario(SERVICE_KEY, nome) {
  // Retorna o e-mail da colaboradora para notificações
  return EMAILS_EQUIPE[nome] || null;
}

// ── BPO: quem pode disparar a régua e o relatório mensal (ambos mandam WhatsApp real) ──
// 1) a administradora logada no sistema (botão "Executar Régua"), ou
// 2) o robô do Google Apps Script, com a senha BPO_SECRET guardada só na Vercel e no
//    Apps Script. Não existe mais senha padrão escrita no código: sem BPO_SECRET
//    configurada, só a administradora logada consegue disparar.
async function bpoAutorizado(req, body) {
  const segredo = process.env.BPO_SECRET;
  if (segredo && segredo.length >= 16 && typeof body.secret === 'string') {
    const a = Buffer.from(body.secret), b = Buffer.from(segredo);
    if (a.length === b.length && require('crypto').timingSafeEqual(a, b)) return true;
  }
  const usuario = await require('./_sessao.js').validarSessao(req);
  return !!(usuario && usuario.is_admin);
}

// Link temporário (assinado) para arquivo no bucket privado
async function linkArquivo(SERVICE_KEY, path, expiresIn = 3600) {
  if (!path) return null;
  try {
    const r = await fetch(`${SB_URL}/storage/v1/object/sign/${BUCKET_PORTAL}/${path}`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn })
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d.signedURL ? `${SB_URL}/storage/v1${d.signedURL}` : null;
  } catch { return null; }
}

// Tabelas permitidas — whitelist explícita de segurança
const TABELAS_PERMITIDAS = new Set([
  'usuarios', 'clientes', 'leads', 'leads_contatos', 'leads_interacoes',
  'contratos', 'despesas', 'repasses', 'lancamentos_manuais', 'agenda',
  'tarefas_astrea', 'publicacoes', 'sessoes',
  'transacoes', 'transacoes_historico', 'transacoes_prazos',
  'mural', 'elogios', 'redes_posts',
  'processos', 'processos_historico',
  'projetos_cp', 'projetos_etapas', 'projetos_docs', 'projetos_logs',
  'projetos_avaliacoes', 'projetos_checklist',
  'diligencias',
  'carteira_contatos', 'carteira_mapa', 'carteira_demandas',
  'leads_campanha', 'leads_campanha_eventos', 'leads_listas',
  'notificacoes', 'artigos_site', 'marketing_config',
  'tarefa_comentarios', 'mencoes_lidas'
]);

// Operações permitidas
const OPS_LEITURA  = new Set(['GET']);
const OPS_ESCRITA  = new Set(['POST', 'PATCH', 'DELETE']);

module.exports = async (req, res) => {
  // Entrada pública de leads de campanha (/api/captura → /api/db?rota=captura, ver vercel.json).
  // Fica dentro desta função porque o plano do Vercel limita o número de funções.
  if (req.query && req.query.rota === 'captura') return require('./_captura.js')(req, res);
  if (req.query && req.query.rota === 'relatorio') return require('./_relatorio.js')(req, res);
  if (req.query && req.query.rota === 'briefing') return require('./_briefing.js')(req, res);
  if (req.query && req.query.rota === 'briefing-envio') return require('./_briefing-envio.js')(req, res);
  if (req.query && req.query.rota === 'posvenda') return require('./_posvenda.js')(req, res);
  if (req.query && req.query.rota === 'docs') return require('./_docs.js')(req, res);
  if (req.query && ['artigos', 'artigos-pautas', 'artigos-redigir', 'artigos-teste-comande', 'artigos-fila'].includes(req.query.rota)) return require('./_artigos.js')(req, res);

  res.setHeader('Access-Control-Allow-Origin', 'https://sistemacp.vercel.app');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-session-token');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!SERVICE_KEY) return res.status(500).json({ erro: 'SUPABASE_SERVICE_KEY não configurada.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});

  // ── Rotas do Portal do Cliente (sem sessão — acesso por token) ──────
  if (body.action === 'portal') {
    const { token } = body;
    if (!token) return res.status(400).json({ erro: 'Token obrigatório.' });
    const SHP = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const rP = await fetch(`${SB_URL}/rest/v1/projetos_cp?token_acesso=eq.${encodeURIComponent(token)}&limit=1`, { headers: SHP });
    const projArr = rP.ok ? await rP.json() : [];
    if (!projArr.length) return res.status(404).json({ erro: 'Projeto não encontrado.' });
    const projeto = projArr[0];
    const [etapas, docs, logs] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/projetos_etapas?projeto_id=eq.${projeto.id}&order=ordem.asc`, { headers: SHP }).then(r=>r.json()).catch(()=>[]),
      fetch(`${SB_URL}/rest/v1/projetos_docs?projeto_id=eq.${projeto.id}&order=criado_em.asc`, { headers: SHP }).then(r=>r.json()).catch(()=>[]),
      fetch(`${SB_URL}/rest/v1/projetos_logs?projeto_id=eq.${projeto.id}&order=criado_em.asc`, { headers: SHP }).then(r=>r.json()).catch(()=>[])
    ]);
    // Gerar link temporário para arquivos já enviados pelo cliente
    if (Array.isArray(docs)) {
      await Promise.all(docs.map(async d => {
        if (d.arquivo_path) d.arquivo_url = await linkArquivo(SERVICE_KEY, d.arquivo_path);
      }));
    }
    return res.status(200).json({ projeto, etapas, docs, logs });
  }

  if (body.action === 'portal_log') {
    const { token, projeto_id, texto, autor, tipo } = body;
    if (!token || !projeto_id || !texto) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHP = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    // SEGURANÇA: verificar que o token pertence ao projeto_id antes de inserir
    const rV = await fetch(`${SB_URL}/rest/v1/projetos_cp?token_acesso=eq.${encodeURIComponent(token)}&id=eq.${projeto_id}&limit=1`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    const vArr = rV.ok ? await rV.json() : [];
    if (!vArr.length) return res.status(403).json({ erro: 'Acesso negado.' });
    await fetch(`${SB_URL}/rest/v1/projetos_logs`, { method: 'POST', headers: SHP, body: JSON.stringify({ projeto_id, texto, autor, tipo: tipo||'cliente' }) });
    // Avisar a responsável no WhatsApp quando o cliente escreve
    if ((tipo || 'cliente') === 'cliente') {
      const proj = vArr[0];
      await notificarEquipe(
        `💬 Portal CP — mensagem de ${proj.cliente_nome}`,
        `O cliente ${proj.cliente_nome} enviou uma mensagem no projeto "${proj.nome}":\n\n${String(texto).slice(0, 500)}\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`);
    }
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'portal_doc') {
    const { token, doc_id, status } = body;
    if (!token || !doc_id) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHP = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    // SEGURANÇA: verificar que o doc pertence a um projeto com esse token
    const rD = await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}&select=projeto_id,titulo`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    const dArr = rD.ok ? await rD.json() : [];
    if (!dArr.length) return res.status(404).json({ erro: 'Documento não encontrado.' });
    const rV = await fetch(`${SB_URL}/rest/v1/projetos_cp?token_acesso=eq.${encodeURIComponent(token)}&id=eq.${dArr[0].projeto_id}&limit=1`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    const vArr = rV.ok ? await rV.json() : [];
    if (!vArr.length) return res.status(403).json({ erro: 'Acesso negado.' });
    await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}`, { method: 'PATCH', headers: SHP, body: JSON.stringify({ status }) });
    // Avisar a responsável quando o cliente confirma envio por e-mail
    if (status === 'recebido') {
      const proj = vArr[0];
      await notificarEquipe(
        `📥 Portal CP — documento confirmado por ${proj.cliente_nome}`,
        `O cliente ${proj.cliente_nome} confirmou o envio do documento "${dArr[0].titulo}" no projeto "${proj.nome}".\n\nVerifique o e-mail do cliente e acesse:\nhttps://sistemacp.vercel.app/colaborativo.html`);
    }
    return res.status(200).json({ ok: true });
  }

  // Cliente confirma que enviou o documento por e-mail (usado pelo portal)
  if (body.action === 'portal_doc_enviado') {
    const { token, doc_id } = body;
    if (!token || !doc_id) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW = { ...SHK, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    const rD = await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}&select=projeto_id,titulo`, { headers: SHK });
    const dArr = rD.ok ? await rD.json() : [];
    if (!dArr.length) return res.status(404).json({ erro: 'Documento não encontrado.' });
    const rV = await fetch(`${SB_URL}/rest/v1/projetos_cp?token_acesso=eq.${encodeURIComponent(token)}&id=eq.${dArr[0].projeto_id}&limit=1`, { headers: SHK });
    const vArr = rV.ok ? await rV.json() : [];
    if (!vArr.length) return res.status(403).json({ erro: 'Acesso negado.' });
    const proj = vArr[0];
    await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}`, {
      method: 'PATCH', headers: SHW, body: JSON.stringify({ status: 'recebido' })
    });
    await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
      method: 'POST', headers: SHW,
      body: JSON.stringify({
        projeto_id: proj.id,
        texto: `Documento confirmado como enviado por e-mail: "${dArr[0].titulo}"`,
        autor: proj.cliente_nome, tipo: 'cliente'
      })
    });
    await notificarEquipe(
      `📥 Portal CP — ${proj.cliente_nome} confirmou envio de documento`,
      `${proj.cliente_nome} confirmou o envio do documento "${dArr[0].titulo}" por e-mail no projeto "${proj.nome}".\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`
    );
    return res.status(200).json({ ok: true });
  }

  // ── Upload de documento pelo cliente (Supabase Storage) ────────────
  // 1º passo: gerar URL assinada de upload
  if (body.action === 'portal_upload') {
    const { token, doc_id, nome_arquivo } = body;
    if (!token || !doc_id || !nome_arquivo) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const rD = await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}&select=projeto_id,titulo`, { headers: SHK });
    const dArr = rD.ok ? await rD.json() : [];
    if (!dArr.length) return res.status(404).json({ erro: 'Documento não encontrado.' });
    const rV = await fetch(`${SB_URL}/rest/v1/projetos_cp?token_acesso=eq.${encodeURIComponent(token)}&id=eq.${dArr[0].projeto_id}&limit=1`, { headers: SHK });
    const vArr = rV.ok ? await rV.json() : [];
    if (!vArr.length) return res.status(403).json({ erro: 'Acesso negado.' });
    const limpo = String(nome_arquivo).normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'documento';
    const path = `${dArr[0].projeto_id}/${doc_id}/${Date.now()}_${limpo}`;
    const rU = await fetch(`${SB_URL}/storage/v1/object/upload/sign/${BUCKET_PORTAL}/${path}`, {
      method: 'POST',
      headers: { ...SHK, 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (!rU.ok) return res.status(502).json({ erro: 'Não foi possível preparar o upload. Verifique se o bucket portal-docs existe.' });
    const dU = await rU.json();
    return res.status(200).json({ upload_url: `${SB_URL}/storage/v1${dU.url}`, path });
  }

  // 2º passo: confirmar upload → marca recebido, registra log e avisa a equipe
  if (body.action === 'portal_upload_done') {
    const { token, doc_id, path, nome_arquivo } = body;
    if (!token || !doc_id || !path) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW = { ...SHK, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    const rD = await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}&select=projeto_id,titulo`, { headers: SHK });
    const dArr = rD.ok ? await rD.json() : [];
    if (!dArr.length) return res.status(404).json({ erro: 'Documento não encontrado.' });
    const rV = await fetch(`${SB_URL}/rest/v1/projetos_cp?token_acesso=eq.${encodeURIComponent(token)}&id=eq.${dArr[0].projeto_id}&limit=1`, { headers: SHK });
    const vArr = rV.ok ? await rV.json() : [];
    if (!vArr.length) return res.status(403).json({ erro: 'Acesso negado.' });
    // O path precisa pertencer a este documento
    if (!String(path).startsWith(`${dArr[0].projeto_id}/${doc_id}/`)) {
      return res.status(403).json({ erro: 'Caminho de arquivo inválido.' });
    }
    const proj = vArr[0];
    await fetch(`${SB_URL}/rest/v1/projetos_docs?id=eq.${doc_id}`, {
      method: 'PATCH', headers: SHW,
      body: JSON.stringify({ status: 'recebido', arquivo_path: path, arquivo_nome: nome_arquivo || null })
    });
    await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
      method: 'POST', headers: SHW,
      body: JSON.stringify({
        projeto_id: proj.id,
        texto: `📎 Documento enviado pelo portal: "${dArr[0].titulo}"`,
        autor: proj.cliente_nome, tipo: 'cliente'
      })
    });
    await notificarEquipe(`📎 Portal CP — arquivo enviado por ${proj.cliente_nome}`,
        `📎 Portal CP — ${proj.cliente_nome} anexou o documento "${dArr[0].titulo}" no projeto "${proj.nome}". O arquivo já está disponível no colaborativo.`);
    return res.status(200).json({ ok: true });
  }

  // ── portal_reply: cliente ou equipe responde a uma atualização ──────
  if (body.action === 'portal_reply') {
    const { token: tkR, projeto_id: pjR, texto: txR, autor: autR, resposta_para } = body;
    if (!txR || !pjR) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHK2 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW2 = { ...SHK2, 'Content-Type': 'application/json', Prefer: 'return=representation' };

    // Aceita autenticação por token de cliente OU por sessão interna
    let autorNome = autR || 'Anônimo';
    let tipoAutor = 'cliente';
    let projParaEmail = null;

    if (tkR) {
      // Validar token de cliente
      const rV = await fetch(`${SB_URL}/rest/v1/clientes?portal_token=eq.${encodeURIComponent(tkR)}&select=id,nome,email&limit=1`, { headers: SHK2 });
      const cArr = rV.ok ? await rV.json() : [];
      if (!cArr.length) return res.status(403).json({ erro: 'Token inválido.' });
      autorNome = cArr[0].nome || autorNome;
      tipoAutor = 'cliente';
      // Verificar que o projeto pertence a esse cliente
      const rP = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${pjR}&cliente_id=eq.${cArr[0].id}&limit=1`, { headers: SHK2 });
      const pArr = rP.ok ? await rP.json() : [];
      if (!pArr.length) return res.status(403).json({ erro: 'Acesso negado.' });
      projParaEmail = pArr[0];
    } else {
      // Sessão interna — verificar x-session-token inline
      const sessT = req.headers['x-session-token'];
      if (!sessT) return res.status(401).json({ erro: 'Autenticação necessária.' });
      try {
        const dec = Buffer.from(sessT, 'base64').toString('utf8');
        const [uname, uhash] = dec.split(':');
        const rU = await fetch(`${SB_URL}/rest/v1/usuarios?username=eq.${encodeURIComponent(uname)}&senha_hash=eq.${uhash}&ativo=eq.true&limit=1`, { headers: SHK2 });
        const uArr = rU.ok ? await rU.json() : [];
        if (!uArr.length) return res.status(403).json({ erro: 'Sessão inválida.' });
        autorNome = uArr[0].nome || uname;
        tipoAutor = 'equipe';
      } catch { return res.status(401).json({ erro: 'Token inválido.' }); }
    }

    const novoLog = {
      projeto_id: pjR,
      texto: txR,
      autor: autorNome,
      tipo: tipoAutor,
      subtipo: 'resposta',
      visivel_cliente: true,
      resposta_para: resposta_para || null,
      criado_em: new Date().toISOString()
    };
    const rLog = await fetch(`${SB_URL}/rest/v1/projetos_logs`, { method: 'POST', headers: SHW2, body: JSON.stringify(novoLog) });
    const logArr = rLog.ok ? await rLog.json() : [];

    // Notificar equipe se resposta do cliente
    if (tipoAutor === 'cliente' && projParaEmail) {
      await notificarEquipe(
        `💬 Portal CP — ${autorNome} respondeu`,
        `O cliente ${autorNome} respondeu a uma atualização no projeto "${projParaEmail.nome}":\n\n"${String(txR).slice(0, 400)}"\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`);
    }
    return res.status(200).json({ ok: true, log: Array.isArray(logArr) ? logArr[0] : logArr });
  }

  // ── Avaliação de projeto pelo cliente (sem sessão — acesso por token) ──
  if (body.action === 'avaliar_projeto') {
    const { token: tkAval, projeto_id, nota, comentario } = body;
    if (!tkAval || !projeto_id || !nota) return res.status(400).json({ erro: 'Dados incompletos.' });
    if (nota < 1 || nota > 5) return res.status(400).json({ erro: 'Nota deve ser entre 1 e 5.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW = { ...SHK, 'Content-Type': 'application/json', Prefer: 'return=minimal' };

    // Verificar que o token do cliente tem acesso ao projeto
    const rC = await fetch(`${SB_URL}/rest/v1/clientes?portal_token=eq.${encodeURIComponent(tkAval)}&select=id,nome&limit=1`, { headers: SHK });
    const cArr = rC.ok ? await rC.json() : [];
    if (!cArr.length) return res.status(403).json({ erro: 'Token inválido.' });
    const cli = cArr[0];

    const rP = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${projeto_id}&cliente_id=eq.${cli.id}&limit=1`, { headers: SHK });
    const pArr = rP.ok ? await rP.json() : [];
    if (!pArr.length) return res.status(403).json({ erro: 'Acesso negado a este projeto.' });

    // Criar tabela graciosamente: tenta inserir; se falhar por tabela inexistente, retorna ok parcial
    // (a tabela projetos_avaliacoes deve ser criada na migração do Supabase)
    try {
      // Upsert: uma avaliação por cliente por projeto
      const rAval = await fetch(`${SB_URL}/rest/v1/projetos_avaliacoes`, {
        method: 'POST',
        headers: { ...SHW, Prefer: 'return=minimal,resolution=merge-duplicates' },
        body: JSON.stringify({
          projeto_id,
          cliente_id: cli.id,
          nota: Number(nota),
          comentario: comentario || null,
          criado_em: new Date().toISOString()
        })
      });
      // Marcar projeto com flag de avaliação
      await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${projeto_id}`, {
        method: 'PATCH',
        headers: SHW,
        body: JSON.stringify({ _avaliacao_nota: Number(nota) })
      });
      return res.status(200).json({ ok: true });
    } catch(e) {
      // Tabela ainda não existe — retorna ok para não quebrar o frontend
      console.warn('[avaliar_projeto] tabela projetos_avaliacoes não encontrada:', e.message);
      return res.status(200).json({ ok: true, aviso: 'Tabela de avaliações não configurada.' });
    }
  }

  // ── ÁREA DO CLIENTE: visão consolidada de todos os assuntos ────────
  // Acesso por token único do cliente + verificação leve (4 últimos
  // dígitos do CPF/CNPJ, quando cadastrado).
  if (body.action === 'portal_cliente') {
    const { token, verificacao } = body;
    if (!token) return res.status(400).json({ erro: 'Token obrigatório.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

    // Tenta token do cliente
    const rC = await fetch(`${SB_URL}/rest/v1/clientes?portal_token=eq.${encodeURIComponent(token)}&limit=1`, { headers: SHK });
    const cArr = rC.ok ? await rC.json() : [];

    let cli, isParceiro = false, parceiroNome = '';

    if (cArr.length) {
      cli = cArr[0];
      // Verificação leve
      const doc = (cli.cpf_cnpj || '').replace(/\D/g, '');
      if (doc.length >= 4) {
        if (!verificacao) return res.status(200).json({ precisa_verificacao: true, nome: (cli.nome || '').split(' ')[0] });
        if (String(verificacao).replace(/\D/g, '') !== doc.slice(-4)) {
          return res.status(403).json({ erro: 'Código não confere. Use os 4 últimos dígitos do seu CPF ou CNPJ.' });
        }
      }
    } else {
      // Tenta token de parceiro
      const rParc = await fetch(`${SB_URL}/rest/v1/parceiros_portal?portal_token=eq.${encodeURIComponent(token)}&ativo=eq.true&select=id,nome,cliente_id&limit=1`, { headers: SHK });
      const parcArr = rParc.ok ? await rParc.json() : [];
      if (!parcArr.length) return res.status(404).json({ erro: 'Link inválido ou expirado.' });
      isParceiro = true;
      parceiroNome = parcArr[0].nome;
      const rCli2 = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${parcArr[0].cliente_id}&limit=1`, { headers: SHK });
      const cliArr2 = rCli2.ok ? await rCli2.json() : [];
      if (!cliArr2.length) return res.status(404).json({ erro: 'Cliente não encontrado.' });
      cli = cliArr2[0];
    }

    // Todos os assuntos do cliente
    const rP = await fetch(`${SB_URL}/rest/v1/projetos_cp?cliente_id=eq.${cli.id}&order=atualizado_em.desc`, { headers: SHK });
    const projetos = rP.ok ? await rP.json() : [];
    if (!projetos.length) {
      return res.status(200).json({ cliente: { id: cli.id, nome: cli.nome }, projetos: [], etapas: [], docs: [], logs: [] });
    }
    const ids = projetos.map(p => p.id).join(',');
    const [etapas, docs, logs, checklist, diligencias] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/projetos_etapas?projeto_id=in.(${ids})&order=ordem.asc`, { headers: SHK }).then(r => r.json()).catch(() => []),
      fetch(`${SB_URL}/rest/v1/projetos_docs?projeto_id=in.(${ids})&order=criado_em.asc`, { headers: SHK }).then(r => r.json()).catch(() => []),
      fetch(`${SB_URL}/rest/v1/projetos_logs?projeto_id=in.(${ids})&or=(visivel_cliente.is.null,visivel_cliente.eq.true)&order=criado_em.asc`, { headers: SHK }).then(r => r.json()).catch(() => []),
      fetch(`${SB_URL}/rest/v1/projetos_checklist?etapa_id=in.(select id from projetos_etapas where projeto_id=in.(${ids}))&order=ordem.asc`, { headers: SHK }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/diligencias?cliente_id=eq.${cli.id}&order=data_agendada.desc.nullslast,criado_em.desc`, { headers: SHK }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);
    // Buscar checklist de outra forma (join manual)
    const etapaIds = Array.isArray(etapas) ? etapas.map(e => e.id).join(',') : '';
    const checklistReal = etapaIds
      ? await fetch(`${SB_URL}/rest/v1/projetos_checklist?etapa_id=in.(${etapaIds})&order=ordem.asc`, { headers: SHK }).then(r => r.ok ? r.json() : []).catch(() => [])
      : [];
    if (Array.isArray(docs)) {
      await Promise.all(docs.map(async d => {
        if (d.arquivo_path) d.arquivo_url = await linkArquivo(SERVICE_KEY, d.arquivo_path);
      }));
    }
    return res.status(200).json({ cliente: { id: cli.id, nome: cli.nome }, isParceiro, parceiroNome, projetos, etapas, docs, logs, checklist: checklistReal, diligencias: diligencias || [] });
  }

  // ── Rota especial: ALERTAS FINANCEIROS RECORRENTES ─────────────────
  // Usado pelo Apps Script toda segunda-feira para alertas de cobrança
  if (body.action === 'financeiro_alertas_recorrentes') {
    const FIN_SECRET = process.env.FINANCEIRO_ALERT_SECRET || 'CP@FinanceiroAlerts2026';
    if (body.secret !== FIN_SECRET) return res.status(401).json({ erro: 'Acesso negado.' });
    const SHKfin = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const agora = new Date();
    const mesPrev  = agora.getMonth() === 0 ? 12 : agora.getMonth();
    const anoPrev  = agora.getMonth() === 0 ? agora.getFullYear() - 1 : agora.getFullYear();
    const [rLanc, rRep] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/lancamentos_manuais?mes=eq.${mesPrev}&ano=eq.${anoPrev}&order=data.asc`, { headers: SHKfin }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/repasses?mes=eq.${mesPrev}&ano=eq.${anoPrev}&order=data_pagamento.asc`, { headers: SHKfin }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);
    return res.status(200).json({ lancamentos: rLanc || [], repasses: rRep || [], mes_ref: mesPrev, ano_ref: anoPrev });
  }

  // ── Rota especial: WEBHOOK PUBLICAÇÕES (Apps Script OAB/BA) ────────
  // Não requer sessão — usa PUBLICACAO_WEBHOOK_SECRET
  if (body.action === 'publicacao') {
    const SECRET = process.env.PUBLICACAO_WEBHOOK_SECRET;
    if (SECRET && body.secret !== SECRET) {
      return res.status(401).json({ erro: 'Webhook secret inválido.' });
    }
    const SH2 = {
      apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json', Prefer: 'return=representation'
    };
    const { data_disponibilizacao, data_publicacao, jornal, tribunal, vara,
            numero_processo, conteudo, email_origem } = body;
    if (!tribunal && !jornal) return res.status(400).json({ erro: 'Publicação inválida.' });
    // Deduplicar
    if (numero_processo && data_disponibilizacao) {
      const rD = await fetch(
        `${SB_URL}/rest/v1/publicacoes?numero_processo=eq.${encodeURIComponent(numero_processo)}&data_disponibilizacao=eq.${data_disponibilizacao}&limit=1`,
        { headers: SH2 }
      );
      if (rD.ok) { const d = await rD.json(); if (d.length) return res.status(200).json({ status: 'duplicata' }); }
    }
    // Inserir publicação
    const rI = await fetch(`${SB_URL}/rest/v1/publicacoes`, {
      method: 'POST', headers: SH2,
      body: JSON.stringify({ data_disponibilizacao, data_publicacao, jornal, tribunal,
        vara, numero_processo, conteudo, email_origem, status: 'nao_tratada' })
    });
    const ins = rI.ok ? await rI.json() : null;
    const pubId = ins?.[0]?.id || ins?.id;

    // Auto-criar processo se tiver número CNJ e não existir ainda
    if (numero_processo && pubId) {
      const rProc = await fetch(
        `${SB_URL}/rest/v1/processos?numero_processo=eq.${encodeURIComponent(numero_processo)}&limit=1`,
        { headers: SH2 }
      );
      const procs = rProc.ok ? await rProc.json() : [];
      if (procs.length === 0) {
        // Criar processo novo
        const rNovo = await fetch(`${SB_URL}/rest/v1/processos`, {
          method: 'POST', headers: SH2,
          body: JSON.stringify({ numero_processo, tribunal, vara, status: 'ativo' })
        });
        if (rNovo.ok) {
          const proc = await rNovo.json();
          const procId = proc?.[0]?.id || proc?.id;
          // Adicionar publicação ao histórico do processo
          if (procId) {
            await fetch(`${SB_URL}/rest/v1/processos_historico`, {
              method: 'POST', headers: SH2,
              body: JSON.stringify({
                processo_id: procId, tipo: 'publicacao',
                descricao: `Publicação capturada automaticamente — ${jornal||tribunal||''}`,
                data_evento: data_disponibilizacao || data_publicacao,
                publicacao_id: pubId, criado_por: 'Sistema'
              })
            });
            // Vincular processo à publicação
            await fetch(`${SB_URL}/rest/v1/publicacoes?id=eq.${pubId}`, {
              method: 'PATCH', headers: SH2,
              body: JSON.stringify({ processo_id: procId })
            });
          }
        }
      } else {
        // Processo já existe — só adicionar ao histórico
        const procId = procs[0].id;
        await fetch(`${SB_URL}/rest/v1/processos_historico`, {
          method: 'POST', headers: SH2,
          body: JSON.stringify({
            processo_id: procId, tipo: 'publicacao',
            descricao: `Nova publicação — ${jornal||tribunal||''}`,
            data_evento: data_disponibilizacao || data_publicacao,
            publicacao_id: pubId, criado_por: 'Sistema'
          })
        });
        await fetch(`${SB_URL}/rest/v1/processos?id=eq.${procId}`, {
          method: 'PATCH', headers: SH2,
          body: JSON.stringify({ atualizado_em: new Date().toISOString() })
        });
        await fetch(`${SB_URL}/rest/v1/publicacoes?id=eq.${pubId}`, {
          method: 'PATCH', headers: SH2,
          body: JSON.stringify({ processo_id: procId })
        });
      }
    }

    return res.status(rI.ok ? 200 : 502).json(ins || { erro: await rI.text() });
  }

  // ── Rota especial: LOGIN (não requer sessão) ──────────────────────
  if (body.action === 'login') {
    const { username, senha_hash } = body;
    if (!username || !senha_hash) return res.status(400).json({ erro: 'Credenciais inválidas.' });
    try {
      const r = await fetch(
        `${SB_URL}/rest/v1/usuarios?username=eq.${encodeURIComponent(username)}&senha_hash=eq.${senha_hash}&ativo=eq.true&limit=1`,
        { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
      );
      const users = r.ok ? await r.json() : [];
      if (!users.length) return res.status(401).json({ erro: 'Usuário ou senha incorretos.' });
      const u = users[0];
      // Gerar token de sessão: base64(username:hash:timestamp)
      const token = Buffer.from(`${u.username}:${u.senha_hash}:${Date.now()}`).toString('base64');
      return res.status(200).json({
        token,
        user: { id: u.id, username: u.username, nome: u.nome, cargo: u.cargo,
                ini: u.ini, cor: u.cor, is_admin: u.is_admin }
      });
    } catch (e) { return res.status(500).json({ erro: e.message }); }
  }

  // ── Rota especial: BPO — Régua de Cobrança (Apps Script, diária 9h) ────
  if (body.action === 'bpo_regua_cobranca') {
    if (!(await bpoAutorizado(req, body))) return res.status(401).json({ erro: 'Acesso negado. Entre no sistema com o usuário da administradora.' });
    const SHb = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const ASAAS_BASE = 'https://api.asaas.com';
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;
    const TWILIO_SID = process.env.TWILIO_ACCOUNT_SID;
    const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
    const TWILIO_FROM = process.env.TWILIO_WHATSAPP_FROM;

    async function _fetchOverdue(key, conta) {
      try {
        const r = await fetch(`${ASAAS_BASE}/v3/payments?status=OVERDUE&limit=100`, {
          headers: { 'access_token': key, 'Content-Type': 'application/json' }
        });
        if (!r.ok) return [];
        return ((await r.json()).data || []).map(p => ({ ...p, _conta: conta }));
      } catch { return []; }
    }

    async function _sendWA(phone, msg) {
      if (!TWILIO_SID || !TWILIO_TOKEN || !TWILIO_FROM || !phone) return false;
      try {
        const tel = String(phone).replace(/\D/g, '');
        const to = tel.startsWith('55') ? `+${tel}` : `+55${tel}`;
        const params = new URLSearchParams({ From: TWILIO_FROM, To: `whatsapp:${to}`, Body: msg });
        const r = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: 'Basic ' + Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString('base64'),
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: params.toString()
          }
        );
        return r.ok;
      } catch { return false; }
    }

    const [pagP, pagE] = await Promise.all([
      _fetchOverdue(KEY_P, 'pessoal'),
      _fetchOverdue(KEY_E, 'escritorio')
    ]);
    const todosOverdue = [...pagP, ...pagE];

    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const alvos = todosOverdue.filter(p => {
      const due = new Date(p.dueDate + 'T12:00:00');
      const dias = Math.floor((hoje - due) / 86400000);
      return dias === 3 || dias === 7 || dias === 15;
    });

    const rAdmin = await fetch(
      `${SB_URL}/rest/v1/usuarios?is_admin=eq.true&select=telefone,nome&limit=1`,
      { headers: SHb }
    ).then(r => r.ok ? r.json() : []).catch(() => []);
    const adminPhone = rAdmin?.[0]?.telefone || null;

    const msgTemplates = {
      3: (n, v) => `Olá, ${n}! 😊 Sua cobrança de *R$ ${v}* venceu há 3 dias. Se já realizou o pagamento, pode desconsiderar. Qualquer dúvida, estamos à disposição! — Cavalcante Pinheiro Advocacia`,
      7: (n, v) => `Olá, ${n}! Sua cobrança de *R$ ${v}* está em aberto há 7 dias. Quando puder, regularize para evitar transtornos. — Cavalcante Pinheiro Advocacia`,
      15: (n, v) => `${n}, sua cobrança de *R$ ${v}* está pendente há 15 dias. Pedimos que entre em contato com urgência para regularizar sua situação. — Cavalcante Pinheiro Advocacia`
    };

    const log = [];
    for (const p of alvos) {
      const due = new Date(p.dueDate + 'T12:00:00');
      const dias = Math.floor((hoje - due) / 86400000);
      const rCli = await fetch(
        `${SB_URL}/rest/v1/clientes?asaas_id=eq.${p.customer}&select=nome,contato&limit=1`,
        { headers: SHb }
      ).then(r => r.ok ? r.json() : []).catch(() => []);
      let cli = rCli?.[0];
      if (!cli) {
        const keyFallback = p._conta === 'escritorio' ? KEY_E : KEY_P;
        try {
          const rA = await fetch(`https://api.asaas.com/v3/customers/${p.customer}`, { headers: { 'access_token': keyFallback } });
          if (rA.ok) { const ca = await rA.json(); if (ca.name) cli = { nome: ca.name, contato: ca.mobilePhone || ca.phone || null }; }
        } catch {}
      }
      const nomeCli = cli?.nome || p.customerName || p.customer;
      const foneCli = cli?.contato;
      const valorFmt = (p.value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });

      let envCliente = false;
      if (foneCli) {
        envCliente = await _sendWA(foneCli, msgTemplates[dias](nomeCli, valorFmt));
      }
      if (adminPhone) {
        await _sendWA(adminPhone, `🔔 BPO | ${nomeCli} — R$ ${valorFmt} — ${dias} dias vencido (${p._conta})`);
      }
      log.push({ cliente: nomeCli, dias, enviado_cliente: envCliente, conta: p._conta });
    }

    return res.status(200).json({ ok: true, processados: alvos.length, log });
  }

  // ── Rota especial: BPO — Relatório Mensal (Apps Script, dia 1º às 8h) ──
  if (body.action === 'bpo_relatorio_mensal') {
    if (!(await bpoAutorizado(req, body))) return res.status(401).json({ erro: 'Acesso negado. Entre no sistema com o usuário da administradora.' });
    const SHb = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const ASAAS_BASE = 'https://api.asaas.com';
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;
    const TWILIO_SID = process.env.TWILIO_ACCOUNT_SID;
    const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
    const TWILIO_FROM = process.env.TWILIO_WHATSAPP_FROM;

    const agora = new Date();
    const mesPrev = agora.getMonth() === 0 ? 12 : agora.getMonth();
    const anoPrev = agora.getMonth() === 0 ? agora.getFullYear() - 1 : agora.getFullYear();
    const mesStr = String(mesPrev).padStart(2, '0');
    const dataIni = `${anoPrev}-${mesStr}-01`;
    const dataFim = new Date(anoPrev, mesPrev, 0).toISOString().slice(0, 10);
    const nomeMes = new Date(anoPrev, mesPrev - 1, 1).toLocaleString('pt-BR', { month: 'long' });

    const [pagRecP, pagRecE, pagOvP, pagOvE, rLanc, rRep, rDesp, rAdmin] = await Promise.all([
      fetch(`${ASAAS_BASE}/v3/payments?status=RECEIVED&paymentDateGte=${dataIni}&paymentDateLte=${dataFim}&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`${ASAAS_BASE}/v3/payments?status=RECEIVED&paymentDateGte=${dataIni}&paymentDateLte=${dataFim}&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`${ASAAS_BASE}/v3/payments?status=OVERDUE&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`${ASAAS_BASE}/v3/payments?status=OVERDUE&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/lancamentos_manuais?mes=eq.${mesPrev}&ano=eq.${anoPrev}`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/repasses?mes=eq.${mesPrev}&ano=eq.${anoPrev}`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/despesas?mes=eq.${mesPrev}&ano=eq.${anoPrev}`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/usuarios?is_admin=eq.true&select=telefone,nome&limit=1`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    const honorariosAsaas = [...(pagRecP||[]), ...(pagRecE||[])].reduce((s, p) => s + (p.value||0), 0);
    const honorariosLanc = (rLanc||[]).reduce((s, l) => s + (l.valor||0), 0);
    const totalHonorarios = honorariosAsaas + honorariosLanc;
    const totalRepasses = (rRep||[]).reduce((s, r) => s + (r.valor||0), 0);
    const totalDespesas = (rDesp||[]).filter(d => !d.excluido).reduce((s, d) => s + (d.valor||0), 0);
    const resultado = totalHonorarios - totalRepasses - totalDespesas;

    const hojeRel = new Date(); hojeRel.setHours(0, 0, 0, 0);
    const todosOv = [...(pagOvP||[]).map(p => ({...p, _conta: 'pessoal'})), ...(pagOvE||[]).map(p => ({...p, _conta: 'escritorio'}))];
    let totalInad = 0; let nInad = 0;
    const topInad = [];
    const inadIds = [...new Set(todosOv.map(p => p.customer).filter(Boolean))];
    let inadMap = {};
    if (inadIds.length) {
      const rIC = await fetch(`${SB_URL}/rest/v1/clientes?asaas_id=in.(${inadIds.join(',')})&select=asaas_id,nome`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []);
      (rIC||[]).forEach(c => { inadMap[c.asaas_id] = c.nome; });
      const faltandoInad = inadIds.filter(id => !inadMap[id]);
      if (faltandoInad.length) {
        const contaRel = {}; todosOv.forEach(p => { if (!contaRel[p.customer]) contaRel[p.customer] = p._conta; });
        await Promise.all(faltandoInad.map(async id => {
          const key = contaRel[id] === 'escritorio' ? KEY_E : KEY_P;
          try {
            const rc = await fetch(`https://api.asaas.com/v3/customers/${id}`, { headers: { 'access_token': key } });
            if (rc.ok) { const c = await rc.json(); if (c.name) inadMap[id] = c.name; }
          } catch {}
        }));
      }
    }
    todosOv.forEach(p => {
      const due = new Date(p.dueDate + 'T12:00:00');
      const dias = Math.floor((hojeRel - due) / 86400000);
      if (dias <= 0) return;
      totalInad += (p.value||0); nInad++;
      topInad.push({ nome: inadMap[p.customer] || p.customerName || p.customer, valor: p.value||0, dias });
    });
    topInad.sort((a, b) => b.valor - a.valor);
    const top3 = topInad.slice(0, 3);

    const fmt = v => `R$ ${(v||0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
    const nomeCapit = nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1);
    let waMsg = `📊 *BPO Financeiro | ${nomeCapit}/${anoPrev}*\n\n`;
    waMsg += `*RESULTADO*\n`;
    waMsg += `💰 Honorários: ${fmt(totalHonorarios)}\n`;
    waMsg += `↩️ Repasses: -${fmt(totalRepasses)}\n`;
    waMsg += `📤 Despesas: -${fmt(totalDespesas)}\n`;
    waMsg += `✅ Líquido: ${fmt(resultado)}\n\n`;
    waMsg += `*INADIMPLÊNCIA ATUAL*\n`;
    waMsg += `${nInad} cliente${nInad !== 1 ? 's' : ''} | ${fmt(totalInad)}\n`;
    top3.forEach(c => { waMsg += `• ${c.nome} — ${fmt(c.valor)} (${c.dias}d)\n`; });
    waMsg += `\nRelatório: https://sistemacp.vercel.app/bpo.html`;

    const adminPhone = rAdmin?.[0]?.telefone || null;
    let waEnviado = false;
    if (adminPhone && TWILIO_SID && TWILIO_TOKEN && TWILIO_FROM) {
      try {
        const tel = String(adminPhone).replace(/\D/g, '');
        const to = tel.startsWith('55') ? `+${tel}` : `+55${tel}`;
        const params = new URLSearchParams({ From: TWILIO_FROM, To: `whatsapp:${to}`, Body: waMsg });
        const rWA = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: 'Basic ' + Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString('base64'),
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: params.toString()
          }
        );
        waEnviado = rWA.ok;
      } catch {}
    }

    return res.status(200).json({ ok: true, mes: mesPrev, ano: anoPrev, resultado, inadimplencia: { total: totalInad, n: nInad }, wa_enviado: waEnviado });
  }

  // ── 1. Verificar sessão (equipe) OU portal_token (cliente colaborativo) ─
  let sessaoValida = false;
  let usuarioAtual = null;

  // Opção A: portal_token no body — cliente ou parceiro com acesso colaborativo
  if (body.portal_token) {
    try {
      const SHKpt = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
      // Verifica como cliente
      const rCpt = await fetch(`${SB_URL}/rest/v1/clientes?portal_token=eq.${encodeURIComponent(body.portal_token)}&select=id,nome&limit=1`, { headers: SHKpt });
      const cptArr = rCpt.ok ? await rCpt.json() : [];
      if (cptArr.length) {
        sessaoValida = true;
        usuarioAtual = { id: cptArr[0].id, nome: cptArr[0].nome, cargo: 'cliente', is_admin: false, _cliente_id: cptArr[0].id };
      } else {
        // Verifica como parceiro
        const rParcSess = await fetch(`${SB_URL}/rest/v1/parceiros_portal?portal_token=eq.${encodeURIComponent(body.portal_token)}&ativo=eq.true&select=id,nome,cliente_id&limit=1`, { headers: SHKpt });
        const parcSessArr = rParcSess.ok ? await rParcSess.json() : [];
        if (parcSessArr.length) {
          sessaoValida = true;
          usuarioAtual = { id: parcSessArr[0].id, nome: parcSessArr[0].nome, cargo: 'parceiro', is_admin: false, _cliente_id: parcSessArr[0].cliente_id };
        }
      }
    } catch {}
  }

  // Opção B: x-session-token — colaboradora da equipe
  if (!sessaoValida) {
    const sessionToken = req.headers['x-session-token'];
    if (!sessionToken) return res.status(401).json({ erro: 'Sessão não autenticada.' });
    try {
      const decoded = Buffer.from(sessionToken, 'base64').toString('utf8');
      const [username, senhaHash, timestamp] = decoded.split(':');
      if (Date.now() - Number(timestamp) > 12 * 3600 * 1000) {
        return res.status(401).json({ erro: 'Sessão expirada.' });
      }
      const r = await fetch(
        `${SB_URL}/rest/v1/usuarios?username=eq.${encodeURIComponent(username)}&senha_hash=eq.${senhaHash}&ativo=eq.true&limit=1`,
        { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
      );
      const users = r.ok ? await r.json() : [];
      if (users.length > 0) { sessaoValida = true; usuarioAtual = users[0]; }
    } catch {}
  }

  if (!sessaoValida) return res.status(401).json({ erro: 'Sessão inválida.' });

  // ── Ações autenticadas da equipe ──────────────────────────────────
  // Link temporário para abrir arquivo enviado pelo cliente
  if (body.action === 'arquivo_url') {
    const url = await linkArquivo(SERVICE_KEY, body.path, 3600);
    if (!url) return res.status(404).json({ erro: 'Arquivo não encontrado.' });
    return res.status(200).json({ url });
  }

  // Gerar (ou recuperar) o link único da Área do Cliente
  if (body.action === 'portal_cliente_link') {
    const { cliente_id } = body;
    if (!cliente_id) return res.status(400).json({ erro: 'cliente_id obrigatório.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const rC = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${cliente_id}&select=id,portal_token&limit=1`, { headers: SHK });
    const cArr = rC.ok ? await rC.json() : [];
    if (!cArr.length) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    let tk = cArr[0].portal_token;
    if (!tk) {
      tk = require('crypto').randomBytes(24).toString('hex');
      const rU = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${cliente_id}`, {
        method: 'PATCH',
        headers: { ...SHK, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ portal_token: tk })
      });
      if (!rU.ok) return res.status(502).json({ erro: 'Não foi possível gerar o link. Rode a migração da Área do Cliente no Supabase.' });
    }
    return res.status(200).json({ link: `https://sistemacp.vercel.app/portal.html?t=${tk}` });
  }

  // Avisar o cliente no WhatsApp (etapa concluída, doc solicitado, nova mensagem)
  if (body.action === 'notificar_cliente') {
    const { projeto_id, evento, detalhe } = body;
    if (!projeto_id || !evento) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHK = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const rP = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${projeto_id}&limit=1`, { headers: SHK });
    const pArr = rP.ok ? await rP.json() : [];
    if (!pArr.length) return res.status(404).json({ erro: 'Projeto não encontrado.' });
    const p = pArr[0];
    // Telefone: o do projeto ou, se vinculado, o do cadastro do cliente.
    // Link: prefere a Área do Cliente quando o vínculo existe.
    let telefone = p.cliente_telefone || null;
    let link = `https://sistemacp.vercel.app/portal.html?token=${p.token_acesso}`;
    if (p.cliente_id) {
      try {
        const rC = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${p.cliente_id}&select=contato,email,portal_token&limit=1`, { headers: SHK });
        const cArr = rC.ok ? await rC.json() : [];
        if (cArr.length) {
          if (!telefone) telefone = cArr[0].email || cArr[0].contato || null;
          if (cArr[0].portal_token) link = `https://sistemacp.vercel.app/portal.html?t=${cArr[0].portal_token}`;
        }
      } catch {}
    }
    if (!telefone) return res.status(200).json({ ok: false, motivo: 'sem_telefone' });
    const nome = (p.cliente_nome || '').split(' ')[0];
    let msg;
    if (evento === 'etapa_concluida') {
      msg = `Olá, ${nome}! ✅\n\nBoa notícia: avançamos no seu projeto *${p.nome}*. A etapa *${detalhe}* foi concluída.\n\nAcompanhe tudo em tempo real no seu portal exclusivo:\n${link}\n\n_Cavalcante Pinheiro Advocacia_`;
    } else if (evento === 'documento_solicitado') {
      msg = `Olá, ${nome}! 📄\n\nPara avançarmos no seu projeto *${p.nome}*, precisamos de um documento: *${detalhe}*.\n\nVocê pode enviá-lo com segurança, em poucos cliques, pelo seu portal:\n${link}\n\n_Cavalcante Pinheiro Advocacia_`;
    } else {
      msg = `Olá, ${nome}! 💬\n\nVocê tem uma nova atualização da equipe no portal do seu projeto *${p.nome}*.\n\nConfira:\n${link}\n\n_Cavalcante Pinheiro Advocacia_`;
    }
    const enviado = await enviarEmail(telefone, '🔔 Portal CP — Atualização do seu processo', msg);
    return res.status(200).json({ ok: enviado });
  }

  // ── check_session — verificar se há sessão interna válida ───────────
  if (body.action === 'check_session') {
    return res.status(200).json({ ok: true, usuario: { nome: usuarioAtual.nome, cargo: usuarioAtual.cargo, ini: usuarioAtual.ini } });
  }

  // ── portal_add_parceiro — convidar parceiro para o portal do cliente ────
  if (body.action === 'portal_add_parceiro') {
    const { nome: nomeParc, email: emailParc } = body;
    if (!nomeParc) return res.status(400).json({ erro: 'Nome do parceiro obrigatório.' });
    const clienteIdEfetivo = usuarioAtual._cliente_id;
    if (!clienteIdEfetivo) return res.status(400).json({ erro: 'Sem cliente vinculado à sessão.' });
    const SHKadd = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const partnerToken = require('crypto').randomBytes(24).toString('hex');
    const rAdd = await fetch(`${SB_URL}/rest/v1/parceiros_portal`, {
      method: 'POST', headers: SHKadd,
      body: JSON.stringify({ cliente_id: clienteIdEfetivo, nome: nomeParc, email: emailParc || null, portal_token: partnerToken })
    });
    const addData = rAdd.ok ? await rAdd.json() : null;
    const link = `https://sistemacp.vercel.app/portal.html?t=${partnerToken}`;
    if (emailParc) {
      const nomeCliente = usuarioAtual.nome || 'seu parceiro';
      await enviarEmail(emailParc,
        `Acesso ao portal | Cavalcante Pinheiro Advocacia`,
        `Olá, ${nomeParc}!\n\nVocê recebeu acesso ao portal de acompanhamento de ${nomeCliente}.\n\nAcesse agora:\n${link}\n\n_Cavalcante Pinheiro Advocacia_\nOAB/BA 49.675`
      );
    }
    return res.status(200).json({ ok: true, parceiro: Array.isArray(addData) ? addData[0] : addData, link });
  }

  // ── portal_parceiros_lista — listar parceiros do cliente ──────────────
  if (body.action === 'portal_parceiros_lista') {
    const clienteIdEfetivo = usuarioAtual._cliente_id;
    if (!clienteIdEfetivo) return res.status(400).json({ erro: 'Sem cliente vinculado.' });
    const SHKlp = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const rLp = await fetch(`${SB_URL}/rest/v1/parceiros_portal?cliente_id=eq.${clienteIdEfetivo}&ativo=eq.true&order=criado_em.desc`, { headers: SHKlp });
    const listaParceiros = rLp.ok ? await rLp.json() : [];
    return res.status(200).json(listaParceiros.map(p => ({
      id: p.id, nome: p.nome, email: p.email,
      link: `https://sistemacp.vercel.app/portal.html?t=${p.portal_token}`,
      criado_em: p.criado_em
    })));
  }

  // ── portal_remove_parceiro — desativar parceiro ────────────────────────
  if (body.action === 'portal_remove_parceiro') {
    const { parceiro_id } = body;
    if (!parceiro_id) return res.status(400).json({ erro: 'parceiro_id obrigatório.' });
    const clienteIdEfetivo = usuarioAtual._cliente_id;
    const SHKrp = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    await fetch(`${SB_URL}/rest/v1/parceiros_portal?id=eq.${parceiro_id}&cliente_id=eq.${clienteIdEfetivo}`, {
      method: 'PATCH', headers: SHKrp, body: JSON.stringify({ ativo: false })
    });
    return res.status(200).json({ ok: true });
  }

  // ── portal_etapa_add — adicionar atividade/etapa a um processo ────────
  if (body.action === 'portal_etapa_add') {
    const { projeto_id: pjEt, titulo: titEt, descricao: descEt, status: stEt } = body;
    if (!pjEt || !titEt) return res.status(400).json({ erro: 'projeto_id e titulo são obrigatórios.' });
    const SHKe = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const rMaxOrd = await fetch(`${SB_URL}/rest/v1/projetos_etapas?projeto_id=eq.${pjEt}&select=ordem&order=ordem.desc&limit=1`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    const ordArr = rMaxOrd.ok ? await rMaxOrd.json() : [];
    const proxOrdem = ordArr.length ? (ordArr[0].ordem || 0) + 1 : 1;
    const rEt = await fetch(`${SB_URL}/rest/v1/projetos_etapas`, {
      method: 'POST', headers: SHKe,
      body: JSON.stringify({ projeto_id: pjEt, titulo: titEt, descricao: descEt || null, status: stEt || 'pendente', ordem: proxOrdem, criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() })
    });
    const etArr = rEt.ok ? await rEt.json() : null;
    await fetch(`${SB_URL}/rest/v1/projetos_logs`, { method: 'POST', headers: SHKe, body: JSON.stringify({ projeto_id: pjEt, texto: `Atividade adicionada: "${titEt}"`, autor: usuarioAtual.nome, tipo: usuarioAtual.cargo || 'equipe', subtipo: 'sistema', visivel_cliente: true }) });
    if (usuarioAtual.cargo === 'cliente' || usuarioAtual.cargo === 'parceiro') {
      try {
        const rPrEt = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${pjEt}&select=nome,responsavel&limit=1`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
        const prEtArr = rPrEt.ok ? await rPrEt.json() : [];
        const nomeProj = prEtArr.length ? prEtArr[0].nome : 'um processo';
        await notificarEquipe(`📋 Portal CP — ${usuarioAtual.nome} adicionou atividade`, `${usuarioAtual.nome} adicionou a atividade "${titEt}" no processo "${nomeProj}".\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`);
      } catch {}
    }
    return res.status(200).json({ ok: true, etapa: Array.isArray(etArr) ? etArr[0] : etArr });
  }

  // ── portal_etapa_update — atualizar etapa (status, titulo, desc) ──────
  if (body.action === 'portal_etapa_update') {
    const { etapa_id, campos: camposEt } = body;
    if (!etapa_id || !camposEt) return res.status(400).json({ erro: 'etapa_id e campos são obrigatórios.' });
    const SHKeu = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    const agora = new Date().toISOString();
    const permEt = ['titulo','descricao','status','ordem'];
    const dadosEt = { atualizado_em: agora };
    permEt.forEach(k => { if (camposEt[k] !== undefined) dadosEt[k] = camposEt[k]; });
    await fetch(`${SB_URL}/rest/v1/projetos_etapas?id=eq.${etapa_id}`, { method: 'PATCH', headers: SHKeu, body: JSON.stringify(dadosEt) });

    // Criar log visível ao cliente quando status muda para em_andamento ou concluido
    if (camposEt.status && ['em_andamento','concluido'].includes(camposEt.status)) {
      try {
        const SHKl = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
        const rEt = await fetch(`${SB_URL}/rest/v1/projetos_etapas?id=eq.${etapa_id}&select=titulo,descricao,projeto_id`, { headers: SHKl });
        if (rEt.ok) {
          const et = (await rEt.json())[0];
          if (et) {
            const dataFmt = new Date(agora).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
            const statusTexto = camposEt.status === 'concluido' ? 'concluída' : 'iniciada';
            const icone = camposEt.status === 'concluido' ? '✅' : '🔄';
            let textoLog = `${icone} Atividade ${statusTexto}: ${et.titulo}`;
            if (et.descricao) textoLog += `\n\nObservações: ${et.descricao}`;
            textoLog += `\n\n${camposEt.status === 'concluido' ? 'Concluída' : 'Iniciada'} em: ${dataFmt}`;
            const SHKlog = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
            await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
              method: 'POST', headers: SHKlog,
              body: JSON.stringify({
                projeto_id: et.projeto_id, etapa_id,
                texto: textoLog, autor: usuarioAtual.nome,
                tipo: usuarioAtual.cargo || 'equipe',
                subtipo: 'etapa_status', visivel_cliente: true, criado_em: agora
              })
            });
          }
        }
      } catch(e) { console.error('[etapa_update] erro ao criar log:', e.message); }
    }

    return res.status(200).json({ ok: true });
  }

  // ── portal_etapa_comentario — comentário em atividade específica ──────
  if (body.action === 'portal_etapa_comentario') {
    const { etapa_id: etComId, projeto_id: pjComId, texto: txCom } = body;
    if (!etComId || !pjComId || !txCom) return res.status(400).json({ erro: 'Dados incompletos.' });
    const SHKcom = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const visCli = body.visivel_cliente !== undefined ? !!body.visivel_cliente : true;
    const rCom = await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
      method: 'POST', headers: SHKcom,
      body: JSON.stringify({ projeto_id: pjComId, etapa_id: etComId, texto: txCom, autor: usuarioAtual.nome, tipo: usuarioAtual.cargo || 'equipe', subtipo: 'etapa_comentario', visivel_cliente: visCli, criado_em: new Date().toISOString() })
    });
    const comArr = rCom.ok ? await rCom.json() : [];
    if (usuarioAtual.cargo === 'cliente' || usuarioAtual.cargo === 'parceiro') {
      try {
        const rPrCom = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${pjComId}&select=nome,responsavel&limit=1`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
        const prComArr = rPrCom.ok ? await rPrCom.json() : [];
        const nomeProjCom = prComArr.length ? prComArr[0].nome : 'um processo';
        await notificarEquipe(`💬 Portal CP — ${usuarioAtual.nome} comentou em uma atividade`, `${usuarioAtual.nome} adicionou um comentário em uma atividade do processo "${nomeProjCom}":\n\n"${String(txCom).slice(0,400)}"\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`);
      } catch {}
    }
    return res.status(200).json({ ok: true, log: Array.isArray(comArr) ? comArr[0] : comArr });
  }

  // ── portal_checklist_add — adicionar item de checklist ────────────────
  if (body.action === 'portal_checklist_add') {
    const { etapa_id: etCk, texto: txtCk } = body;
    if (!etCk || !txtCk) return res.status(400).json({ erro: 'etapa_id e texto são obrigatórios.' });
    const SHKck = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const rCk = await fetch(`${SB_URL}/rest/v1/projetos_checklist`, { method: 'POST', headers: SHKck, body: JSON.stringify({ etapa_id: etCk, texto: txtCk, concluido: false, criado_em: new Date().toISOString() }) });
    const ckArr = rCk.ok ? await rCk.json() : null;
    if (usuarioAtual.cargo === 'cliente' || usuarioAtual.cargo === 'parceiro') {
      try {
        await notificarEquipe(`✅ Portal CP — ${usuarioAtual.nome} adicionou item de checklist`, `${usuarioAtual.nome} adicionou o item "${txtCk}" a uma atividade pelo portal.\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`);
      } catch {}
    }
    return res.status(200).json({ ok: true, item: Array.isArray(ckArr) ? ckArr[0] : ckArr });
  }

  // ── portal_checklist_toggle — marcar/desmarcar checklist ─────────────
  if (body.action === 'portal_checklist_toggle') {
    const { item_id, concluido } = body;
    if (!item_id) return res.status(400).json({ erro: 'item_id obrigatório.' });
    const SHKct = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    await fetch(`${SB_URL}/rest/v1/projetos_checklist?id=eq.${item_id}`, { method: 'PATCH', headers: SHKct, body: JSON.stringify({ concluido: !!concluido }) });
    return res.status(200).json({ ok: true });
  }

  // ── portal_clientes_lista — equipe: lista todos os clientes com contagem de projetos ─
  if (body.action === 'portal_clientes_lista') {
    const SHK8 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const [rCli, rPro] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/clientes?select=id,nome,contato,email,portal_token&order=nome.asc`, { headers: SHK8 }),
      fetch(`${SB_URL}/rest/v1/projetos_cp?select=id,cliente_id,status&status=neq.arquivado`, { headers: SHK8 })
    ]);
    const clientes = rCli.ok ? await rCli.json() : [];
    const projArr = rPro.ok ? await rPro.json() : [];
    // Contar projetos por cliente
    const contagemAndamento = {}, contagemTotal = {};
    (projArr || []).forEach(p => {
      if (!p.cliente_id) return;
      contagemTotal[p.cliente_id] = (contagemTotal[p.cliente_id] || 0) + 1;
      if (p.status !== 'concluido') contagemAndamento[p.cliente_id] = (contagemAndamento[p.cliente_id] || 0) + 1;
    });
    const resultado = clientes.map(c => ({
      id: c.id,
      nome: c.nome,
      email: c.email || c.contato || null,
      portal_token: c.portal_token || null,
      total_projetos: contagemTotal[c.id] || 0,
      em_andamento: contagemAndamento[c.id] || 0
    }));
    return res.status(200).json(resultado);
  }

  // ── portal_cliente_equipe — equipe: carrega portal de um cliente por ID (sem token de cliente) ─
  if (body.action === 'portal_cliente_equipe') {
    const { cliente_id: cliId } = body;
    if (!cliId) return res.status(400).json({ erro: 'cliente_id obrigatório.' });
    const SHK9 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const rCli2 = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${cliId}&select=id,nome,criado_em,portal_token&limit=1`, { headers: SHK9 });
    const cliArr2 = rCli2.ok ? await rCli2.json() : [];
    if (!cliArr2.length) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const cli2 = cliArr2[0];
    const rP2 = await fetch(`${SB_URL}/rest/v1/projetos_cp?cliente_id=eq.${cli2.id}&order=atualizado_em.desc`, { headers: SHK9 });
    const projetos2 = rP2.ok ? await rP2.json() : [];
    if (!projetos2.length) {
      return res.status(200).json({ cliente: { id: cli2.id, nome: cli2.nome, criado_em: cli2.criado_em, portal_token: cli2.portal_token }, projetos: [], etapas: [], docs: [], logs: [] });
    }
    const ids2 = projetos2.map(p => p.id).join(',');
    const [etapas2, docs2, logs2, dils2] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/projetos_etapas?projeto_id=in.(${ids2})&order=ordem.asc`, { headers: SHK9 }).then(r => r.json()).catch(() => []),
      fetch(`${SB_URL}/rest/v1/projetos_docs?projeto_id=in.(${ids2})&order=criado_em.asc`, { headers: SHK9 }).then(r => r.json()).catch(() => []),
      fetch(`${SB_URL}/rest/v1/projetos_logs?projeto_id=in.(${ids2})&order=criado_em.asc`, { headers: SHK9 }).then(r => r.json()).catch(() => []),
      fetch(`${SB_URL}/rest/v1/diligencias?cliente_id=eq.${cli2.id}&order=data_agendada.desc.nullslast,criado_em.desc`, { headers: SHK9 }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);
    if (Array.isArray(docs2)) {
      await Promise.all(docs2.map(async d => {
        if (d.arquivo_path) d.arquivo_url = await linkArquivo(SERVICE_KEY, d.arquivo_path);
      }));
    }
    return res.status(200).json({ cliente: { id: cli2.id, nome: cli2.nome, criado_em: cli2.criado_em, portal_token: cli2.portal_token }, projetos: projetos2, etapas: etapas2, docs: docs2, logs: logs2, diligencias: dils2 || [] });
  }

  // ── portal_criar_subprojeto — criar processo filho ───────────────────
  if (body.action === 'portal_criar_subprojeto') {
    const { parent_id, cliente_id, nome: nomeSub, numero_processo, tipo_acao, vara_tribunal,
            comarca, parte_autora, parte_re, valor_causa, situacao_atual, descricao_longa,
            responsavel: respSub, status: stSub } = body;
    if (!cliente_id || !nomeSub) return res.status(400).json({ erro: 'cliente_id e nome são obrigatórios.' });
    const SHK3 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW3 = { ...SHK3, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const dadosProc = {
      cliente_id, nome: nomeSub, tipo: 'processo',
      parent_id: parent_id || null,
      numero_processo: numero_processo || null,
      tipo_acao: tipo_acao || null,
      vara_tribunal: vara_tribunal || null,
      comarca: comarca || null,
      parte_autora: parte_autora || null,
      parte_re: parte_re || null,
      valor_causa: valor_causa || null,
      situacao_atual: situacao_atual || null,
      descricao_longa: descricao_longa || null,
      responsavel: respSub || usuarioAtual.nome,
      status: stSub || 'em_andamento',
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString()
    };
    // Buscar cliente_nome para preencher campo legado
    try {
      const rCli = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${cliente_id}&select=nome&limit=1`, { headers: SHK3 });
      const cliArr = rCli.ok ? await rCli.json() : [];
      if (cliArr.length) dadosProc.cliente_nome = cliArr[0].nome;
    } catch {}
    const rCria = await fetch(`${SB_URL}/rest/v1/projetos_cp`, { method: 'POST', headers: SHW3, body: JSON.stringify(dadosProc) });
    if (!rCria.ok) return res.status(502).json({ erro: 'Erro ao criar processo.' });
    const criado = await rCria.json();
    const procId = Array.isArray(criado) ? criado[0]?.id : criado?.id;
    // Log de sistema
    if (procId) {
      await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
        method: 'POST', headers: SHW3,
        body: JSON.stringify({ projeto_id: procId, texto: `Processo criado por ${usuarioAtual.nome}.`, autor: usuarioAtual.nome, tipo: 'equipe', subtipo: 'sistema', visivel_cliente: false })
      });
    }
    if (usuarioAtual.cargo === 'cliente' || usuarioAtual.cargo === 'parceiro') {
      try {
        await notificarEquipe(`📁 Portal CP — ${usuarioAtual.nome} criou um novo assunto`, `${usuarioAtual.nome} abriu o assunto "${nomeSub}" pelo portal.\n\nAcesse: https://sistemacp.vercel.app/colaborativo.html`);
      } catch {}
    }
    return res.status(200).json({ ok: true, processo: Array.isArray(criado) ? criado[0] : criado });
  }

  // ── portal_atualizar_projeto — editar campos de processo/projeto ─────
  if (body.action === 'portal_atualizar_projeto') {
    const { projeto_id: pjUp, campos } = body;
    if (!pjUp || !campos) return res.status(400).json({ erro: 'projeto_id e campos são obrigatórios.' });
    const SHK4 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW4 = { ...SHK4, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    const camposPermitidos = ['nome','status','situacao_atual','proximos_passos','descricao_longa',
      'numero_processo','tipo_acao','vara_tribunal','comarca','parte_autora','parte_re','valor_causa','responsavel'];
    const dadosUp = { atualizado_em: new Date().toISOString() };
    const alterados = [];
    for (const k of camposPermitidos) {
      if (campos[k] !== undefined) { dadosUp[k] = campos[k]; alterados.push(k); }
    }
    await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${pjUp}`, { method: 'PATCH', headers: SHW4, body: JSON.stringify(dadosUp) });
    await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
      method: 'POST', headers: { ...SHK4, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ projeto_id: pjUp, texto: `Atualizado por ${usuarioAtual.nome}: ${alterados.join(', ')}.`, autor: usuarioAtual.nome, tipo: 'equipe', subtipo: 'sistema', visivel_cliente: false })
    });
    return res.status(200).json({ ok: true });
  }

  // ── portal_timeline_add — equipe adiciona marco cronológico ──────────
  if (body.action === 'portal_timeline_add') {
    const { projeto_id: pjTl, titulo: tituloTl, texto: textoTl, data_evento } = body;
    if (!pjTl || !textoTl) return res.status(400).json({ erro: 'projeto_id e texto são obrigatórios.' });
    const SHK5 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const dtEvento = data_evento || new Date().toISOString();
    const rTl = await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
      method: 'POST', headers: SHK5,
      body: JSON.stringify({ projeto_id: pjTl, titulo: tituloTl || null, texto: textoTl, autor: usuarioAtual.nome, tipo: 'equipe', subtipo: 'timeline', visivel_cliente: true, criado_em: dtEvento })
    });
    const tlArr = rTl.ok ? await rTl.json() : [];
    return res.status(200).json({ ok: true, log: Array.isArray(tlArr) ? tlArr[0] : tlArr });
  }

  // ── portal_update_pub — equipe publica atualização formal ao cliente ─
  if (body.action === 'portal_update_pub') {
    const { projeto_id: pjPub, titulo: tituloPub, texto: textoPub, enviar_email } = body;
    if (!pjPub || !textoPub) return res.status(400).json({ erro: 'projeto_id e texto são obrigatórios.' });
    const SHK6 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW6 = { ...SHK6, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    // Buscar projeto + cliente para email
    const rProj = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${pjPub}&select=id,nome,cliente_id,cliente_nome,responsavel&limit=1`, { headers: SHK6 });
    const projArr = rProj.ok ? await rProj.json() : [];
    if (!projArr.length) return res.status(404).json({ erro: 'Projeto não encontrado.' });
    const proj = projArr[0];
    // Inserir log
    const rPub = await fetch(`${SB_URL}/rest/v1/projetos_logs`, {
      method: 'POST', headers: SHW6,
      body: JSON.stringify({ projeto_id: pjPub, titulo: tituloPub || 'Atualização', texto: textoPub, autor: usuarioAtual.nome, tipo: 'equipe', subtipo: 'atualizacao', visivel_cliente: true })
    });
    const pubArr = rPub.ok ? await rPub.json() : [];
    const logId = Array.isArray(pubArr) ? pubArr[0]?.id : pubArr?.id;

    // Email ao cliente (se solicitado ou por padrão)
    if (enviar_email !== false) {
      let emailCliente = null;
      if (proj.cliente_id) {
        try {
          const rCli = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${proj.cliente_id}&select=email,contato,portal_token&limit=1`, { headers: SHK6 });
          const cliArr = rCli.ok ? await rCli.json() : [];
          if (cliArr.length) {
            emailCliente = cliArr[0].email || cliArr[0].contato || null;
            const portalUrl = cliArr[0].portal_token
              ? `https://sistemacp.vercel.app/portal-cliente.html?t=${cliArr[0].portal_token}${logId ? '#update-' + logId : ''}`
              : null;
            if (emailCliente && portalUrl) {
              await enviarEmail(emailCliente,
                `📋 ${tituloPub || 'Nova atualização no seu processo'} — Cavalcante Pinheiro`,
                `Olá,\n\nHá uma nova atualização sobre o seu assunto "${proj.nome}":\n\n"${String(textoPub).slice(0, 600)}${textoPub.length > 600 ? '...' : ''}"\n\nAcesse todos os detalhes e responda diretamente pelo portal:\n${portalUrl}\n\n_Cavalcante Pinheiro Advocacia_\nOAB/BA 49.675`);
            }
          }
        } catch {}
      }
    }
    return res.status(200).json({ ok: true, log: Array.isArray(pubArr) ? pubArr[0] : pubArr });
  }

  // ── portal_solicitar_doc — equipe solicita documento ao cliente ──────
  if (body.action === 'portal_solicitar_doc') {
    const { projeto_id: pjDoc, titulo: titDoc, categoria: catDoc, prazo_entrega, descricao: descDoc, enviar_email: envEmail2 } = body;
    if (!pjDoc || !titDoc) return res.status(400).json({ erro: 'projeto_id e titulo são obrigatórios.' });
    const SHK7 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const SHW7 = { ...SHK7, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const rProjD = await fetch(`${SB_URL}/rest/v1/projetos_cp?id=eq.${pjDoc}&select=id,nome,cliente_id,responsavel&limit=1`, { headers: SHK7 });
    const projDAr = rProjD.ok ? await rProjD.json() : [];
    if (!projDAr.length) return res.status(404).json({ erro: 'Projeto não encontrado.' });
    const projD = projDAr[0];
    const rDocNew = await fetch(`${SB_URL}/rest/v1/projetos_docs`, {
      method: 'POST', headers: SHW7,
      body: JSON.stringify({ projeto_id: pjDoc, titulo: titDoc, descricao: descDoc || null, categoria: catDoc || 'Geral', prazo_entrega: prazo_entrega || null, status: 'solicitado', criado_em: new Date().toISOString() })
    });
    const docNew = rDocNew.ok ? await rDocNew.json() : [];
    const docId = Array.isArray(docNew) ? docNew[0]?.id : docNew?.id;
    // Email ao cliente
    if (envEmail2 !== false && projD.cliente_id) {
      try {
        const rCli2 = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${projD.cliente_id}&select=email,contato,portal_token&limit=1`, { headers: SHK7 });
        const cliArr2 = rCli2.ok ? await rCli2.json() : [];
        if (cliArr2.length) {
          const emailC = cliArr2[0].email || cliArr2[0].contato || null;
          const portalU = cliArr2[0].portal_token
            ? `https://sistemacp.vercel.app/portal-cliente.html?t=${cliArr2[0].portal_token}${docId ? '#doc-' + docId : ''}`
            : null;
          if (emailC && portalU) {
            const prazoStr = prazo_entrega ? ` Prazo: ${prazo_entrega.split('-').reverse().join('/')}.` : '';
            await enviarEmail(emailC,
              `📄 Documento solicitado: ${titDoc} — Cavalcante Pinheiro`,
              `Olá!\n\nO escritório solicitou o seguinte documento para o processo "${projD.nome}":\n\n*${titDoc}*${prazoStr}\n${descDoc ? '\n' + descDoc + '\n' : ''}\nVocê pode enviar diretamente pelo portal:\n${portalU}\n\n_Cavalcante Pinheiro Advocacia_`);
          }
        }
      } catch {}
    }
    return res.status(200).json({ ok: true, doc: Array.isArray(docNew) ? docNew[0] : docNew });
  }

  // ── assessoria_portal — cliente vê atividades do mês (sem horas) ──
  if (body.action === 'assessoria_portal') {
    const clienteId = usuarioAtual._cliente_id;
    if (!clienteId) return res.status(403).json({ erro: 'Acesso negado.' });
    const SHKap = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const mes = body.mes || new Date().toISOString().slice(0, 7);
    const ini = `${mes}-01`;
    const fimD = new Date(new Date(ini).setMonth(new Date(ini).getMonth() + 1));
    const fim = fimD.toISOString().split('T')[0];
    const sessParams = `inicio=gte.${ini}&inicio=lt.${fim}&fim=not.is.null&order=inicio.asc&select=tipo_atividade,processo,inicio,comentario`;
    const rCliNome = await fetch(`${SB_URL}/rest/v1/clientes?id=eq.${clienteId}&select=nome&limit=1`, { headers: SHKap });
    const cliNomeRow = rCliNome.ok ? (await rCliNome.json())[0] : null;
    const clienteNomePortal = cliNomeRow?.nome || null;
    const [rSessById, rSessByNome] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/sessoes?cliente_id=eq.${clienteId}&${sessParams}`, { headers: SHKap }),
      clienteNomePortal
        ? fetch(`${SB_URL}/rest/v1/sessoes?cliente=eq.${encodeURIComponent(clienteNomePortal)}&cliente_id=is.null&${sessParams}`, { headers: SHKap })
        : Promise.resolve(null)
    ]);
    const byId = rSessById.ok ? await rSessById.json() : [];
    const byNome = (rSessByNome && rSessByNome.ok) ? await rSessByNome.json() : [];
    const sessoesAss = [...byId, ...byNome].sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
    return res.status(200).json({ sessoes: sessoesAss });
  }

  // ── Notificação de post Instagram ────────────────────────────────
  if (body.action === 'notificar_post') {
    const { tema, data_publicacao, formato, responsavel, prazo_gravacao, is_novo } = body;
    if (!responsavel) return res.status(400).json({ erro: 'Responsável não informado.' });

    const SH2 = {
      apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json', Prefer: 'return=representation'
    };

    // Normalizar nome (Laila → Laila Costa)
    const NOME_NORM = { 'Laila': 'Laila Costa' };
    const nomeEmail = NOME_NORM[responsavel] || responsavel;
    const emailDest = EMAILS_EQUIPE[nomeEmail];

    const dataFmt = data_publicacao
      ? new Date(data_publicacao + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
      : data_publicacao;

    const tituloTarefa = `Instagram — ${tema || formato || 'Post'} — ${data_publicacao || ''}`;

    // Criar tarefa em tarefas_astrea somente se o post é desta semana
    const prazo = prazo_gravacao || data_publicacao || null;
    let tarefaOk = false;
    if (data_publicacao) {
      const hoje = new Date();
      hoje.setHours(0,0,0,0);
      const diaSemana = hoje.getDay(); // 0=dom
      const inicioSemana = new Date(hoje);
      inicioSemana.setDate(hoje.getDate() - (diaSemana === 0 ? 6 : diaSemana - 1)); // segunda
      const fimSemana = new Date(inicioSemana);
      fimSemana.setDate(inicioSemana.getDate() + 6); // domingo

      const dataPub = new Date(data_publicacao + 'T00:00:00');
      const estaEstasSemana = dataPub >= inicioSemana && dataPub <= fimSemana;

      if (estaEstasSemana) {
        const rTarefa = await fetch(`${SB_URL}/rest/v1/tarefas_astrea`, {
          method: 'POST', headers: SH2,
          body: JSON.stringify({
            titulo:      tituloTarefa,
            responsavel: responsavel,
            prazo:       prazo,
            prazo_fatal: prazo,
            descricao:   `Post ${formato || ''} programado para ${dataFmt || data_publicacao}${tema ? ` — tema: ${tema}` : ''}`,
            status:      'a_fazer',
            origem:      'instagram',
          })
        });
        tarefaOk = rTarefa.ok;
        if (!tarefaOk) {
          const err = await rTarefa.text();
          console.error('[notificar_post] Erro ao criar tarefa:', rTarefa.status, err);
        }
      }
    }

    return res.status(200).json({ ok: true, tarefa: tituloTarefa, tarefa_criada: tarefaOk });
  }

  // ── BPO: Inadimplência com aging ─────────────────────────────────
  if (body.action === 'bpo_inadimplencia') {
    if (!usuarioAtual.is_admin) return res.status(403).json({ erro: 'Acesso negado.' });
    const SHb = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;

    const hojeIso = new Date().toISOString().slice(0, 10);
    const [dadosP, dadosE] = await Promise.all([
      fetch(`https://api.asaas.com/v3/payments?status=OVERDUE&dueDateLte=${hojeIso}&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`https://api.asaas.com/v3/payments?status=OVERDUE&dueDateLte=${hojeIso}&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => [])
    ]);
    const todos = [
      ...(dadosP||[]).map(p => ({ ...p, conta: 'pessoal' })),
      ...(dadosE||[]).map(p => ({ ...p, conta: 'escritorio' }))
    ];

    const asaasIds = [...new Set(todos.map(p => p.customer).filter(Boolean))];
    let clienteMap = {};
    if (asaasIds.length) {
      const rC = await fetch(`${SB_URL}/rest/v1/clientes?asaas_id=in.(${asaasIds.join(',')})&select=asaas_id,nome,contato`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []);
      (rC||[]).forEach(c => { clienteMap[c.asaas_id] = { nome: c.nome, contato: c.contato }; });
    }
    // Para IDs não encontrados no Supabase, buscar nome e telefone direto no Asaas
    const idsFaltando = asaasIds.filter(id => !clienteMap[id]);
    if (idsFaltando.length) {
      const contaDoId = {};
      todos.forEach(p => { if (!contaDoId[p.customer]) contaDoId[p.customer] = p.conta; });
      await Promise.all(idsFaltando.map(async id => {
        const key = contaDoId[id] === 'escritorio' ? KEY_E : KEY_P;
        try {
          const rc = await fetch(`https://api.asaas.com/v3/customers/${id}`, { headers: { 'access_token': key } });
          if (rc.ok) { const c = await rc.json(); if (c.name) clienteMap[id] = { nome: c.name, contato: c.mobilePhone || c.phone || null }; }
        } catch {}
      }));
    }

    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const aging = { '1-30': 0, '31-60': 0, '61-90': 0 };
    let total_overdue = 0;

    const cobrancas = todos.map(p => {
      const due = new Date(p.dueDate + 'T12:00:00');
      const dias = Math.floor((hoje - due) / 86400000);
      if (dias <= 0) return null;
      if (dias > 90) return null; // excluir 90+ do radar
      let faixa = '61-90';
      if (dias <= 30) faixa = '1-30';
      else if (dias <= 60) faixa = '31-60';
      aging[faixa] += (p.value||0);
      total_overdue += (p.value||0);
      const cli = clienteMap[p.customer] || {};
      return { id: p.id, customer: p.customer, nome: cli.nome || p.customerName || p.customer, contato: cli.contato || null, valor: p.value||0, vencimento: p.dueDate, dias_atraso: dias, faixa, conta: p.conta, descricao: p.description || '', mensalidade: !!p.subscription, link: p.invoiceUrl || null, boleto: p.bankSlipUrl || null };
    }).filter(Boolean).sort((a, b) => b.dias_atraso - a.dias_atraso);

    // Agrupar inadimplência por tipo de serviço
    const svcInadMap = {};
    cobrancas.forEach(c => {
      const svc = (c.descricao || 'Sem descrição').trim() || 'Sem descrição';
      if (!svcInadMap[svc]) svcInadMap[svc] = { valor: 0, count: 0 };
      svcInadMap[svc].valor += c.valor;
      svcInadMap[svc].count++;
    });
    const por_servico_inad = Object.entries(svcInadMap).map(([servico, d]) => ({ servico, valor: d.valor, count: d.count })).sort((a, b) => b.valor - a.valor);

    return res.status(200).json({ total_overdue, n_clientes: cobrancas.length, aging, cobrancas, por_servico_inad });
  }

  // ── BPO: Recebíveis (próximos 60 dias) ───────────────────────────
  if (body.action === 'bpo_receber') {
    if (!usuarioAtual.is_admin) return res.status(403).json({ erro: 'Acesso negado.' });
    const SHb = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;

    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const em60 = new Date(hoje); em60.setDate(em60.getDate() + 60);
    const fmtD = d => d.toISOString().slice(0, 10);

    const [dadosP, dadosE] = await Promise.all([
      fetch(`https://api.asaas.com/v3/payments?status=PENDING&dueDateGte=${fmtD(hoje)}&dueDateLte=${fmtD(em60)}&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`https://api.asaas.com/v3/payments?status=PENDING&dueDateGte=${fmtD(hoje)}&dueDateLte=${fmtD(em60)}&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => [])
    ]);
    const todos = [
      ...(dadosP||[]).map(p => ({ ...p, conta: 'pessoal' })),
      ...(dadosE||[]).map(p => ({ ...p, conta: 'escritorio' }))
    ];

    const asaasIds = [...new Set(todos.map(p => p.customer).filter(Boolean))];
    let clienteMap = {};
    if (asaasIds.length) {
      const rC = await fetch(`${SB_URL}/rest/v1/clientes?asaas_id=in.(${asaasIds.join(',')})&select=asaas_id,nome`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []);
      (rC||[]).forEach(c => { clienteMap[c.asaas_id] = c.nome; });
    }
    // Para IDs não resolvidos pelo Supabase, buscar nome diretamente no Asaas
    const idsFaltandoR = asaasIds.filter(id => !clienteMap[id]);
    if (idsFaltandoR.length) {
      const contaDoIdR = {};
      todos.forEach(p => { if (!contaDoIdR[p.customer]) contaDoIdR[p.customer] = p.conta; });
      await Promise.all(idsFaltandoR.map(async id => {
        const key = contaDoIdR[id] === 'escritorio' ? KEY_E : KEY_P;
        try {
          const rc = await fetch(`https://api.asaas.com/v3/customers/${id}`, { headers: { 'access_token': key } });
          if (rc.ok) { const c = await rc.json(); if (c.name) clienteMap[id] = c.name; }
        } catch {}
      }));
    }

    const semanas = {};
    let total_a_receber = 0;
    todos.forEach(p => {
      const due = new Date(p.dueDate + 'T12:00:00');
      const ini = new Date(due); ini.setDate(due.getDate() - due.getDay());
      const key = fmtD(ini);
      if (!semanas[key]) semanas[key] = { semana_inicio: key, total: 0, cobrancas: [] };
      semanas[key].total += (p.value||0);
      semanas[key].cobrancas.push({ id: p.id, nome: clienteMap[p.customer] || p.customerName || p.customer, valor: p.value||0, vencimento: p.dueDate, conta: p.conta, mensalidade: !!p.subscription, link: p.invoiceUrl || null, boleto: p.bankSlipUrl || null });
      total_a_receber += (p.value||0);
    });

    const por_semana = Object.values(semanas).sort((a, b) => a.semana_inicio.localeCompare(b.semana_inicio));
    return res.status(200).json({ total_a_receber, n_cobrancas: todos.length, por_semana });
  }

  // ── BPO: DRE do mês ──────────────────────────────────────────────
  if (body.action === 'bpo_dre') {
    if (!usuarioAtual.is_admin) return res.status(403).json({ erro: 'Acesso negado.' });
    const mes = parseInt(body.mes) || (new Date().getMonth() + 1);
    const ano = parseInt(body.ano) || new Date().getFullYear();
    const SHb = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;

    const mesStr = String(mes).padStart(2, '0');
    const dataIni = `${ano}-${mesStr}-01`;
    const dataFim = new Date(ano, mes, 0).toISOString().slice(0, 10);

    const [pagRecP, pagRecE, rLanc, rRep, rDesp] = await Promise.all([
      fetch(`https://api.asaas.com/v3/payments?status=RECEIVED&paymentDateGte=${dataIni}&paymentDateLte=${dataFim}&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`https://api.asaas.com/v3/payments?status=RECEIVED&paymentDateGte=${dataIni}&paymentDateLte=${dataFim}&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/lancamentos_manuais?mes=eq.${mes}&ano=eq.${ano}`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/repasses?mes=eq.${mes}&ano=eq.${ano}`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/despesas?mes=eq.${mes}&ano=eq.${ano}`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    const todosRecP = pagRecP || [];
    const todosRecE = pagRecE || [];
    const honorariosAsaas = [...todosRecP, ...todosRecE].reduce((s, p) => s + (p.value||0), 0);
    const honorariosLanc = (rLanc||[]).reduce((s, l) => s + (l.valor||0), 0);
    const totalHonorarios = honorariosAsaas + honorariosLanc;
    const totalRepasses = (rRep||[]).reduce((s, r) => s + (r.valor||0), 0);
    const totalDespesas = (rDesp||[]).filter(d => !d.excluido).reduce((s, d) => s + (d.valor||0), 0);
    const resultado = totalHonorarios - totalRepasses - totalDespesas;

    // Agrupar receitas por tipo de serviço
    const svcMap = {};
    [...todosRecP, ...todosRecE].forEach(p => {
      const svc = (p.description || 'Sem descrição').trim() || 'Sem descrição';
      if (!svcMap[svc]) svcMap[svc] = 0;
      svcMap[svc] += (p.value || 0);
    });
    const por_servico = Object.entries(svcMap).map(([servico, valor]) => ({ servico, valor })).sort((a, b) => b.valor - a.valor);

    // Buscar mês anterior para comparação
    const mesPrevD = mes === 1 ? 12 : mes - 1;
    const anoPrevD = mes === 1 ? ano - 1 : ano;
    const msP = String(mesPrevD).padStart(2, '0');
    const dIniP = `${anoPrevD}-${msP}-01`;
    const dFimP = new Date(anoPrevD, mesPrevD, 0).toISOString().slice(0, 10);
    const [prP, prE] = await Promise.all([
      fetch(`https://api.asaas.com/v3/payments?status=RECEIVED&paymentDateGte=${dIniP}&paymentDateLte=${dFimP}&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`https://api.asaas.com/v3/payments?status=RECEIVED&paymentDateGte=${dIniP}&paymentDateLte=${dFimP}&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => [])
    ]);
    const honorarios_mes_anterior = [...(prP||[]), ...(prE||[])].reduce((s, p) => s + (p.value||0), 0);

    // Resolver nomes dos clientes Asaas
    const todosAsaasDre = [
      ...todosRecP.map(p => ({ ...p, _conta: 'pessoal' })),
      ...todosRecE.map(p => ({ ...p, _conta: 'escritorio' }))
    ];
    const asaasIdsDre = [...new Set(todosAsaasDre.map(p => p.customer).filter(Boolean))];
    let clienteMapDre = {};
    if (asaasIdsDre.length) {
      const rCD = await fetch(`${SB_URL}/rest/v1/clientes?asaas_id=in.(${asaasIdsDre.join(',')})&select=asaas_id,nome`, { headers: SHb }).then(r => r.ok ? r.json() : []).catch(() => []);
      (rCD||[]).forEach(c => { clienteMapDre[c.asaas_id] = c.nome; });
    }
    const idsFaltandoDre = asaasIdsDre.filter(id => !clienteMapDre[id]);
    if (idsFaltandoDre.length) {
      const contaDre = {};
      todosAsaasDre.forEach(p => { if (!contaDre[p.customer]) contaDre[p.customer] = p._conta; });
      await Promise.all(idsFaltandoDre.map(async id => {
        const key = contaDre[id] === 'escritorio' ? KEY_E : KEY_P;
        try {
          const rc = await fetch(`https://api.asaas.com/v3/customers/${id}`, { headers: { 'access_token': key } });
          if (rc.ok) { const c = await rc.json(); if (c.name) clienteMapDre[id] = c.name; }
        } catch {}
      }));
    }

    // Pagamentos individuais para edição de categoria na UI
    const pagamentos = [
      ...todosRecP.map(p => ({ id: p.id, customer: p.customer||null, source: 'asaas_pessoal', nome: clienteMapDre[p.customer] || p.customerName || p.customer || '—', valor: p.value||0, descricao_asaas: p.description || '' })),
      ...todosRecE.map(p => ({ id: p.id, customer: p.customer||null, source: 'asaas_escritorio', nome: clienteMapDre[p.customer] || p.customerName || p.customer || '—', valor: p.value||0, descricao_asaas: p.description || '' })),
      ...(rLanc||[]).map(l => ({ id: `lm_${l.id}`, customer: null, source: 'manual', nome: l.cliente || '—', valor: parseFloat(l.valor)||0, descricao_asaas: l.descricao || '' }))
    ].sort((a, b) => b.valor - a.valor);

    return res.status(200).json({
      mes, ano, honorarios: totalHonorarios, repasses: totalRepasses,
      despesas: totalDespesas, resultado, por_servico, honorarios_mes_anterior,
      pagamentos,
      detalhe: {
        honorarios_asaas: honorariosAsaas, honorarios_lancamentos: honorariosLanc,
        n_repasses: (rRep||[]).length, n_despesas: (rDesp||[]).filter(d => !d.excluido).length
      }
    });
  }

  // ── CARTEIRA: Painel de gestoras ────────────────────────────────
  // ── PAINEL COMERCIAL UNIFICADO ──────────────────────────────────
  if (body.action === 'comercial_painel') {
    const SHcp = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const hoje = new Date();
    const mesIni = `${hoje.getFullYear()}-${String(hoje.getMonth()+1).padStart(2,'0')}-01`;
    const mesFim = new Date(hoje.getFullYear(), hoje.getMonth()+1, 1).toISOString().split('T')[0];

    const [rLeads, rDemandas, rDemandasDetalhe, rMapa, rContatos] = await Promise.all([
      // CRM leads de prospecção (comissionados)
      fetch(`${SB_URL}/rest/v1/leads?select=etapa,updated_at`, { headers: SHcp }).then(r => r.ok ? r.json() : []).catch(() => []),
      // Demandas de expansão (resumo por gestora/status)
      fetch(`${SB_URL}/rest/v1/carteira_demandas?select=gestora,status,valor_primeiro_mes,servico_proposto,created_at`, { headers: SHcp }).then(r => r.ok ? r.json() : []).catch(() => []),
      // Demandas com detalhes de cliente
      fetch(`${SB_URL}/rest/v1/carteira_demandas?select=id,gestora,status,servico_proposto,valor_primeiro_mes,criado_em,cliente_id,clientes(nome)&order=criado_em.desc&limit=100`, { headers: SHcp }).then(r => r.ok ? r.json() : []).catch(() => []),
      // Clientes em risco alto
      fetch(`${SB_URL}/rest/v1/carteira_mapa?nivel_risco=eq.Alto&select=cliente_id,gestora,motivo_risco`, { headers: SHcp }).then(r => r.ok ? r.json() : []).catch(() => []),
      // Contatos este mês para saúde da carteira
      fetch(`${SB_URL}/rest/v1/carteira_contatos?data_contato=gte.${mesIni}&data_contato=lt.${mesFim}&select=gestora,cliente_id,iniciativa`, { headers: SHcp }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    // CRM: contagem por etapa
    const etapas = {};
    (rLeads||[]).forEach(l => { etapas[l.etapa] = (etapas[l.etapa]||0) + 1; });
    const convertidosMes = (rLeads||[]).filter(l => l.etapa === 'convertido' && (l.updated_at||'').startsWith(mesIni.slice(0,7))).length;

    // Expansão: contagem por status
    const porStatus = {};
    const porGestora = {};
    (rDemandas||[]).forEach(d => {
      porStatus[d.status] = (porStatus[d.status]||0) + 1;
      if (!porGestora[d.gestora]) porGestora[d.gestora] = { Identificado:0, Proposto:0, Aceito:0, Recusado:0, receita:0 };
      porGestora[d.gestora][d.status] = (porGestora[d.gestora][d.status]||0) + 1;
      if (d.status === 'Aceito') porGestora[d.gestora].receita += (d.valor_primeiro_mes||0);
    });

    // Demandas detalhadas por gestora (para os cards)
    const demandasPorGestora = {};
    (rDemandasDetalhe||[]).forEach(d => {
      if (!demandasPorGestora[d.gestora]) demandasPorGestora[d.gestora] = [];
      demandasPorGestora[d.gestora].push({
        id: d.id,
        status: d.status,
        servico: d.servico_proposto,
        valor: d.valor_primeiro_mes,
        criado_em: d.criado_em,
        cliente: d.clientes?.nome || null,
        cliente_id: d.cliente_id
      });
    });

    return res.status(200).json({
      crm: { por_etapa: etapas, convertidos_mes: convertidosMes },
      expansao: { por_status: porStatus, por_gestora: porGestora, por_gestora_detalhe: demandasPorGestora },
      alertas: { clientes_risco: (rMapa||[]).length, risco_detalhe: rMapa||[] },
      contatos_mes: (rContatos||[]).length
    });
  }

  if (body.action === 'carteira_painel') {
    const SHc = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const gestoraBusca = body.gestora || null;
    const hoje = new Date();

    const mesIni = `${hoje.getFullYear()}-${String(hoje.getMonth()+1).padStart(2,'0')}-01`;
    const mesFim = new Date(hoje.getFullYear(), hoje.getMonth()+1, 1).toISOString().split('T')[0];

    let cliUrl = `${SB_URL}/rest/v1/clientes?select=id,nome,gestora_titular,co_gestora,status_relacionamento,segmento,data_entrada&status_relacionamento=neq.Cancelado&order=nome.asc&limit=1000`;
    if (gestoraBusca && !usuarioAtual.is_admin) {
      cliUrl += `&or=(gestora_titular.eq.${encodeURIComponent(gestoraBusca)},co_gestora.eq.${encodeURIComponent(gestoraBusca)})`;
    } else if (gestoraBusca) {
      cliUrl += `&gestora_titular=eq.${encodeURIComponent(gestoraBusca)}`;
    }

    // Pós-venda: tenta trazer os campos de contrato; se a migração ainda não rodou, cai para a consulta antiga.
    const cliUrlPos = cliUrl.replace('select=id,nome,gestora_titular,co_gestora,status_relacionamento,segmento,data_entrada',
      'select=id,nome,gestora_titular,co_gestora,status_relacionamento,segmento,data_entrada,produto,contrato_inicio,contrato_fim,renovacao_status');
    const buscarClientes = async () => {
      const r1 = await fetch(cliUrlPos, { headers: SHc }).catch(() => null);
      if (r1 && r1.ok) return r1.json();
      const r2 = await fetch(cliUrl, { headers: SHc }).catch(() => null);
      return r2 && r2.ok ? r2.json() : [];
    };

    const [rCli, rContatos, rTarefas, rSessoes, rMapas] = await Promise.all([
      buscarClientes(),
      fetch(`${SB_URL}/rest/v1/carteira_contatos?select=cliente_id,data_contato,iniciativa&order=data_contato.desc`, { headers: SHc }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/tarefas_astrea?select=id,cliente_id&status=neq.concluido`, { headers: SHc }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/sessoes?select=cliente_id,duracao_minutos&inicio=gte.${mesIni}&inicio=lt.${mesFim}&fim=not.is.null`, { headers: SHc }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/carteira_mapa?select=cliente_id,nivel_risco,trimestre,criado_em&order=criado_em.desc`, { headers: SHc }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    // Último mapa de risco de cada cliente
    const riscoPorCli = {};
    (rMapas||[]).forEach(m => { if (!riscoPorCli[m.cliente_id]) riscoPorCli[m.cliente_id] = m; });

    const contatosPorCli = {};
    (rContatos||[]).forEach(c => {
      if (!contatosPorCli[c.cliente_id]) contatosPorCli[c.cliente_id] = [];
      contatosPorCli[c.cliente_id].push(c);
    });

    const tarefasPorCli = {};
    (rTarefas||[]).forEach(t => {
      if (!tarefasPorCli[t.cliente_id]) tarefasPorCli[t.cliente_id] = 0;
      tarefasPorCli[t.cliente_id]++;
    });

    const horasPorCli = {};
    (rSessoes||[]).forEach(s => {
      if (!horasPorCli[s.cliente_id]) horasPorCli[s.cliente_id] = 0;
      horasPorCli[s.cliente_id] += (s.duracao_minutos || 0);
    });

    const clientes = (rCli||[]).map(c => {
      const contatos = contatosPorCli[c.id] || [];
      const ultimoProativo = contatos.find(ct => ct.iniciativa === 'Gestora');
      const diasSemContato = ultimoProativo
        ? Math.floor((hoje - new Date(ultimoProativo.data_contato)) / 86400000)
        : null;
      const diasComoCliente = c.data_entrada
        ? Math.floor((hoje - new Date(c.data_entrada)) / 86400000)
        : null;
      const corSaude = diasSemContato === null ? 'green'
        : diasSemContato <= 14 ? 'green'
        : diasSemContato <= 20 ? 'yellow'
        : 'red';
      return {
        ...c,
        dias_como_cliente: diasComoCliente,
        ultimo_contato: ultimoProativo ? ultimoProativo.data_contato : null,
        dias_sem_contato: diasSemContato,
        n_tarefas_abertas: tarefasPorCli[c.id] || 0,
        horas_mes: Math.round((horasPorCli[c.id] || 0) / 60 * 10) / 10,
        cor_saude: corSaude,
        dias_para_vencer: c.contrato_fim
          ? Math.ceil((new Date(c.contrato_fim + 'T12:00:00') - hoje) / 86400000)
          : null,
        risco_atual: riscoPorCli[c.id] ? riscoPorCli[c.id].nivel_risco : null,
        risco_trimestre: riscoPorCli[c.id] ? riscoPorCli[c.id].trimestre : null
      };
    });

    return res.status(200).json({ clientes });
  }

  // ── CARTEIRA: Registrar contato ──────────────────────────────────
  if (body.action === 'carteira_contato_add') {
    const { cliente_id, gestora, iniciativa, data_contato, canal, tipo, resumo, origem, nota, agendado_para } = body;
    if (!cliente_id || !gestora || !iniciativa || !data_contato || !canal || !tipo || !resumo)
      return res.status(400).json({ erro: 'Campos obrigatórios: cliente_id, gestora, iniciativa, data_contato, canal, tipo, resumo.' });
    if ((resumo||'').length < 10)
      return res.status(400).json({ erro: 'Resumo deve ter pelo menos 10 caracteres.' });

    const notaVal = nota && Number.isInteger(Number(nota)) && Number(nota) >= 1 && Number(nota) <= 5 ? Number(nota) : null;
    const SHc2 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const r = await fetch(`${SB_URL}/rest/v1/carteira_contatos`, {
      method: 'POST', headers: SHc2,
      body: JSON.stringify({ cliente_id, gestora, iniciativa, data_contato, canal, tipo, resumo, origem: origem || 'manual', nota: notaVal, agendado_para: agendado_para || null })
    });
    if (!r.ok) { const e = await r.text(); return res.status(500).json({ erro: 'Erro ao salvar contato.', detalhe: e }); }
    const d = await r.json();
    return res.status(200).json(Array.isArray(d) ? d[0] : d);
  }

  // ── CARTEIRA: Mapa trimestral ────────────────────────────────────
  if (body.action === 'carteira_mapa_add') {
    const { cliente_id, gestora, trimestre, nivel_risco, motivo_risco, oportunidade } = body;
    if (!cliente_id || !gestora || !trimestre || !nivel_risco)
      return res.status(400).json({ erro: 'Campos obrigatórios: cliente_id, gestora, trimestre, nivel_risco.' });

    const SHm = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const r = await fetch(`${SB_URL}/rest/v1/carteira_mapa`, {
      method: 'POST', headers: SHm,
      body: JSON.stringify({ cliente_id, gestora, trimestre, nivel_risco, motivo_risco: motivo_risco || null, oportunidade: oportunidade || null })
    });
    if (!r.ok) { const e = await r.text(); return res.status(500).json({ erro: 'Erro ao salvar mapa.', detalhe: e }); }
    const d = await r.json();

    if (nivel_risco === 'Alto') {
      await notificarEquipe(
        `🔴 Alerta de Carteira — Cliente em risco alto`,
        `${gestora} classificou um cliente como risco ALTO no mapa de ${trimestre}.\n\nMotivo: ${motivo_risco || '—'}\n\nAcesse: https://sistemacp.vercel.app/carteiras.html`
      ).catch(() => {});
    }
    return res.status(200).json(Array.isArray(d) ? d[0] : d);
  }

  // ── CARTEIRA: Atualizar status de demanda ────────────────────────
  if (body.action === 'carteira_demanda_update') {
    const { id, status } = body;
    if (!id || !status) return res.status(400).json({ erro: 'id e status são obrigatórios.' });
    const validos = ['Identificado', 'Proposto', 'Aceito', 'Recusado'];
    if (!validos.includes(status)) return res.status(400).json({ erro: `Status inválido. Use: ${validos.join(', ')}` });

    const SHd = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const r = await fetch(`${SB_URL}/rest/v1/carteira_demandas?id=eq.${id}`, {
      method: 'PATCH', headers: SHd,
      body: JSON.stringify({ status })
    });
    if (!r.ok) { const e = await r.text(); return res.status(500).json({ erro: 'Erro ao atualizar demanda.', detalhe: e }); }
    const d = await r.json();
    return res.status(200).json(Array.isArray(d) ? d[0] : d);
  }

  // ── CARTEIRA: Apuração de bônus ──────────────────────────────────
  if (body.action === 'carteira_bonus') {
    const { gestora, mes } = body;
    if (!gestora || !mes) return res.status(400).json({ erro: 'gestora e mes (YYYY-MM) são obrigatórios.' });

    const SHb2 = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
    const ini = `${mes}-01`;
    const fim = new Date(new Date(ini).setMonth(new Date(ini).getMonth() + 1)).toISOString().split('T')[0];

    const [rCli, rContatos, rMapas, rDemandas] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/clientes?gestora_titular=eq.${encodeURIComponent(gestora)}&status_relacionamento=neq.Cancelado&select=id,nome,status_relacionamento`, { headers: SHb2 }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/carteira_contatos?gestora=eq.${encodeURIComponent(gestora)}&iniciativa=eq.Gestora&data_contato=gte.${ini}&data_contato=lt.${fim}&select=cliente_id`, { headers: SHb2 }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/carteira_mapa?gestora=eq.${encodeURIComponent(gestora)}&select=cliente_id,nivel_risco`, { headers: SHb2 }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/carteira_demandas?gestora=eq.${encodeURIComponent(gestora)}&status=eq.Aceito&criado_em=gte.${ini}&criado_em=lt.${fim}&select=id,servico_proposto,valor_primeiro_mes`, { headers: SHb2 }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    const totalCli = (rCli||[]).length;
    const contatadosIds = new Set((rContatos||[]).map(c => c.cliente_id));
    const contatadosNoMes = contatadosIds.size;
    const pctContato = totalCli > 0 ? Math.round((contatadosNoMes / totalCli) * 100) : 0;
    const comMapa = new Set((rMapas||[]).map(m => m.cliente_id)).size;
    const novasDemandas = (rDemandas||[]).length;
    const receitaNovasDemandas = (rDemandas||[]).reduce((s, d) => s + (d.valor_primeiro_mes || 0), 0);

    return res.status(200).json({
      gestora, mes,
      total_clientes: totalCli,
      contato_proativo: { contatados: contatadosNoMes, total: totalCli, percentual: pctContato, meta: 80, atingido: pctContato >= 80 },
      mapa_preenchido: { clientes_com_mapa: comMapa, total: totalCli, percentual: totalCli > 0 ? Math.round(comMapa/totalCli*100) : 0, atingido: comMapa >= totalCli * 0.8 },
      novas_demandas: { quantidade: novasDemandas, receita_estimada: receitaNovasDemandas, atingido: novasDemandas >= 2 },
      clientes_contatados: [...contatadosIds]
    });
  }

  // ── Upsert de configurações de marketing (admin only) ────────────
  // ── THREADS DE COMENTÁRIOS ──────────────────────────────────────
  if (body.action === 'inserir_comentario') {
    const { tarefa_id, texto, mencoes } = body;
    if (!tarefa_id || !texto) return res.status(400).json({ erro: 'tarefa_id e texto obrigatórios.' });
    const SHc = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' };
    const rC = await fetch(`${SB_URL}/rest/v1/tarefa_comentarios`, {
      method: 'POST', headers: SHc,
      body: JSON.stringify({ tarefa_id, autor: usuarioAtual.nome, texto, mencoes: mencoes || [], criado_em: new Date().toISOString() })
    });
    if (!rC.ok) { const e = await rC.text().catch(()=>''); return res.status(rC.status).json({ erro: 'Erro ao inserir comentário.', detalhe: e }); }
    const [comentario] = await rC.json();
    if (mencoes && mencoes.length) {
      let tituloTarefa = '';
      try {
        const tR = await fetch(`${SB_URL}/rest/v1/tarefas?id=eq.${tarefa_id}&select=titulo`, { headers: SHc });
        if (tR.ok) { const [t] = await tR.json(); if (t) tituloTarefa = t.titulo; }
      } catch(e) {}
      const nomeAutor = usuarioAtual.nome.split(' ')[0];
      for (const dest of mencoes) {
        if (dest === usuarioAtual.nome) continue;
        await fetch(`${SB_URL}/rest/v1/notificacoes`, {
          method: 'POST', headers: { ...SHc, 'Prefer': 'return=minimal' },
          body: JSON.stringify({ tipo: 'comentou', mensagem: `${nomeAutor} mencionou você em "${tituloTarefa || 'uma tarefa'}"`, autor: usuarioAtual.nome, destinatario: dest, criado_em: new Date().toISOString() })
        });
      }
    }
    return res.status(200).json(comentario || { ok: true });
  }

  if (body.action === 'marcar_mencoes_lidas') {
    const { tarefa_id } = body;
    if (!tarefa_id) return res.status(400).json({ erro: 'tarefa_id obrigatório.' });
    const SHm = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal,resolution=merge-duplicates' };
    const rM = await fetch(`${SB_URL}/rest/v1/mencoes_lidas`, {
      method: 'POST', headers: SHm,
      body: JSON.stringify({ tarefa_id, usuario: usuarioAtual.nome, visto_em: new Date().toISOString() })
    });
    if (!rM.ok) return res.status(rM.status).json({ erro: 'Erro ao marcar como lida.' });
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'mencoes_pendentes') {
    const nome = usuarioAtual.nome;
    const SHp = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
    const encNome = encodeURIComponent(nome);
    const rComm = await fetch(`${SB_URL}/rest/v1/tarefa_comentarios?mencoes=cs.{"${nome}"}&select=id,tarefa_id,criado_em`, { headers: SHp });
    if (!rComm.ok) return res.status(200).json({});
    const comentarios = await rComm.json();
    if (!comentarios.length) return res.status(200).json({});
    const rLidas = await fetch(`${SB_URL}/rest/v1/mencoes_lidas?usuario=eq.${encNome}&select=tarefa_id,visto_em`, { headers: SHp });
    const lidasData = rLidas.ok ? await rLidas.json() : [];
    const lidaMap = Object.fromEntries(lidasData.map(l => [l.tarefa_id, l.visto_em]));
    const pendentes = {};
    for (const c of comentarios) {
      const visto = lidaMap[c.tarefa_id];
      if (!visto || c.criado_em > visto) pendentes[c.tarefa_id] = (pendentes[c.tarefa_id] || 0) + 1;
    }
    return res.status(200).json(pendentes);
  }

  if (body.action === 'editar_comentario') {
    const { id, texto } = body;
    if (!id || !texto) return res.status(400).json({ erro: 'id e texto obrigatórios.' });
    const SHe = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' };
    const rGet = await fetch(`${SB_URL}/rest/v1/tarefa_comentarios?id=eq.${encodeURIComponent(id)}&select=autor`, { headers: SHe });
    if (!rGet.ok) return res.status(400).json({ erro: 'Comentário não encontrado.' });
    const [cmt] = await rGet.json();
    if (!cmt) return res.status(404).json({ erro: 'Comentário não encontrado.' });
    if (cmt.autor !== usuarioAtual.nome) return res.status(403).json({ erro: 'Sem permissão.' });
    const rUpd = await fetch(`${SB_URL}/rest/v1/tarefa_comentarios?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: SHe,
      body: JSON.stringify({ texto })
    });
    if (!rUpd.ok) return res.status(rUpd.status).json({ erro: 'Erro ao editar.' });
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'excluir_comentario') {
    const { id } = body;
    if (!id) return res.status(400).json({ erro: 'id obrigatório.' });
    const SHd = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
    const rGet = await fetch(`${SB_URL}/rest/v1/tarefa_comentarios?id=eq.${encodeURIComponent(id)}&select=autor`, { headers: SHd });
    if (!rGet.ok) return res.status(400).json({ erro: 'Comentário não encontrado.' });
    const [cmt] = await rGet.json();
    if (!cmt) return res.status(404).json({ erro: 'Comentário não encontrado.' });
    if (cmt.autor !== usuarioAtual.nome) return res.status(403).json({ erro: 'Sem permissão.' });
    const rDel = await fetch(`${SB_URL}/rest/v1/tarefa_comentarios?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: { ...SHd, 'Prefer': 'return=minimal' }
    });
    if (!rDel.ok) return res.status(rDel.status).json({ erro: 'Erro ao excluir.' });
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'upsert_config') {
    if (!usuarioAtual.is_admin) return res.status(403).json({ erro: 'Acesso negado.' });
    const { chave, valor } = body;
    if (!chave) return res.status(400).json({ erro: 'chave obrigatória.' });
    const SHup = {
      apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=minimal,resolution=merge-duplicates'
    };
    const r = await fetch(`${SB_URL}/rest/v1/marketing_config`, {
      method: 'POST', headers: SHup,
      body: JSON.stringify({ chave, valor, atualizado_em: new Date().toISOString() })
    });
    if (!r.ok) {
      const err = await r.text().catch(() => '');
      return res.status(r.status).json({ erro: 'Erro ao salvar configuração.', detalhe: err });
    }
    return res.status(200).json({ ok: true });
  }

  // ── 2. Validar tabela e operação ─────────────────────────────────
  const { tabela, filtros = '', dados } = body;

  if (!tabela || !TABELAS_PERMITIDAS.has(tabela)) {
    return res.status(400).json({ erro: `Tabela não permitida: ${tabela}` });
  }

  // Não-admins não acessam a tabela de usuários
  if (tabela === 'usuarios' && !usuarioAtual.is_admin) {
    return res.status(403).json({ erro: 'Acesso negado.' });
  }

  const SH = {
    apikey:        SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    'Content-Type': 'application/json',
    'Prefer':       'return=representation'
  };

  // ── 3. Executar operação com service role ────────────────────────
  try {
    const url = `${SB_URL}/rest/v1/${tabela}${filtros ? '?' + filtros : ''}`;

    let r;
    // GET e SELECT (POST sem _op=insert) → SELECT
    if (req.method === 'GET' || (req.method === 'POST' && body._op !== 'insert')) {
      r = await fetch(url, { headers: SH });
    } else if (req.method === 'POST' && body._op === 'insert') {
      r = await fetch(url, { method: 'POST', headers: SH, body: JSON.stringify(dados) });
    } else if (req.method === 'PATCH') {
      r = await fetch(url, { method: 'PATCH', headers: SH, body: JSON.stringify(dados) });
    } else if (req.method === 'DELETE') {
      r = await fetch(url, { method: 'DELETE', headers: { ...SH, Prefer: 'return=minimal' } });
      return res.status(r.status).end();
    } else {
      return res.status(405).json({ erro: 'Método não permitido.' });
    }

    const resultado = await r.json();
    return res.status(r.status).json(resultado);

  } catch (e) {
    return res.status(500).json({ erro: e.message });
  }
};
