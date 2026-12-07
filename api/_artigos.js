// api/_artigos.js — Artigos do site: rascunhos diários a partir das notícias, publicação com um clique.
//
// Rotas (todas chamadas de dentro do api/db.js, por causa do limite de funções do Vercel):
//   /api/artigos-pautas   → cron 4h (Bahia): pesquisa notícias e grava 2 pautas (status "pauta")
//   /api/artigos-redigir  → cron 5h (Bahia): redige as pautas pendentes (status "rascunho")
//   /api/artigos          → página artigos.html (sessão): gerar agora, publicar, descartar
//
// Regra de ouro: nada vai ao site sem a Mariana ler e clicar em "Publicar".
// Variáveis: CLAUDE_API_KEY, SUPABASE_SERVICE_KEY, CRON_SECRET, BRIEFING_CHAVE (disparo manual),
//            COMANDE_LOGIN e COMANDE_SENHA (publicação; cadastradas pela própria Mariana no Vercel).

const { validarSessao, cabecalhos } = require('./_sessao.js');
const { chaveValida } = require('./_briefing.js');

const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';
const MODELO = 'claude-opus-5-5';
const SITE = 'https://www.cavalcantepinheiroadv.com.br';

// O servidor do site (HostGator) tem Mod_Security: pedidos sem cabeçalho de navegador levam 406.
const NAVEGADOR = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9'
};

const TEMAS = {
  transacao: 'Transação tributária e PGFN (editais, prazos de adesão, CAPAG, dívida ativa, REGULARIZE, parcelamentos federais, estaduais e municipais)',
  decisoes: 'Decisões do STF, STJ e CARF com efeito prático para empresas (temas repetitivos, repercussão geral, modulação, súmulas)',
  reforma: 'Reforma tributária (IBS, CBS, Imposto Seletivo, transição), Simples Nacional e escolha de regime',
  saude: 'Tributação de clínicas e profissionais de saúde (equiparação hospitalar, sociedade uniprofissional, ISS fixo)'
};

// Capa padrão por tema (imagens em public/capas-blog/). A Mariana pode trocar na página antes de publicar.
const CAPAS = { transacao: 'transacao.jpg', decisoes: 'decisoes.jpg', reforma: 'reforma.jpg', saude: 'saude.jpg', geral: 'decisoes.jpg' };

// Domínios aceitos na pesquisa: fontes oficiais primeiro, imprensa jurídica e econômica para achar a notícia.
const DOMINIOS = [
  'gov.br', 'in.gov.br', 'stf.jus.br', 'stj.jus.br', 'cnj.jus.br', 'trf1.jus.br', 'ba.gov.br',
  'jota.info', 'conjur.com.br', 'migalhas.com.br', 'valor.globo.com', 'contabeis.com.br'
];

// ─── Banco ───────────────────────────────────────────────────────────────────

function sb(caminho, opts = {}) {
  const key = process.env.SUPABASE_SERVICE_KEY;
  return fetch(`${SB_URL}/rest/v1/${caminho}`, {
    ...opts,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opts.headers || {}) }
  }).then(async r => {
    const t = await r.text();
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${t.slice(0, 200)}`);
    return t ? JSON.parse(t) : null;
  });
}

const hojeBahia = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);

// ─── Claude ──────────────────────────────────────────────────────────────────

async function claude({ system, mensagem, ferramentas, effort, maxTokens }) {
  const key = process.env.CLAUDE_API_KEY;
  if (!key) throw new Error('CLAUDE_API_KEY ausente');
  const messages = [{ role: 'user', content: mensagem }];
  const uso = { entrada: 0, saida: 0, buscas: 0, leituras: 0 };
  // pause_turn: a pesquisa no servidor pode pausar; reenviamos a conversa para continuar.
  for (let volta = 0; volta < 4; volta++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json',
        'anthropic-beta': 'server-side-fallback-2026-07-01'
      },
      body: JSON.stringify({
        model: MODELO, max_tokens: maxTokens || 16000, system, messages,
        tools: ferramentas || [],
        output_config: { effort: effort || 'medium' },
        fallbacks: 'default'
      })
    });
    if (!r.ok) throw new Error(`Claude ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const d = await r.json();
    const u = d.usage || {};
    uso.entrada += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    uso.saida += u.output_tokens || 0;
    const st = u.server_tool_use || {};
    uso.buscas += st.web_search_requests || 0;
    uso.leituras += st.web_fetch_requests || 0;
    if (d.stop_reason === 'refusal') throw new Error('O modelo recusou a tarefa.');
    if (d.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: d.content }); continue; }
    const texto = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
    return { texto, uso };
  }
  throw new Error('A pesquisa não terminou em 4 voltas.');
}

