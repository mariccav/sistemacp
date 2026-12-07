// Chamada única à API do Claude, usada por todos os agentes do sistema.
// Centraliza o nome dos modelos: quando a Anthropic aposentar um modelo, basta
// trocar aqui (o claude-sonnet-4-5 foi aposentado em 30/11/2026 e derrubou o
// Agente IA do financeiro e a Helena; o claude-opus-4-5 se aposenta em 22/01/2027).
// O prefixo "_" faz o Vercel não contar este arquivo como função.

const MODELOS = {
  sonnet: 'claude-sonnet-5-5', // agentes do dia a dia (financeiro, Helena, Cecília, briefing)
  opus: 'claude-opus-5-5'      // agentes que redigem peças e propostas (Natália, Laura, marketing)
};

// Faz a chamada e devolve a resposta completa da API.
// Se o modelo recusar por filtro de segurança, a própria API tenta outro modelo (fallbacks).
async function chamarClaude({ modelo = 'sonnet', system, messages, tools, max_tokens = 8000, effort }) {
  const key = process.env.CLAUDE_API_KEY;
  if (!key) throw new Error('CLAUDE_API_KEY não configurada');
  const corpo = { model: MODELOS[modelo] || modelo, max_tokens, system, messages, fallbacks: 'default' };
  if (tools && tools.length) corpo.tools = tools;
  if (effort) corpo.output_config = { effort };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    body: JSON.stringify(corpo)
  });
  if (!r.ok) throw new Error(`Claude ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const d = await r.json();
  if (d.stop_reason === 'refusal') throw new Error('O modelo recusou o pedido. Reformule e tente de novo.');
  return d;
}

// Junta só os blocos de texto da resposta. Os modelos atuais podem começar a
// resposta com um bloco de raciocínio (vazio), então não dá para ler content[0].
function textoDe(d) {
  return ((d && d.content) || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
}

// Pede uma resposta estruturada por ferramenta. Os modelos atuais não aceitam
// "obrigar" o uso da ferramenta (tool_choice), então a instrução vai no pedido
// e a resposta é conferida.
async function chamarComFerramenta({ modelo = 'sonnet', system, messages, tool, max_tokens = 8000, effort }) {
  const msgs = messages.slice();
  const ultima = msgs[msgs.length - 1];
  const aviso = `\n\nResponda chamando a ferramenta ${tool.name}, com todos os campos obrigatórios preenchidos. Não escreva nada fora da ferramenta.`;
  msgs[msgs.length - 1] = typeof ultima.content === 'string'
    ? { ...ultima, content: ultima.content + aviso }
    : { ...ultima, content: [...ultima.content, { type: 'text', text: aviso }] };
  const d = await chamarClaude({ modelo, system, messages: msgs, tools: [tool], max_tokens, effort });
  const uso = (d.content || []).find(c => c.type === 'tool_use' && c.name === tool.name);
  if (!uso) throw new Error('O modelo não devolveu a resposta no formato esperado. Tente de novo.');
  return uso.input;
}

module.exports = { MODELOS, chamarClaude, textoDe, chamarComFerramenta };
