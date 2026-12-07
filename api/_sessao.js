// Confere a sessão da colaboradora (mesmo crachá usado pelo /api/db).
// Usado pelas rotas dos agentes (Natália, Laura, Helena, financeiro, marketing)
// para que só quem está logado no sistema gaste a chave da API.
// O prefixo "_" faz o Vercel não contar este arquivo como função.
const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';

async function validarSessao(req) {
  const token = req.headers['x-session-token'];
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!token || !SERVICE_KEY) return null;
  try {
    const [username, senhaHash, timestamp] = Buffer.from(token, 'base64').toString('utf8').split(':');
    if (!username || !senhaHash || Date.now() - Number(timestamp) > 12 * 3600 * 1000) return null;
    const r = await fetch(
      `${SB_URL}/rest/v1/usuarios?username=eq.${encodeURIComponent(username)}&senha_hash=eq.${encodeURIComponent(senhaHash)}&ativo=eq.true&select=id,username,nome,is_admin&limit=1`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
    );
    const users = r.ok ? await r.json() : [];
    return users[0] || null;
  } catch {
    return null;
  }
}

// Cabeçalhos comuns das rotas dos agentes: só o próprio sistema pode chamar.
function cabecalhos(res) {
  res.setHeader('Access-Control-Allow-Origin', 'https://sistemacp.vercel.app');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-session-token');
  res.setHeader('Content-Type', 'application/json');
}

module.exports = { validarSessao, cabecalhos };
