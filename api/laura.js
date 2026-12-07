// Agente Laura — especialista em Transação Tributária
// Recebe: { mensagem, historico, caso }
// Retorna: { resposta }

module.exports = async (req, res) => {
  const { validarSessao, cabecalhos } = require('./_sessao.js');
  cabecalhos(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!(await validarSessao(req))) return res.status(401).json({ erro: 'Sessão inválida. Entre de novo no sistema.' });
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const { mensagem, historico = [], caso = {}, contexto } = body;
  if (!mensagem) return res.status(400).json({ erro: 'mensagem é obrigatória' });

  const CHAVE = process.env.CLAUDE_API_KEY;
  if (!CHAVE) return res.status(500).json({ erro: 'CLAUDE_API_KEY não configurada' });

  const brl = v => v != null ? new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' }).format(v) : 'não informado';

  // Identidade, princípios e dados do escritório: fonte única compartilhada com a skill
  // (gerada por ~/CP-Ferramentas/central-cp/sincronizar.py a partir de central-cp/personas/laura.md).
  const PERSONA = require('./_personas.js').laura;
  const systemPrompt = `${PERSONA}

${caso.cliente_nome ? `CASO ATUAL:
Cliente: ${caso.cliente_nome}${caso.cliente_cnpj ? ` (CNPJ: ${caso.cliente_cnpj})` : ''}
Órgão: ${caso.orgao || 'não informado'}
Dívida total: ${brl(caso.valor_divida)}
Modalidade: ${caso.modalidade || 'não definida'}
Tese jurídica: ${caso.tese || 'não informada'}
Etapa atual: ${caso.etapa || 'diagnóstico'}
Condição suspensiva: ${caso.condicao_suspensiva ? 'Ativa — ' + (caso.descricao_condicao || 'sem descrição') : 'Não'}
Honorários previstos: ${brl(caso.honorarios_previstos)} | Êxito: ${caso.honorarios_exito_percentual ? caso.honorarios_exito_percentual + '%' : 'não definido'}
${caso.observacoes ? 'Observações: ' + caso.observacoes : ''}` : 'Nenhum caso selecionado. Responda perguntas gerais sobre transação tributária.'}${contexto ? '\n\nDADOS DO LEAD (atendimento comercial):\n' + String(contexto).slice(0, 4000) : ''}

FORMATO: respostas em markdown quando útil (negrito, listas).`;

  const mensagens = [
    ...historico.slice(-10),
    { role: 'user', content: mensagem }
  ];

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': CHAVE,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'claude-opus-4-5',
        max_tokens: 1500,
        system: systemPrompt,
        messages: mensagens
      })
    });
    if (!r.ok) {
      const err = await r.text();
      return res.status(500).json({ erro: 'Erro na API Claude: ' + err });
    }
    const data = await r.json();
    const resposta = data.content?.[0]?.text || '';
    return res.status(200).json({ resposta });
  } catch (e) {
    return res.status(500).json({ erro: e.message });
  }
};