// Extrai o JSON da resposta (o modelo devolve o objeto no fim do texto).
function lerJson(texto) {
  const bloco = texto.match(/```json\s*([\s\S]*?)```/);
  const bruto = bloco ? bloco[1] : texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1);
  try { return JSON.parse(bruto); } catch { throw new Error('Resposta sem JSON válido: ' + texto.slice(0, 200)); }
}

// ─── O que já foi publicado ou sugerido (para não repetir) ───────────────────

async function jaTratados() {
  const desde = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
  const [nossos, sitemap] = await Promise.all([
    sb(`artigos_site?data_pauta=gte.${desde}&select=titulo,noticia,status,palavra_chave&order=data_pauta.desc&limit=200`).catch(() => []),
    fetch(`${SITE}/sitemap.xml`, { headers: NAVEGADOR }).then(r => r.ok ? r.text() : '').catch(() => '')
  ]);
  const todas = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]);
  const doBlog = todas.filter(u => u.includes('/blogs/blog/'));
  const servicos = todas.filter(u => u.includes('/atuacao/') || u.includes('/equiparacao-hospitalar/'));
  const sugeridos = (nossos || []).map(a => `${a.titulo || (a.noticia || {}).titulo || ''}${a.palavra_chave ? ` [palavra-chave: ${a.palavra_chave}]` : ''} (${a.status})`).filter(Boolean);
  return { doBlog, servicos, sugeridos };
}

// ─── Etapa 1: pautas ─────────────────────────────────────────────────────────

const SISTEMA_PAUTAS = `Você é a editora de pauta e estrategista de SEO do blog da Cavalcante Pinheiro Advocacia, escritório de Direito Tributário em Salvador/BA que atende empresários (indústria, comércio, serviços, construtoras, clínicas, bares e restaurantes) e está abrindo um setor de transação tributária.

OBJETIVO DO BLOG: ser encontrado no Google e citado pelas buscas com IA (ChatGPT, Gemini, Perplexity, AI Overviews do Google) por empresários com um problema tributário, e ser lido até o fim. Notícia é o gancho; o artigo precisa responder a uma pergunta que as pessoas de fato fazem e continuar útil depois que a notícia esfriar.

Sua tarefa: pesquisar e escolher as pautas do dia, em duas vagas com papéis diferentes.

VAGA "tema" (artigo de tema): sobre um dos 4 temas do escritório, com gancho em fato recente, mas pensado para continuar sendo buscado por meses.
Temas do escritório:
${Object.entries(TEMAS).map(([k, v]) => `- ${k}: ${v}`).join('\n')}
Critérios, nesta ordem:
1. Fato novo dos últimos 7 dias, confirmado em fonte oficial (gov.br, STF, STJ, CARF, Diário Oficial, SEFAZ) ou em veículo jurídico sério que aponte a fonte oficial.
2. Demanda de busca: o assunto gera uma pergunta que o empresário digita no Google ou pergunta a uma IA ("como parcelar dívida com a PGFN", "quem pode aderir à transação tributária", "ISS sai da base do PIS e COFINS", "clínica pode pagar menos imposto"). Use a pesquisa para ver como o assunto é tratado nos resultados e escolha a formulação que as pessoas usam.
3. Efeito prático para empresário: muda quanto paga, um prazo, um direito de pedir de volta, uma chance de negociar dívida.
4. Ligação com um serviço do escritório (há uma página de serviço do site para cada tema).

VAGA "novidade" (notícia quente): a notícia tributária mais relevante para empresas desde o último dia útil (na segunda-feira, desde a sexta; no máximo 4 dias corridos), publicada em uma destas quatro fontes, e só nelas: Valor Econômico (valor.globo.com, seções de Legislação e Tributos), JOTA (jota.info, Tributário), STJ (stj.jus.br, notícias) ou CARF (gov.br/carf). Pode ser julgamento do STJ ou do CARF, decisão do STF noticiada pelo Valor ou pelo JOTA, nova norma da Receita ou da PGFN, mudança na reforma tributária. Não precisa caber nos 4 temas; se couber, informe o tema, se não, use "geral". O que importa é ser quente, ter efeito para empresas e não estar ainda no blog. O endereço da notícia nessa fonte vai em url_imprensa (ou em url, se for STJ ou CARF). Para achar a novidade, abra primeiro com web_fetch as páginas de notícias das quatro fontes (endereços na mensagem) e leia as manchetes com data; depois use web_search para confirmar o fato e achar a fonte oficial. Matéria do Valor ou do JOTA fechada para assinantes vale como origem da pauta se o fato puder ser confirmado em outra fonte aberta (STJ, CARF, gov.br, Diário Oficial ou outro veículo).
Só se não houver nada tributário relevante nessas fontes no período, não invente: devolva só as outras vagas.

As duas vagas devem tratar de assuntos diferentes.

PALAVRA-CHAVE: para cada pauta, defina uma palavra-chave principal de 2 a 5 palavras, do jeito que o empresário escreveria na busca (ex.: "transação tributária PGFN", "exclusão do ISS do PIS e COFINS", "STJ crédito de PIS e COFINS"). Na novidade, use o termo que as pessoas vão buscar nos próximos dias sobre aquele fato. Não repita a palavra-chave principal de um artigo que já existe (lista abaixo). Não invente volume de busca: você não tem esse dado.

Não escolha assunto sem fonte que você tenha efetivamente aberto ou visto na pesquisa. Nunca invente número, data ou decisão.

Responda ao final com um bloco \`\`\`json no formato:
{"pautas":[{"formato":"tema|novidade","tema":"transacao|decisoes|reforma|saude|geral","titulo_noticia":"...","url":"https://... (fonte oficial, se houver)","url_imprensa":"https://... (Valor, JOTA etc.)","data":"AAAA-MM-DD","resumo":"o fato em 2 ou 3 frases, com números e datas","por_que":"por que interessa ao cliente do escritório, em 1 frase","palavra_chave":"...","palavras_secundarias":["3 a 5 variações e termos relacionados"],"pergunta_do_leitor":"a pergunta principal que o artigo responde, como o empresário a faria"}]}`;

