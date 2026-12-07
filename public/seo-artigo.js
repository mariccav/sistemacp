// seo-artigo.js — Régua de SEO e leitura dos artigos do blog.
// Usada no servidor (api/_artigos.js, nota gravada com o rascunho) e na página artigos.html (nota ao vivo).
// Não bloqueia a publicação: mostra o que falta para o artigo ter boa chance no Google.
(function (raiz) {
  const SITE = 'https://www.cavalcantepinheiroadv.com.br';

  const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const textoDe = html => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  // A palavra-chave "conta" quando todas as palavras relevantes dela aparecem juntas na ordem, com até 2 palavras no meio.
  const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'as', 'os', 'em', 'no', 'na', 'para', 'com', 'por']);
  function regraDa(kw) {
    const ps = semAcento(kw).split(/[^a-z0-9]+/).filter(p => p && !VAZIAS.has(p));
    if (!ps.length) return null;
    return new RegExp(ps.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(?:\\W+\\w+){0,2}?\\W+'), 'g');
  }
  const tem = (txt, re) => !!re && new RegExp(re.source).test(semAcento(txt));
  const conta = (txt, re) => re ? (semAcento(txt).match(re) || []).length : 0;

  function avaliar(a) {
    const kw = (a.palavra_chave || '').trim();
    const re = regraDa(kw);
    const html = a.corpo_html || '';
    const corpo = textoDe(html);
    const palavras = corpo ? corpo.split(' ').length : 0;
    const primeiro = textoDe((html.match(/<p[^>]*>[\s\S]*?<\/p>/i) || [''])[0]);
    const h3s = (html.match(/<h3[^>]*>[\s\S]*?<\/h3>/gi) || []).map(textoDe);
    const links = [...html.matchAll(/href="([^"]+)"/gi)].map(m => m[1]);
    const servico = links.some(l => l.startsWith(SITE) && !l.includes('/blogs/'));
    const outroPost = links.some(l => l.startsWith(SITE + '/blogs/blog/'));
    const faq = h3s.some(h => /perguntas frequentes|duvidas frequentes/.test(semAcento(h))) || h3s.filter(h => h.endsWith('?')).length >= 3;
    const tit = a.titulo || '', desc = a.descricao || '';
    const vezes = conta(corpo, re);
    const salvador = /salvador|bahia/.test(semAcento(corpo));

    const itens = [
      { ok: !!kw, txt: kw ? `Palavra-chave definida: "${kw}"` : 'Defina a palavra-chave principal' },
      { ok: tem(tit, re), txt: 'Palavra-chave no título' },
      { ok: tit.length >= 30 && tit.length <= 60, txt: `Título com ${tit.length} caracteres (o Google mostra até uns 60)` },
      { ok: tem((a.slug || '').replace(/-/g, ' '), re), txt: 'Palavra-chave no endereço' },
      { ok: tem(desc, re), txt: 'Palavra-chave na descrição' },
      { ok: desc.length >= 120 && desc.length <= 160, txt: `Descrição com ${desc.length} caracteres (ideal 120 a 160)` },
      { ok: tem(primeiro, re), txt: 'Palavra-chave no primeiro parágrafo' },
      { ok: h3s.some(h => tem(h, re)), txt: 'Palavra-chave em pelo menos um subtítulo' },
      { ok: vezes >= 3 && vezes <= Math.max(8, Math.round(palavras / 120)), txt: `Palavra-chave aparece ${vezes} vez(es) no texto (natural: 3 a 8)` },
      a.formato === 'novidade'
        ? { ok: palavras >= 600, txt: `${palavras} palavras (notícia quente: 600 ou mais)` }
        : { ok: palavras >= 900, txt: `${palavras} palavras (para ranquear, 900 ou mais)` },
      { ok: servico, txt: 'Link para a página de serviço do site' },
      { ok: outroPost, txt: 'Link para outro artigo do blog' },
      { ok: faq, txt: 'Seção de perguntas frequentes' },
      { ok: salvador, txt: 'Menção a Salvador ou Bahia (busca local)' }
    ];
    const nota = Math.round(100 * itens.filter(i => i.ok).length / itens.length);
    return { nota, itens, palavras, leitura_min: Math.max(1, Math.round(palavras / 200)) };
  }

  const api = { avaliar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.SeoArtigo = api;
})(typeof window !== 'undefined' ? window : globalThis);
