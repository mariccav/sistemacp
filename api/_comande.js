// api/_comande.js — Robô que publica o artigo no blog do site pelo painel Comande (HITMO, HostGator).
// Mapeado em 30/11/2026 (Comande 6.6.0):
//   login:  POST /comande/login/ (login, password) → 302; login recusado volta para /comande/login/
//   post:   POST /comande/blog/register/ multipart: image, image_caption, created_by, category_id, title,
//           description (máx. 250, vira a meta description), body (HTML), tags (vira meta keywords),
//           page (final do endereço), created_at, sort_order, status (1 habilitado / 0 desabilitado), register=true
//   endereço público: /blogs/blog/AAAA/MM/DD/<page>/
// Credenciais: COMANDE_LOGIN e COMANDE_SENHA no Vercel, cadastradas pela própria Mariana.
// O servidor tem Mod_Security: todo pedido leva cabeçalhos de navegador.

const SITE = 'https://www.cavalcantepinheiroadv.com.br';
const AUTOR_MARIANA = '13';
const CATEGORIA_BLOG = '1';
const BASE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9'
};

// Navegador mínimo: guarda cookies e não segue redirecionamento sozinho (para ver para onde o painel manda).
function sessao() {
  const cookies = {};
  const guardar = r => (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach(c => {
    const [par] = c.split(';'); const i = par.indexOf('=');
    cookies[par.slice(0, i).trim()] = par.slice(i + 1).trim();
  });
  const pedir = async (url, opts = {}) => {
    const r = await fetch(url, {
      ...opts, redirect: 'manual',
      headers: { ...BASE_HEADERS, Referer: `${SITE}/comande/`, Origin: SITE, Cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '), ...(opts.headers || {}) }
    });
    guardar(r);
    if (r.status === 406) throw new Error('O servidor do site (Mod_Security) bloqueou o robô. Publique pelo painel e avise o Claude.');
    return r;
  };
  return { pedir, nomes: () => Object.keys(cookies) };
}

const agoraBahia = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 19); // AAAA-MM-DDTHH:MM:SS

async function entrar(s) {
  const login = process.env.COMANDE_LOGIN, senha = process.env.COMANDE_SENHA;
  if (!login || !senha) throw new Error('Login do Comande não cadastrado no Vercel (COMANDE_LOGIN e COMANDE_SENHA).');
  await s.pedir(`${SITE}/comande/login/`);
  const r = await s.pedir(`${SITE}/comande/login/`, {
    method: 'POST', body: new URLSearchParams({ login, password: senha }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: `${SITE}/comande/login/` }
  });
  // O Comande sempre redireciona para /comande/login/ depois do POST; com login aceito, essa página
  // manda para o painel (/comande/). Por isso seguimos os redirecionamentos e olhamos onde termina.
  const destino = r.headers.get('location') || '';
  let url = destino, final = '';
  for (let i = 0; i < 5 && url; i++) {
    const x = await s.pedir(url.startsWith('http') ? url : SITE + url);
    if (x.status >= 300 && x.status < 400) { url = x.headers.get('location'); continue; }
    final = await x.text(); break;
  }
  if (!final.includes('/comande/logout/') || final.includes('id="login-form"')) throw new Error('O Comande recusou o login. Confira o usuário e a senha do Comande.');
  // Confirma que a tela de cadastro abre (sessão válida)
  const f = await s.pedir(`${SITE}/comande/blog/register/`);
  const html = await f.text();
  if (f.status !== 200 || !html.includes('name="title"')) {
    const diag = `login ${r.status} → ${destino || '(sem destino)'}; cadastro ${f.status}; servidor ${f.headers.get('server') || '?'}; cf-ray ${f.headers.get('cf-ray') ? 'sim' : 'não'}; cookies ${s.nomes().join(',')}; corpo: ${html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)}`;
    throw new Error(`Entrou no Comande, mas a tela de cadastro do blog não abriu (status ${f.status}). Diagnóstico: ${diag}`);
  }
}

async function capa(arquivo) {
  const r = await fetch(`https://sistemacp.vercel.app/capas-blog/${encodeURIComponent(arquivo)}`);
  if (!r.ok) throw new Error(`Capa ${arquivo} não encontrada.`);
  return new Blob([await r.arrayBuffer()], { type: 'image/jpeg' });
}

// Publica e devolve o endereço público. habilitado=false grava como rascunho no Comande (para testes).
async function publicar(a, { habilitado = true } = {}) {
  if (!a.titulo || !a.slug || !a.corpo_html) throw new Error('Artigo incompleto (título, endereço ou texto).');
  const s = sessao();
  await entrar(s);

  const quando = agoraBahia();
  const fd = new FormData();
  fd.append('image', await capa(a.capa || 'transacao.jpg'), `${a.slug}.jpg`);
  fd.append('image_caption', String(a.legenda || a.titulo).slice(0, 150));
  fd.append('created_by', AUTOR_MARIANA);
  fd.append('category_id', CATEGORIA_BLOG);
  fd.append('title', a.titulo.slice(0, 150));
  fd.append('description', String(a.descricao || '').slice(0, 250));
  fd.append('body', a.corpo_html);
  fd.append('tags', String(a.tags || '').slice(0, 500));
  fd.append('page', a.slug.slice(0, 150));
  fd.append('created_at', quando);
  fd.append('sort_order', '');
  fd.append('status', habilitado ? '1' : '0');
  fd.append('register', 'true');

  const r = await s.pedir(`${SITE}/comande/blog/register/`, { method: 'POST', body: fd, headers: { Referer: `${SITE}/comande/blog/register/` } });
  if (r.status >= 400) throw new Error(`O Comande recusou o cadastro (status ${r.status}).`);
  const destino = r.headers.get('location') || '';
  if (/\/login\/?$/.test(destino)) throw new Error('A sessão do Comande caiu durante o envio.');
  if (r.status === 200) {
    const html = await r.text();
    const msg = (html.match(/alert-danger[^>]*>([\s\S]{0,300}?)<\/div>/i) || [])[1];
    if (msg) throw new Error('Comande: ' + msg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  }

  const [d] = quando.split('T');
  const url = `${SITE}/blogs/blog/${d.replace(/-/g, '/')}/${a.slug}/`;
  if (!habilitado) return url;
  // Confere se o post está no ar
  for (let i = 0; i < 3; i++) {
    const v = await fetch(url, { headers: BASE_HEADERS }).catch(() => null);
    if (v && v.ok && (await v.text()).includes(a.titulo.slice(0, 30))) return url;
    await new Promise(ok => setTimeout(ok, 2000));
  }
  const e = new Error(`O Comande aceitou o envio, mas o post não apareceu em ${url}. Confira a lista de postagens no painel antes de tentar de novo (pode ter sido criado com outro endereço).`);
  e.enviado = true; e.url = url;
  throw e;
}

module.exports = { publicar };