// A novidade precisa vir de uma destas fontes (pedido da Mariana em 30/11/2026)
const FONTES_NOVIDADE = /^https?:\/\/([a-z0-9-]+\.)*(valor\.globo\.com|jota\.info|stj\.jus\.br)\/|^https?:\/\/(www\.)?gov\.br\/carf\/|^https?:\/\/carf\.economia\.gov\.br\//i;
const daFonteNovidade = p => [p.url, p.url_imprensa].some(u => FONTES_NOVIDADE.test(u || ''));

async function gerarPautas() {
  const hoje = hojeBahia();
  const existentes = await sb(`artigos_site?data_pauta=eq.${hoje}&status=neq.descartado&select=id,noticia`);
  const jaTem = new Set((existentes || []).map(e => ((e.noticia || {}).formato) || 'tema'));
  const faltam = ['tema', 'novidade'].filter(f => !jaTem.has(f));
  if (!faltam.length) return { ok: true, aviso: 'As pautas de hoje já existem.', criadas: 0 };

  const { doBlog, servicos, sugeridos } = await jaTratados();
  const diaSemana = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][new Date(hoje + 'T12:00:00Z').getUTCDay()];
  const mensagem = `Hoje é ${diaSemana}, ${hoje}. Pesquise e escolha a(s) pauta(s) desta(s) vaga(s): ${faltam.join(' e ')}.
${faltam.includes('novidade') ? `
PÁGINAS DE NOTÍCIAS PARA A NOVIDADE (abra com web_fetch):
https://valor.globo.com/legislacao/
https://www.jota.info/tributos
https://www.stj.jus.br/sites/portalp/Paginas/Comunicacao/Ultimas-noticias.aspx
https://www.gov.br/carf/pt-br/assuntos/noticias
` : ''}

PÁGINAS DE SERVIÇO DO SITE:
${servicos.join('\n')}

JÁ NO BLOG (endereços):
${doBlog.join('\n') || '(não foi possível ler o sitemap)'}

JÁ SUGERIDOS NOS ÚLTIMOS 180 DIAS:
${sugeridos.join('\n') || '(nenhum)'}`;

  const { texto, uso } = await claude({
    system: SISTEMA_PAUTAS, mensagem, effort: 'medium', maxTokens: 12000,
    ferramentas: [
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 8, max_content_tokens: 25000 },
      { type: 'web_search_20260209', name: 'web_search', max_uses: 12, user_location: { type: 'approximate', country: 'BR', region: 'Bahia', city: 'Salvador', timezone: 'America/Bahia' } }
    ]
  });
  const descartes = [];
  const pautas = [];
  const resposta = lerJson(texto);
  for (const p of resposta.pautas || []) {
    const f = p.formato === 'novidade' ? 'novidade' : 'tema';
    if (!faltam.includes(f) || pautas.some(x => x.formato === f) || !p.titulo_noticia) { descartes.push(`${f} fora das vagas pedidas: ${p.titulo_noticia || '?'}`); continue; }
    if (f === 'tema' && !TEMAS[p.tema]) { descartes.push('tema sem um dos 4 temas'); continue; }
    if (f === 'novidade' && !daFonteNovidade(p)) { descartes.push(`novidade fora das fontes (${p.url_imprensa || p.url || 'sem link'})`); continue; }
    pautas.push({ ...p, formato: f });
  }
  if (!pautas.length) throw new Error('Nenhuma pauta válida. ' + (descartes.join('; ') || 'O modelo não devolveu pauta. Final da resposta: ' + texto.replace(/```json[\s\S]*$/, '').slice(-400)));
  const linhas = pautas.map(p => {
    const tema = TEMAS[p.tema] ? p.tema : 'geral';
    return {
      data_pauta: hoje, status: 'pauta', tema, capa: CAPAS[tema] || CAPAS.decisoes,
      palavra_chave: p.palavra_chave || null,
      noticia: { formato: p.formato, titulo: p.titulo_noticia, url: p.url || null, url_imprensa: p.url_imprensa || null, data: p.data || null, resumo: p.resumo, por_que: p.por_que, pergunta: p.pergunta_do_leitor || null, secundarias: p.palavras_secundarias || [] },
      uso: { pautas: uso }
    };
  });
  await sb('artigos_site', { method: 'POST', body: JSON.stringify(linhas) });
  return { ok: true, criadas: linhas.length, pautas: linhas.map(l => `[${l.noticia.formato}] ${l.noticia.titulo}`), descartes };
}

// ─── Etapa 2: redação ────────────────────────────────────────────────────────

const SISTEMA_REDACAO = `Você escreve artigos para o blog da Cavalcante Pinheiro Advocacia (Direito Tributário, Salvador/BA), assinados por Mariana Pinheiro, advogada tributarista (OAB/BA 49.675) e fundadora do escritório. O leitor é o empresário, não o advogado: linguagem clara, técnica correta, sem juridiquês.

O artigo tem dois objetivos: ficar entre os primeiros resultados do Google para a palavra-chave da pauta e ser citado pelas buscas com IA (ChatGPT, Gemini, Perplexity, AI Overviews); e ser lido até o fim por quem chegou pela busca.

ANTES DE ESCREVER: abra a fonte oficial e a notícia indicadas (ferramenta web_fetch) e confira cada fato. Se precisar, faça buscas curtas para confirmar número de lei, tema, data ou prazo. Escreva só o que você confirmou. Se algo não pôde ser confirmado, não afirme: coloque em pontos_conferir.

SEO (Google)
- Título com até 60 caracteres, com a palavra-chave principal de preferência no começo, e o efeito prático ou o ano quando fizer sentido ("Transação tributária PGFN: novo edital vai até 30 de janeiro"). O site acrescenta o nome do escritório depois do título, então não repita o nome do escritório no título.
- Endereço (slug): a palavra-chave principal, curta, sem acento, sem palavras vazias.
- Descrição (vira a descrição no Google): 140 a 160 caracteres, com a palavra-chave e o motivo para clicar (o que a pessoa vai descobrir). Sem nome do escritório.
- Palavra-chave principal no primeiro parágrafo (nas primeiras 100 palavras), em pelo menos um subtítulo e mais 2 a 5 vezes ao longo do texto, sempre de forma natural. Use as palavras secundárias e sinônimos que o empresário usaria. Nunca repita de forma forçada.
- 900 a 1.300 palavras. Profundidade vence tamanho: cada seção responde uma dúvida real.
- Links internos (obrigatório): um link para a página de serviço do site mais ligada ao tema, com texto âncora descritivo que contenha a palavra-chave ou variação (nunca "clique aqui"); e um link para um artigo do blog relacionado, se houver relação real.
- Mencione uma vez, com naturalidade, que o escritório fica em Salvador, Bahia (no parágrafo final), para a busca local.

BUSCAS COM IA (ser citado como fonte)
- Primeiro parágrafo: responda a pergunta do leitor de forma direta e completa em 2 ou 3 frases (o que mudou, para quem, desde quando). As IAs citam o trecho que responde sozinho.
- Subtítulos <h3> escritos como as perguntas que as pessoas fazem ("Quem pode aderir à transação?", "Até quando vai o prazo?"), cada um seguido de uma resposta direta na primeira frase e depois o detalhe.
- Dados verificáveis com a fonte no próprio texto: número da lei, portaria, edital ou tema, órgão, data, percentual, valor. Escreva datas completas (30 de janeiro de 2027).
- Quando houver um conceito técnico, defina em uma frase ("Transação tributária é o acordo com a PGFN para quitar dívida inscrita com desconto e prazo").
- Ao final, antes das fontes, a seção <h3>Perguntas frequentes</h3> com 3 a 4 perguntas reais (cada uma em <p><strong>Pergunta?</strong></p> seguida de <p>resposta direta de 2 ou 3 frases</p>).

LEITURA (para a pessoa ler até o fim)
- A primeira frase entrega a resposta. Nada de introdução genérica.
- Parágrafos de no máximo 4 linhas. Alterne frases curtas e longas.
- Um exemplo numérico simples sempre que houver valor, percentual ou prazo ("uma empresa com R$ 500 mil inscritos...").
- Uma seção "O que verificar na sua empresa" com passos concretos (lista curta quando a enumeração for a informação).
- Último parágrafo informativo e sóbrio: o escritório, em Salvador, acompanha o tema; dúvidas podem ser enviadas pela página de contato do site. Nada além disso.
- Depois, um parágrafo "Fontes:" com links para as fontes oficiais consultadas.

FORMATO (vem na pauta)
- "tema": siga tudo acima (900 a 1.300 palavras), com a notícia como gancho e o foco no que continua útil depois.
- "novidade": notícia quente, para sair no mesmo dia. 600 a 900 palavras. O título diz o fato e o efeito ("STJ decide que..." / "CARF libera..." / "Receita muda..."), com a palavra-chave. Primeiro parágrafo: o que foi decidido ou publicado, por quem, quando e para quem vale. Depois: o que muda para as empresas (com exemplo numérico se houver valor), o que ainda está em aberto (acórdão não publicado, recurso, modulação, regulamentação) e o que a empresa deve fazer agora. FAQ com 2 ou 3 perguntas. Cite e linke a fonte da notícia (Valor Econômico, JOTA, STJ ou CARF) e, se existir, a fonte oficial (acórdão, norma). Se a matéria do Valor ou do JOTA estiver fechada para assinantes, use só o que for verificável em outra fonte aberta e diga em pontos_conferir o que veio só da matéria. Nunca reproduza trechos dessas matérias.

HTML do corpo: só <p style="text-align: justify;">, <h3>, <ul><li>, <strong> (no máximo um por seção, e nas perguntas do FAQ), <a href="...">. Links externos com target="_blank" rel="noopener"; links do próprio site sem target. Sem <h1>, sem <h2>, sem estilos além do justify, sem imagens.

PROVIMENTO 205/2021 DA OAB (obrigatório)
- Caráter informativo. Nada de captação: sem "contrate", "fale conosco agora", "garantimos", "resultado garantido", "sem risco", "o melhor", "líder", "especialistas número 1".
- Sem promessa de resultado, sem percentuais de êxito, sem preço ou honorário, sem comparação com outros escritórios, sem citar clientes ou casos do escritório.
- Sem sensacionalismo nem alarme ("corra", "última chance", "pode perder tudo").

ESCRITA HUMANA (o texto não pode parecer IA)
- Nunca use travessão. Use vírgula, ponto ou parênteses.
- Proibido: "vale ressaltar", "é importante destacar", "nesse sentido", "no cenário atual", "em suma", "diante desse cenário", "crucial", "fundamental", "robusto", "abrangente", "jornada", "panorama", "cenário" (como enfeite), "potencializar", "alavancar", "impulsionar", "navegar", "não apenas... mas também", "não se trata de X, mas de Y".
- Nada de trios de adjetivos, frases de efeito, atribuição vaga ("especialistas apontam"). Cite quem decidiu ou publicou. As perguntas permitidas são as dos subtítulos e do FAQ.
- Cada parágrafo tem um dado concreto (número, data, norma, órgão, tributo).
- Não copie trechos da notícia: escreva com suas palavras. Citação literal só de norma ou decisão, curta e entre aspas.

Responda ao final com um bloco \`\`\`json:
{"titulo":"...","slug":"...","descricao":"...","palavra_chave":"a principal, como foi usada","legenda_capa":"frase descritiva da imagem com a palavra-chave, até 120 caracteres","tags":"4 a 6 tags separadas por vírgula","corpo_html":"...","fontes":[{"titulo":"...","url":"https://..."}],"pontos_conferir":["cada número, data, prazo ou interpretação que a Mariana deve conferir na fonte antes de publicar, e qualquer ponto que você não conseguiu confirmar"]}`;

// Conferência mecânica: o que a regra do escritório e o Provimento 205 não admitem.
const PROIBIDOS = [
  ['—', 'travessão'], ['vale ressaltar', 'expressão de IA'], ['é importante destacar', 'expressão de IA'],
  ['nesse sentido', 'expressão de IA'], ['no cenário atual', 'expressão de IA'], ['em suma', 'expressão de IA'],
  ['diante desse cenário', 'expressão de IA'], ['crucial', 'palavra de IA'], ['fundamental', 'palavra de IA'],
  ['robust', 'palavra de IA'], ['jornada', 'palavra de IA'], ['potencializ', 'palavra de IA'], ['alavanc', 'palavra de IA'],
  ['garant', 'possível promessa (Provimento 205)'], ['contrate', 'captação (Provimento 205)'], ['sem risco', 'promessa (Provimento 205)'],
  ['o melhor', 'comparação (Provimento 205)'], ['líder', 'comparação (Provimento 205)'], ['última chance', 'alarme (Provimento 205)'],
  ['corra', 'alarme (Provimento 205)'], ['honorári', 'preço (Provimento 205)']
];
function conferir(art) {
  const texto = `${art.titulo} ${art.descricao} ${art.corpo_html}`.toLowerCase();
  const achados = PROIBIDOS.filter(([p]) => texto.includes(p)).map(([p, m]) => `Revisar "${p}" no texto: ${m}.`);
  if ((art.descricao || '').length > 250) achados.push(`Descrição com ${art.descricao.length} caracteres (o Comande aceita 250).`);
  if (!(art.fontes || []).length) achados.push('Artigo sem fonte listada.');
  return achados;
}

// Só marcações de texto passam para o banco e para o site (o texto nasce de páginas da internet).
function limparHtml(html) {
  let s = String(html || '').replace(/<(script|style|iframe|object|embed|form|svg|math)[\s\S]*?<\/\1>/gi, '');
  return s.replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (tag, nome, attrs) => {
    nome = nome.toLowerCase();
    const fecha = tag.startsWith('</');
    if (!['p', 'h3', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'br'].includes(nome)) return '';
    if (fecha) return `</${nome}>`;
    if (nome === 'p') return /text-align:\s*justify/i.test(attrs) ? '<p style="text-align: justify;">' : '<p>';
    if (nome === 'a') {
      const href = (attrs.match(/href\s*=\s*"(https?:\/\/[^"]+)"/i) || [])[1];
      if (!href) return '<a>';
      const interno = href.startsWith(SITE);
      return `<a href="${href.replace(/"/g, '&quot;')}"${interno ? '' : ' target="_blank" rel="noopener"'}>`;
    }
    return `<${nome}>`;
  });
}

const limparSlug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 10).join('-');

const SeoArtigo = require('../public/seo-artigo.js');

async function redigirUma(pauta, doBlog, servicos) {
  const n = pauta.noticia || {};
  const mensagem = `PAUTA (formato: ${n.formato || 'tema'}; assunto: ${TEMAS[pauta.tema] || 'novidade tributária geral'}):
Notícia: ${n.titulo}
Data: ${n.data || 'não informada'}
Resumo da pauta: ${n.resumo}
Por que interessa: ${n.por_que}
Pergunta do leitor: ${n.pergunta || 'defina a partir da notícia'}
Palavra-chave principal: ${pauta.palavra_chave || 'defina a partir da notícia'}
Palavras secundárias: ${(n.secundarias || []).join(', ') || 'defina'}
Fonte oficial: ${n.url || 'não indicada (procure)'}
Imprensa: ${n.url_imprensa || 'não indicada'}

PÁGINAS DE SERVIÇO DO SITE (link interno obrigatório para a mais ligada ao tema):
${servicos.join('\n')}

POSTS JÁ NO BLOG (link interno para um relacionado, só se tiver relação real):
${doBlog.join('\n')}`;
  const { texto, uso } = await claude({
    system: SISTEMA_REDACAO, mensagem, effort: 'medium', maxTokens: 20000,
    ferramentas: [
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 4, max_content_tokens: 30000 },
      { type: 'web_search_20260209', name: 'web_search', max_uses: 3, allowed_domains: DOMINIOS }
    ]
  });
  const a = lerJson(texto);
  a.slug = limparSlug(a.slug || a.palavra_chave || a.titulo);
  a.descricao = String(a.descricao || '').slice(0, 250);
  a.corpo_html = limparHtml(a.corpo_html);
  a.palavra_chave = a.palavra_chave || pauta.palavra_chave || '';
  a.formato = n.formato || 'tema';
  const seo = SeoArtigo.avaliar(a);
  const pontos = [...(a.pontos_conferir || []), ...conferir(a)];
  await sb(`artigos_site?id=eq.${pauta.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      status: 'rascunho', titulo: a.titulo, slug: a.slug, descricao: a.descricao, tags: a.tags,
      palavra_chave: a.palavra_chave, legenda: String(a.legenda_capa || a.titulo).slice(0, 150),
      corpo_html: a.corpo_html, fontes: a.fontes || [], pontos_conferir: pontos, seo, erro: null,
      uso: { ...(pauta.uso || {}), redacao: uso }, atualizado_em: new Date().toISOString()
    })
  });
  return a.titulo;
}

async function redigirPendentes() {
  const pendentes = await sb(`artigos_site?status=in.(pauta,erro_redacao)&data_pauta=gte.${hojeBahia()}&order=criado_em.asc&limit=2`);
  if (!(pendentes || []).length) return { ok: true, redigidos: 0 };
  const { doBlog, servicos } = await jaTratados();
  const res = await Promise.allSettled(pendentes.map(p => redigirUma(p, doBlog, servicos)));
  await Promise.all(res.map((r, i) => r.status === 'rejected'
    ? sb(`artigos_site?id=eq.${pendentes[i].id}`, { method: 'PATCH', body: JSON.stringify({ status: 'erro_redacao', erro: String(r.reason && r.reason.message || r.reason).slice(0, 500) }) }).catch(() => {})
    : null));
  return { ok: true, redigidos: res.filter(r => r.status === 'fulfilled').length, erros: res.filter(r => r.status === 'rejected').map(r => r.reason.message) };
}

// ─── Rota ────────────────────────────────────────────────────────────────────

module.exports = async (req, res) => {
  const rota = req.query.rota;
  res.setHeader('Cache-Control', 'no-store');

  // Disparos do cron (ou manual com a chave do briefing)
  // Fila de publicação lida pelo Mac (chave do briefing): GET lista, POST devolve o resultado de um artigo.
  if (rota === 'artigos-fila') {
    if (!chaveValida(req.query.chave || req.headers['x-briefing-chave'], process.env.BRIEFING_CHAVE)) return res.status(401).json({ erro: 'Chave inválida.' });
    try {
      if (req.method === 'GET') {
        // Itens presos em "publicando" há mais de 15 min (Mac desligou no meio) voltam para a fila
        const limite = new Date(Date.now() - 15 * 60e3).toISOString();
        await sb(`artigos_site?status=eq.publicando&atualizado_em=lt.${limite}`, { method: 'PATCH', body: JSON.stringify({ status: 'na_fila' }) }).catch(() => {});
        const fila = await sb('artigos_site?status=eq.na_fila&select=*&order=atualizado_em.asc&limit=5');
        return res.status(200).json({ fila });
      }
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (!b.id) return res.status(400).json({ erro: 'id obrigatório' });
      const agora = new Date().toISOString();
      const campos = b.acao === 'pegar' ? { status: 'publicando', atualizado_em: agora }
        : b.ok ? { status: 'publicado', url_publicada: b.url, publicado_em: agora, erro: null, atualizado_em: agora }
        : { status: b.enviado ? 'conferir_painel' : 'erro', url_publicada: b.url || null, erro: String(b.erro || 'erro').slice(0, 500), atualizado_em: agora };
      const filtro = b.acao === 'pegar' ? '&status=eq.na_fila' : '&status=eq.publicando';
      const r = await sb(`artigos_site?id=eq.${encodeURIComponent(b.id)}${filtro}`, { method: 'PATCH', body: JSON.stringify(campos) });
      return res.status(200).json({ ok: (r || []).length === 1 });
    } catch (e) { return res.status(500).json({ erro: e.message }); }
  }

  // Teste do robô: grava no Comande um post DESABILITADO (não aparece no site). Só com a chave manual.
  if (rota === 'artigos-teste-comande') {
    if (!chaveValida(req.query.chave || req.headers['x-briefing-chave'], process.env.BRIEFING_CHAVE)) return res.status(401).json({ erro: 'Chave inválida.' });
    try {
      const url = await require('./_comande.js').publicar({
        titulo: 'TESTE ROBÔ (não publicar)', slug: 'teste-robo-sistemacp', descricao: 'Teste da publicação automática. Pode apagar.',
        tags: 'teste', corpo_html: '<p>Teste da publicação automática pelo sistema CP. Pode apagar.</p>', capa: 'transacao.jpg', legenda: 'Teste'
      }, { habilitado: false });
      return res.status(200).json({ ok: true, url, aviso: 'Post gravado DESABILITADO no Comande.' });
    } catch (e) { return res.status(500).json({ erro: e.message }); }
  }

  if (rota === 'artigos-pautas' || rota === 'artigos-redigir') {
    const cron = process.env.CRON_SECRET && req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
    const manual = chaveValida(req.query.chave || req.headers['x-briefing-chave'], process.env.BRIEFING_CHAVE);
    if (!cron && !manual) return res.status(401).json({ erro: 'Chave inválida.' });
    try {
      return res.status(200).json(rota === 'artigos-pautas' ? await gerarPautas() : await redigirPendentes());
    } catch (e) {
      return res.status(500).json({ erro: e.message });
    }
  }

  // Página artigos.html (sessão do sistema)
  cabecalhos(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  const usuario = await validarSessao(req);
  if (!usuario) return res.status(401).json({ erro: 'Sessão expirada. Entre de novo no sistema.' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

  try {
    if (body.action === 'gerar_pautas') return res.status(200).json(await gerarPautas());
    if (body.action === 'redigir') return res.status(200).json(await redigirPendentes());

    if (body.action === 'descartar') {
      await sb(`artigos_site?id=eq.${encodeURIComponent(body.id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'descartado', atualizado_em: new Date().toISOString() }) });
      return res.status(200).json({ ok: true });
    }

    if (body.action === 'salvar') {
      const campos = {};
      ['titulo', 'descricao', 'tags', 'capa', 'palavra_chave', 'legenda'].forEach(k => { if (typeof body[k] === 'string') campos[k] = body[k].trim(); });
      if (typeof body.corpo_html === 'string') campos.corpo_html = limparHtml(body.corpo_html);
      if (campos.capa && !Object.values(CAPAS).includes(campos.capa)) delete campos.capa;
      if (typeof body.slug === 'string') campos.slug = limparSlug(body.slug);
      if (campos.descricao) campos.descricao = campos.descricao.slice(0, 250);
      campos.atualizado_em = new Date().toISOString();
      const [a] = await sb(`artigos_site?id=eq.${encodeURIComponent(body.id)}`, { method: 'PATCH', body: JSON.stringify(campos) });
      return res.status(200).json({ ok: true, artigo: a });
    }

    if (body.action === 'publicar') {
      if (!usuario.is_admin) return res.status(403).json({ erro: 'Só a Mariana publica no site.' });
      const [a] = await sb(`artigos_site?id=eq.${encodeURIComponent(body.id)}&select=*`);
      if (!a) return res.status(404).json({ erro: 'Artigo não encontrado.' });
      if (a.status === 'publicado') return res.status(200).json({ ok: true, url: a.url_publicada, aviso: 'Já estava publicado.' });
      if (a.status !== 'rascunho' && a.status !== 'erro') return res.status(409).json({ erro: `Artigo em "${a.status}" não pode ser publicado.` });
      // Enquanto o Cloudflare do site barrar a Vercel, quem publica é o Mac da Mariana (scripts/publicar-fila-mac.js).
      // Quando liberar, cadastrar PUBLICAR_DIRETO=1 no Vercel e o robô volta a publicar daqui.
      if (process.env.PUBLICAR_DIRETO !== '1') {
        await sb(`artigos_site?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'na_fila', publicado_por: usuario.nome, erro: null, atualizado_em: new Date().toISOString() }) });
        return res.status(200).json({ ok: true, fila: true });
      }
      await sb(`artigos_site?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'publicando' }) });
      try {
        const url = await require('./_comande.js').publicar(a);
        await sb(`artigos_site?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'publicado', url_publicada: url, publicado_em: new Date().toISOString(), publicado_por: usuario.nome, erro: null }) });
        return res.status(200).json({ ok: true, url });
      } catch (e) {
        // Se o Comande já aceitou o envio, não deixa reenviar (evita post duplicado)
        await sb(`artigos_site?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ status: e.enviado ? 'conferir_painel' : 'erro', url_publicada: e.url || null, erro: e.message.slice(0, 500) }) });
        return res.status(502).json({ erro: e.message });
      }
    }

    return res.status(400).json({ erro: 'Ação desconhecida.' });
  } catch (e) {
    return res.status(500).json({ erro: e.message });
  }
};

module.exports.limparHtml = limparHtml;
module.exports.NAVEGADOR = NAVEGADOR;
module.exports.SITE = SITE;
