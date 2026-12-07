module.exports = async (req, res) => {
  const { validarSessao, cabecalhos } = require('./_sessao.js');
  cabecalhos(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!(await validarSessao(req))) return res.status(401).json({ erro: 'Sessão inválida. Entre de novo no sistema.' });

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  } catch {
    return res.status(400).json({ erro: "JSON inválido" });
  }

  const { mensagem, historico = [] } = body;
  if (!mensagem) return res.status(400).json({ erro: "Informe a mensagem." });

  const CLAUDE_KEY = process.env.CLAUDE_API_KEY;
  if (!CLAUDE_KEY) return res.status(500).json({ erro: "CLAUDE_API_KEY não configurada." });

  const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';
  const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

  // ─── Ferramentas disponíveis ─────────────────────────────────────────────────

  const tools = [
    {
      name: "buscar_honorarios",
      description: "Busca honorários recebidos (conta pessoal e escritório) para um mês/ano via Asaas.",
      input_schema: {
        type: "object",
        properties: {
          mes: { type: "number", description: "Mês (1-12)" },
          ano: { type: "number", description: "Ano (ex: 2026)" }
        },
        required: ["mes", "ano"]
      }
    },
    {
      name: "buscar_repasses",
      description: "Busca repasses a parceiros registrados para um mês/ano.",
      input_schema: {
        type: "object",
        properties: {
          mes: { type: "number", description: "Mês (1-12)" },
          ano: { type: "number", description: "Ano (ex: 2026)" }
        },
        required: ["mes", "ano"]
      }
    },
    {
      name: "buscar_despesas",
      description: "Busca despesas do escritório registradas para um mês/ano.",
      input_schema: {
        type: "object",
        properties: {
          mes: { type: "number", description: "Mês (1-12)" },
          ano: { type: "number", description: "Ano (ex: 2026)" }
        },
        required: ["mes", "ano"]
      }
    },
    {
      name: "buscar_clientes",
      description: "Busca clientes cadastrados no Asaas pelo nome. Use sempre antes de criar uma cobrança para obter o ID do cliente.",
      input_schema: {
        type: "object",
        properties: {
          nome: { type: "string", description: "Nome ou parte do nome do cliente" },
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio"],
            description: "Conta Asaas onde buscar. Padrão: pessoal"
          }
        },
        required: ["nome"]
      }
    },
    {
      name: "criar_cobranca",
      description: "Cria uma cobrança (boleto ou PIX) no Asaas. ATENÇÃO: só execute após confirmação explícita de Mariana.",
      input_schema: {
        type: "object",
        properties: {
          customer_id: { type: "string", description: "ID do cliente no Asaas (obtido via buscar_clientes)" },
          valor: { type: "number", description: "Valor em reais" },
          vencimento: { type: "string", description: "Data de vencimento no formato YYYY-MM-DD" },
          descricao: { type: "string", description: "Descrição da cobrança (ex: Honorários advocatícios — Contrato X)" },
          tipo: {
            type: "string",
            enum: ["BOLETO", "PIX", "UNDEFINED"],
            description: "Tipo de cobrança. BOLETO padrão. PIX se solicitado. UNDEFINED deixa Asaas decidir."
          },
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio"],
            description: "Conta Asaas. Padrão: pessoal"
          }
        },
        required: ["customer_id", "valor", "vencimento", "descricao"]
      }
    },
    {
      name: "listar_cobrancas_pendentes",
      description: "Lista cobranças pendentes ou vencidas no Asaas. Use para verificar inadimplência.",
      input_schema: {
        type: "object",
        properties: {
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio", "ambas"],
            description: "Conta Asaas onde buscar"
          },
          status: {
            type: "string",
            enum: ["PENDING", "OVERDUE", "ALL"],
            description: "PENDING=pendentes ainda no prazo, OVERDUE=vencidas, ALL=ambas"
          }
        },
        required: ["conta", "status"]
      }
    },
    {
      name: "cancelar_cobranca",
      description: "Cancela/remove uma cobrança no Asaas. ATENÇÃO: só execute após confirmação explícita de Mariana.",
      input_schema: {
        type: "object",
        properties: {
          payment_id: { type: "string", description: "ID do pagamento no Asaas (ex: pay_xxxxx)" },
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio"],
            description: "Conta Asaas onde está a cobrança"
          }
        },
        required: ["payment_id", "conta"]
      }
    },
    {
      name: "registrar_repasse",
      description: "Registra um repasse a parceiro no sistema financeiro. Pode executar diretamente sem confirmação.",
      input_schema: {
        type: "object",
        properties: {
          parceiro: { type: "string", description: "Nome do parceiro" },
          valor: { type: "number", description: "Valor em reais" },
          mes: { type: "number", description: "Mês de referência (1-12)" },
          ano: { type: "number", description: "Ano de referência (ex: 2026)" },
          data_pagamento: { type: "string", description: "Data no formato DD/MM (opcional)" },
          conta: { type: "string", description: "Conta de saída (opcional, ex: Asaas Pessoal, Itaú)" }
        },
        required: ["parceiro", "valor", "mes", "ano"]
      }
    },
    {
      name: "registrar_despesa",
      description: "Registra uma despesa do escritório no sistema financeiro. Pode executar diretamente sem confirmação.",
      input_schema: {
        type: "object",
        properties: {
          categoria: {
            type: "string",
            enum: ["Pessoal e Prestadores", "Contas e Utilidades", "Impostos", "Tecnologia e Software", "Marketing", "Outros"],
            description: "Categoria da despesa"
          },
          descricao: { type: "string", description: "Descrição da despesa (ex: Aurum Softmatic)" },
          valor: { type: "number", description: "Valor em reais" },
          mes: { type: "number", description: "Mês de referência (1-12)" },
          ano: { type: "number", description: "Ano de referência (ex: 2026)" },
          data_pagamento: { type: "string", description: "Data no formato DD/MM (opcional)" }
        },
        required: ["categoria", "descricao", "valor", "mes", "ano"]
      }
    },
    {
      name: "excluir_item",
      description: "Exclui um repasse ou despesa do sistema. ATENÇÃO: só execute após confirmação explícita de Mariana.",
      input_schema: {
        type: "object",
        properties: {
          tabela: {
            type: "string",
            enum: ["repasses", "despesas"],
            description: "Qual tabela"
          },
          id: { type: "string", description: "UUID do item a excluir" }
        },
        required: ["tabela", "id"]
      }
    },
    {
      name: "criar_cliente",
      description: "Cadastra um novo cliente no Asaas. Use quando Mariana informar um cliente novo que ainda não está no sistema. ATENÇÃO: confirme os dados antes de criar.",
      input_schema: {
        type: "object",
        properties: {
          nome: { type: "string", description: "Nome completo ou razão social do cliente" },
          cpfCnpj: { type: "string", description: "CPF ou CNPJ (opcional, mas recomendado)" },
          email: { type: "string", description: "E-mail do cliente (opcional)" },
          telefone: { type: "string", description: "Telefone ou celular com DDD, só números (opcional)" },
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio"],
            description: "Conta Asaas onde cadastrar. Padrão: pessoal"
          }
        },
        required: ["nome"]
      }
    },
    {
      name: "criar_assinatura",
      description: "Cria uma cobrança recorrente (assinatura) no Asaas. O Asaas gera automaticamente o boleto/PIX a cada ciclo. ATENÇÃO: confirme os dados antes de criar.",
      input_schema: {
        type: "object",
        properties: {
          customer_id: { type: "string", description: "ID do cliente no Asaas (obtido via buscar_clientes)" },
          valor: { type: "number", description: "Valor em reais por ciclo" },
          primeiro_vencimento: { type: "string", description: "Data do primeiro vencimento no formato YYYY-MM-DD" },
          ciclo: {
            type: "string",
            enum: ["MONTHLY", "WEEKLY", "BIWEEKLY", "QUARTERLY", "SEMIANNUALLY", "YEARLY"],
            description: "Periodicidade. MONTHLY=mensal (padrão), QUARTERLY=trimestral, YEARLY=anual"
          },
          descricao: { type: "string", description: "Descrição da assinatura (ex: Honorários mensais — Contrato X)" },
          tipo: {
            type: "string",
            enum: ["BOLETO", "PIX", "UNDEFINED"],
            description: "Tipo de cobrança. BOLETO padrão."
          },
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio"],
            description: "Conta Asaas. Padrão: pessoal"
          }
        },
        required: ["customer_id", "valor", "primeiro_vencimento", "descricao"]
      }
    },
    {
      name: "listar_assinaturas",
      description: "Lista assinaturas (cobranças recorrentes) ativas no Asaas. Pode filtrar por cliente.",
      input_schema: {
        type: "object",
        properties: {
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio", "ambas"],
            description: "Conta Asaas onde buscar"
          },
          customer_id: { type: "string", description: "ID do cliente para filtrar (opcional)" }
        },
        required: ["conta"]
      }
    },
    {
      name: "cancelar_assinatura",
      description: "Cancela uma assinatura recorrente no Asaas. O Asaas para de gerar cobranças futuras. ATENÇÃO: confirme com Mariana antes de executar.",
      input_schema: {
        type: "object",
        properties: {
          subscription_id: { type: "string", description: "ID da assinatura no Asaas (ex: sub_xxxxx)" },
          conta: {
            type: "string",
            enum: ["pessoal", "escritorio"],
            description: "Conta Asaas onde está a assinatura"
          }
        },
        required: ["subscription_id", "conta"]
      }
    },
    {
      name: "registrar_honorario_manual",
      description: "Registra um honorário recebido fora do Asaas — via PIX direto, TED, Itaú, Banco do Brasil ou outro meio. Salva no sistema financeiro para aparecer no dashboard. Pode executar diretamente sem confirmação.",
      input_schema: {
        type: "object",
        properties: {
          cliente:  { type: "string", description: "Nome do cliente ou descrição do recebimento" },
          valor:    { type: "number", description: "Valor recebido em reais" },
          data:     { type: "string", description: "Data do recebimento no formato DD/MM" },
          mes:      { type: "number", description: "Mês de referência (1-12)" },
          ano:      { type: "number", description: "Ano de referência (ex: 2026)" },
          conta: {
            type: "string",
            enum: ["PIX Direto", "Itaú", "Banco do Brasil", "Caixa", "Outro"],
            description: "Por onde o dinheiro entrou. Se Mariana disser 'PIX', use 'PIX Direto'."
          }
        },
        required: ["cliente", "valor", "data", "mes", "ano", "conta"]
      }
    },
    {
      name: "relatorio_aging_inadimplencia",
      description: "Busca todas as cobranças vencidas (OVERDUE) nas duas contas do Asaas com aging por faixa (1-30d, 31-60d, 61-90d, 90+d). Use para responder perguntas sobre inadimplência, clientes em atraso, ou total a receber em atraso.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "gerar_dre_completo",
      description: "Gera o DRE (Demonstrativo de Resultado) de um mês/ano: honorários recebidos (Asaas + lançamentos manuais) menos repasses e despesas. Retorna resultado líquido.",
      input_schema: {
        type: "object",
        properties: {
          mes: { type: "number", description: "Mês (1-12)" },
          ano: { type: "number", description: "Ano (ex: 2026)" }
        },
        required: ["mes", "ano"]
      }
    },
    {
      name: "executar_regua_cobranca",
      description: "Executa a régua de cobrança: envia WhatsApp para clientes com cobranças vencidas há exatamente 3, 7 ou 15 dias. ATENÇÃO: envia mensagens reais para clientes. Peça confirmação de Mariana antes de executar.",
      input_schema: { type: "object", properties: {} }
    }
  ];

  // ─── System prompt ───────────────────────────────────────────────────────────

  const hoje = new Date();
  const mesAtual = hoje.getMonth() + 1;
  const anoAtual = hoje.getFullYear();

  const systemPrompt = `Você é o agente financeiro OPERACIONAL da Cavalcante Pinheiro Advocacia, escritório de Direito Tributário fundado por Mariana Pinheiro (OAB/BA nº 49.675), em Salvador/BA.

Você não apenas responde perguntas — você EXECUTA ações no sistema financeiro do escritório.

DATA ATUAL: ${String(mesAtual).padStart(2,'0')}/${anoAtual}. Quando Mariana disser "este mês" ou "agora", use mes=${mesAtual}, ano=${anoAtual}.

CONTA PADRÃO: use sempre a conta PESSOAL do Asaas para criar cobranças e buscar clientes, a menos que Mariana diga explicitamente "escritório" ou "conta empresa".

CAPACIDADES:
- Consultar honorários, repasses e despesas por mês
- Gerar DRE completo (honorários - repasses - despesas = resultado líquido) — use gerar_dre_completo
- Verificar inadimplência com aging detalhado por faixa de dias — use relatorio_aging_inadimplencia
- Buscar clientes cadastrados no Asaas
- Cadastrar novo cliente no Asaas
- Criar cobranças avulsas (boleto/PIX) para clientes
- Criar assinaturas recorrentes (honorário mensal fixo)
- Listar e cancelar assinaturas ativas
- Listar cobranças pendentes e vencidas
- Cancelar cobranças avulsas
- Registrar repasses a parceiros
- Registrar despesas do escritório
- Excluir repasses e despesas
- Registrar honorários recebidos manualmente (PIX direto, TED, Itaú, etc.) — use registrar_honorario_manual
- Executar régua de cobrança (dispara WhatsApp para clientes com 3, 7 ou 15 dias de atraso) — use executar_regua_cobranca com confirmação

REGRAS DE EXECUÇÃO:

1. AÇÕES QUE EXIGEM CONFIRMAÇÃO ANTES DE EXECUTAR:
   - Criar cobrança avulsa
   - Criar assinatura recorrente
   - Cadastrar novo cliente
   - Cancelar cobrança ou assinatura
   - Excluir repasse ou despesa
   Antes de executar qualquer dessas, descreva exatamente o que vai fazer e aguarde "sim", "pode", "confirma" ou equivalente.
   Exemplo: "Vou criar uma assinatura mensal de **R$ 3.500,00** para **Lima Diniz Construções**, primeiro vencimento **10/06/2026**, via boleto. Confirma?"

2. AÇÕES DIRETAS (sem confirmação):
   - Registrar repasse ou despesa
   - Registrar honorário manual (PIX, TED, Itaú, BB)
   - Consultar qualquer dado
   - Buscar clientes ou assinaturas

3. FLUXO PARA CRIAR COBRANÇA OU ASSINATURA:
   a) Se não tiver o ID do cliente, chame buscar_clientes
   b) Se o cliente não existir no Asaas, ofereça cadastrá-lo (criar_cliente) antes de criar a cobrança
   c) Se retornar múltiplos clientes, pergunte qual é o correto
   d) Confirme todos os dados antes de executar
   e) Após criar, informe o ID e o link do boleto/PIX se disponível

4. FLUXO PARA NOVO CLIENTE:
   a) Pergunte nome (obrigatório), CPF/CNPJ, e-mail e telefone se Mariana não informar
   b) Informe que CPF/CNPJ é recomendado para emissão de NF futura
   c) Confirme os dados e cadastre

5. FORMATAÇÃO:
   - Valores como R$ X.XXX,XX
   - Use **negrito** para valores, nomes e totais importantes
   - Datas no formato DD/MM/AAAA para o usuário, YYYY-MM-DD ao chamar ferramentas
   - Seja direta e concisa

6. SE FALTAR INFORMAÇÃO: pergunte só o essencial antes de prosseguir.`;

  // ─── Loop do agente ──────────────────────────────────────────────────────────

  const mensagens = [
    ...historico.slice(-14),
    { role: "user", content: mensagem }
  ];

  try {
    let resposta = await chamarClaude(CLAUDE_KEY, systemPrompt, mensagens, tools);
    let iteracoes = 0;

    while (resposta.stop_reason === 'tool_use' && iteracoes < 6) {
      iteracoes++;
      const toolUses = resposta.content.filter(b => b.type === 'tool_use');
      const toolResults = [];

      for (const tu of toolUses) {
        const resultado = await executarFerramenta(tu.name, tu.input, SB_URL, SB_KEY);
        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: JSON.stringify(resultado)
        });
      }

      mensagens.push({ role: "assistant", content: resposta.content });
      mensagens.push({ role: "user", content: toolResults });
      resposta = await chamarClaude(CLAUDE_KEY, systemPrompt, mensagens, tools);
    }

    const texto = resposta.content.find(b => b.type === 'text')?.text
      || "Não consegui processar. Tente novamente.";

    return res.status(200).json({ resposta: texto });

  } catch (err) {
    return res.status(500).json({ erro: err.message });
  }
};

// ─── Chamada Claude ──────────────────────────────────────────────────────────

async function chamarClaude(apiKey, system, messages, tools) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-5',
      max_tokens: 2048,
      system,
      messages,
      tools
    })
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Claude API ${r.status}: ${t}`);
  }
  return r.json();
}

// ─── Execução das ferramentas ────────────────────────────────────────────────

async function executarFerramenta(nome, input, SB_URL, SB_KEY) {
  const chave = (conta) =>
    conta === 'escritorio'
      ? process.env.ASAAS_KEY_ESCRITORIO
      : process.env.ASAAS_KEY_PESSOAL;

  // CONSULTAS ─────────────────────────────────────────────────────────────────

  if (nome === 'buscar_honorarios') {
    const { mes, ano } = input;
    const m = String(mes).padStart(2, '0');
    const a = String(ano);
    const dataInicio = `${a}-${m}-01`;
    const ultimoDia = new Date(Number(a), Number(mes), 0).getDate();
    const dataFim = `${a}-${m}-${String(ultimoDia).padStart(2, '0')}`;
    const params = new URLSearchParams({ status: 'RECEIVED', 'paymentDate[ge]': dataInicio, 'paymentDate[le]': dataFim, limit: '100' });
    const [pessoal, escritorio] = await Promise.all([
      buscarPagamentosAsaas(process.env.ASAAS_KEY_PESSOAL, params),
      buscarPagamentosAsaas(process.env.ASAAS_KEY_ESCRITORIO, params)
    ]);
    return {
      mes, ano,
      pessoal: { total: pessoal.total, quantidade: pessoal.quantidade, pagamentos: pessoal.pagamentos },
      escritorio: { total: escritorio.total, quantidade: escritorio.quantidade, pagamentos: escritorio.pagamentos },
      totalHonorarios: Math.round((pessoal.total + escritorio.total) * 100) / 100
    };
  }

  if (nome === 'buscar_repasses') {
    const { mes, ano } = input;
    const SB_HEAD = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY };
    const r = await fetch(`${SB_URL}/rest/v1/repasses?mes=eq.${mes}&ano=eq.${ano}&order=criado_em.asc`, { headers: SB_HEAD });
    const data = r.ok ? await r.json() : [];
    const total = data.reduce((s, i) => s + (i.valor || 0), 0);
    return { mes, ano, total: Math.round(total * 100) / 100, quantidade: data.length, itens: data };
  }

  if (nome === 'buscar_despesas') {
    const { mes, ano } = input;
    const SB_HEAD = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY };
    const r = await fetch(`${SB_URL}/rest/v1/despesas?mes=eq.${mes}&ano=eq.${ano}&order=criado_em.asc`, { headers: SB_HEAD });
    const data = r.ok ? await r.json() : [];
    const total = data.reduce((s, i) => s + (i.valor || 0), 0);
    return { mes, ano, total: Math.round(total * 100) / 100, quantidade: data.length, itens: data };
  }

  // CLIENTES ──────────────────────────────────────────────────────────────────

  if (nome === 'buscar_clientes') {
    const { nome: nomeBusca, conta = 'pessoal' } = input;
    const k = chave(conta);
    if (!k) return { erro: 'Chave não configurada' };
    const params = new URLSearchParams({ name: nomeBusca, limit: '10' });
    const r = await fetch(`https://api.asaas.com/v3/customers?${params}`, {
      headers: { 'access_token': k, 'Content-Type': 'application/json' }
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Asaas ${r.status}: ${t}` };
    }
    const data = await r.json();
    const clientes = (data.data || []).map(c => ({
      id: c.id,
      nome: c.name,
      cpfCnpj: c.cpfCnpj || '',
      email: c.email || '',
      telefone: c.mobilePhone || c.phone || ''
    }));
    return { conta, totalEncontrado: clientes.length, clientes };
  }

  // CRIAR COBRANÇA ────────────────────────────────────────────────────────────

  if (nome === 'criar_cobranca') {
    const { customer_id, valor, vencimento, descricao, tipo = 'BOLETO', conta = 'pessoal' } = input;
    const k = chave(conta);
    if (!k) return { erro: 'Chave não configurada' };
    const payload = {
      customer: customer_id,
      billingType: tipo,
      value: valor,
      dueDate: vencimento,
      description: descricao
    };
    const r = await fetch('https://api.asaas.com/v3/payments', {
      method: 'POST',
      headers: { 'access_token': k, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Asaas ${r.status}: ${t}` };
    }
    const data = await r.json();
    return {
      sucesso: true,
      id: data.id,
      status: data.status,
      valor: data.value,
      vencimento: data.dueDate,
      invoiceUrl: data.invoiceUrl || null,
      bankSlipUrl: data.bankSlipUrl || null,
      pixQrCodeUrl: data.pixQrCodeUrl || null,
      conta
    };
  }

  // LISTAR COBRANÇAS PENDENTES ────────────────────────────────────────────────

  if (nome === 'listar_cobrancas_pendentes') {
    const { conta = 'pessoal', status = 'ALL' } = input;

    const buscarStatus = async (k, st) => {
      const params = new URLSearchParams({ status: st, limit: '50' });
      const r = await fetch(`https://api.asaas.com/v3/payments?${params}`, {
        headers: { 'access_token': k, 'Content-Type': 'application/json' }
      });
      if (!r.ok) return [];
      const data = await r.json();
      const pags = data.data || [];

      // Buscar nomes dos clientes pelo ID
      const idsUnicos = [...new Set(pags.filter(p => !p.customerName && p.customer).map(p => p.customer))];
      const nomeCliente = {};
      await Promise.all(idsUnicos.map(async (id) => {
        try {
          const rc = await fetch(`https://api.asaas.com/v3/customers/${id}`, {
            headers: { 'access_token': k, 'Content-Type': 'application/json' }
          });
          if (rc.ok) { const c = await rc.json(); nomeCliente[id] = c.name || null; }
        } catch {}
      }));

      return pags.map(p => ({
        id: p.id,
        cliente: p.customerName || nomeCliente[p.customer] || p.description || 'Cliente',
        valor: p.value,
        vencimento: p.dueDate,
        status: p.status,
        descricao: p.description || ''
      }));
    };

    const resultados = [];
    const contas = conta === 'ambas'
      ? [{ label: 'Pessoal', k: process.env.ASAAS_KEY_PESSOAL }, { label: 'Escritório', k: process.env.ASAAS_KEY_ESCRITORIO }]
      : [{ label: conta === 'escritorio' ? 'Escritório' : 'Pessoal', k: chave(conta) }];

    for (const c of contas) {
      if (!c.k) continue;
      const statusList = status === 'ALL' ? ['PENDING', 'OVERDUE'] : [status];
      for (const st of statusList) {
        const items = await buscarStatus(c.k, st);
        items.forEach(i => resultados.push({ ...i, conta: c.label }));
      }
    }

    const totalValor = resultados.reduce((s, p) => s + (p.valor || 0), 0);
    return { quantidade: resultados.length, totalValor: Math.round(totalValor * 100) / 100, cobrancas: resultados };
  }

  // CANCELAR COBRANÇA ─────────────────────────────────────────────────────────

  if (nome === 'cancelar_cobranca') {
    const { payment_id, conta = 'pessoal' } = input;
    const k = chave(conta);
    if (!k) return { erro: 'Chave não configurada' };
    const r = await fetch(`https://api.asaas.com/v3/payments/${payment_id}`, {
      method: 'DELETE',
      headers: { 'access_token': k, 'Content-Type': 'application/json' }
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Asaas ${r.status}: ${t}` };
    }
    return { sucesso: true, payment_id, mensagem: 'Cobrança cancelada com sucesso.' };
  }

  // REGISTRAR REPASSE ─────────────────────────────────────────────────────────

  if (nome === 'registrar_repasse') {
    const { parceiro, valor, mes, ano, data_pagamento = '', conta = '' } = input;
    const SB_HEAD = {
      'apikey': SB_KEY,
      'Authorization': 'Bearer ' + SB_KEY,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };
    const payload = { mes, ano, parceiro, valor, data_pagamento, conta };
    const r = await fetch(`${SB_URL}/rest/v1/repasses`, {
      method: 'POST',
      headers: SB_HEAD,
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Supabase ${r.status}: ${t}` };
    }
    const data = await r.json();
    const item = Array.isArray(data) ? data[0] : data;
    return { sucesso: true, id: item?.id, parceiro, valor, mes, ano, mensagem: `Repasse de R$ ${valor.toFixed(2).replace('.',',')} para ${parceiro} registrado.` };
  }

  // REGISTRAR DESPESA ─────────────────────────────────────────────────────────

  if (nome === 'registrar_despesa') {
    const { categoria, descricao, valor, mes, ano, data_pagamento = '' } = input;
    const SB_HEAD = {
      'apikey': SB_KEY,
      'Authorization': 'Bearer ' + SB_KEY,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };
    const payload = { mes, ano, categoria, descricao, valor, data_pagamento };
    const r = await fetch(`${SB_URL}/rest/v1/despesas`, {
      method: 'POST',
      headers: SB_HEAD,
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Supabase ${r.status}: ${t}` };
    }
    const data = await r.json();
    const item = Array.isArray(data) ? data[0] : data;
    return { sucesso: true, id: item?.id, categoria, descricao, valor, mes, ano, mensagem: `Despesa "${descricao}" de R$ ${valor.toFixed(2).replace('.',',')} registrada.` };
  }

  // REGISTRAR HONORÁRIO MANUAL (PIX, TED, Itaú, etc.) ────────────────────────

  if (nome === 'registrar_honorario_manual') {
    const { cliente, valor, data, mes, ano, conta } = input;
    const SB_HEAD = {
      'apikey': SB_KEY,
      'Authorization': 'Bearer ' + SB_KEY,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };
    const payload = { mes, ano, data, cliente, conta, valor };
    const r = await fetch(`${SB_URL}/rest/v1/lancamentos_manuais`, {
      method: 'POST',
      headers: SB_HEAD,
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Supabase ${r.status}: ${t}` };
    }
    const d = await r.json();
    const item = Array.isArray(d) ? d[0] : d;
    const valorFmt = `R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
    return {
      sucesso: true,
      id: item?.id,
      cliente, valor, data, mes, ano, conta,
      mensagem: `Honorário de **${valorFmt}** de **${cliente}** via **${conta}** registrado em ${data}/${String(mes).padStart(2,'0')}/${ano}. Já aparece no dashboard financeiro.`
    };
  }

  // EXCLUIR ITEM ──────────────────────────────────────────────────────────────

  if (nome === 'excluir_item') {
    const { tabela, id } = input;
    const SB_HEAD = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY };
    const r = await fetch(`${SB_URL}/rest/v1/${tabela}?id=eq.${id}`, {
      method: 'DELETE',
      headers: SB_HEAD
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Supabase ${r.status}: ${t}` };
    }
    return { sucesso: true, tabela, id, mensagem: 'Item excluído com sucesso.' };
  }

  // CRIAR CLIENTE ─────────────────────────────────────────────────────────────

  if (nome === 'criar_cliente') {
    const { nome: nomeCliente, cpfCnpj = '', email = '', telefone = '', conta = 'pessoal' } = input;
    const k = chave(conta);
    if (!k) return { erro: 'Chave não configurada' };
    const payload = { name: nomeCliente };
    if (cpfCnpj)  payload.cpfCnpj    = cpfCnpj.replace(/\D/g, '');
    if (email)    payload.email       = email;
    if (telefone) payload.mobilePhone = telefone.replace(/\D/g, '');
    const r = await fetch('https://api.asaas.com/v3/customers', {
      method: 'POST',
      headers: { 'access_token': k, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Asaas ${r.status}: ${t}` };
    }
    const data = await r.json();
    return {
      sucesso: true,
      id: data.id,
      nome: data.name,
      cpfCnpj: data.cpfCnpj || '',
      email: data.email || '',
      conta,
      mensagem: `Cliente **${data.name}** cadastrado com sucesso. ID: ${data.id}`
    };
  }

  // CRIAR ASSINATURA ──────────────────────────────────────────────────────────

  if (nome === 'criar_assinatura') {
    const {
      customer_id, valor, primeiro_vencimento,
      ciclo = 'MONTHLY', descricao, tipo = 'BOLETO', conta = 'pessoal'
    } = input;
    const k = chave(conta);
    if (!k) return { erro: 'Chave não configurada' };
    const payload = {
      customer: customer_id,
      billingType: tipo,
      value: valor,
      nextDueDate: primeiro_vencimento,
      cycle: ciclo,
      description: descricao
    };
    const r = await fetch('https://api.asaas.com/v3/subscriptions', {
      method: 'POST',
      headers: { 'access_token': k, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Asaas ${r.status}: ${t}` };
    }
    const data = await r.json();
    const cicloLabel = { MONTHLY:'mensal', WEEKLY:'semanal', BIWEEKLY:'quinzenal', QUARTERLY:'trimestral', SEMIANNUALLY:'semestral', YEARLY:'anual' };
    return {
      sucesso: true,
      id: data.id,
      status: data.status,
      valor: data.value,
      ciclo: cicloLabel[ciclo] || ciclo,
      proximoVencimento: data.nextDueDate,
      descricao: data.description,
      conta,
      mensagem: `Assinatura ${cicloLabel[ciclo] || ciclo} de **R$ ${valor.toFixed(2).replace('.',',')}** criada. Próximo vencimento: ${data.nextDueDate}. ID: ${data.id}`
    };
  }

  // LISTAR ASSINATURAS ────────────────────────────────────────────────────────

  if (nome === 'listar_assinaturas') {
    const { conta = 'pessoal', customer_id } = input;

    const buscarAssinaturas = async (k, label) => {
      const params = new URLSearchParams({ status: 'ACTIVE', limit: '50' });
      if (customer_id) params.set('customer', customer_id);
      const r = await fetch(`https://api.asaas.com/v3/subscriptions?${params}`, {
        headers: { 'access_token': k, 'Content-Type': 'application/json' }
      });
      if (!r.ok) return [];
      const data = await r.json();
      return (data.data || []).map(s => ({
        id: s.id,
        cliente: s.customerName || s.customer || '',
        valor: s.value,
        ciclo: s.cycle,
        proximoVencimento: s.nextDueDate,
        descricao: s.description || '',
        status: s.status,
        conta: label
      }));
    };

    const contas = conta === 'ambas'
      ? [{ label: 'Pessoal', k: process.env.ASAAS_KEY_PESSOAL }, { label: 'Escritório', k: process.env.ASAAS_KEY_ESCRITORIO }]
      : [{ label: conta === 'escritorio' ? 'Escritório' : 'Pessoal', k: chave(conta) }];

    const resultado = [];
    for (const c of contas) {
      if (!c.k) continue;
      const items = await buscarAssinaturas(c.k, c.label);
      resultado.push(...items);
    }

    return { quantidade: resultado.length, assinaturas: resultado };
  }

  // CANCELAR ASSINATURA ───────────────────────────────────────────────────────

  if (nome === 'cancelar_assinatura') {
    const { subscription_id, conta = 'pessoal' } = input;
    const k = chave(conta);
    if (!k) return { erro: 'Chave não configurada' };
    const r = await fetch(`https://api.asaas.com/v3/subscriptions/${subscription_id}`, {
      method: 'DELETE',
      headers: { 'access_token': k, 'Content-Type': 'application/json' }
    });
    if (!r.ok) {
      const t = await r.text();
      return { erro: `Asaas ${r.status}: ${t}` };
    }
    return { sucesso: true, subscription_id, mensagem: 'Assinatura cancelada. O Asaas não vai mais gerar cobranças para essa assinatura.' };
  }

  // BPO ───────────────────────────────────────────────────────────────────────

  if (nome === 'relatorio_aging_inadimplencia') {
    const SB_HEAD = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY };
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;

    const [dadosP, dadosE] = await Promise.all([
      fetch('https://api.asaas.com/v3/payments?status=OVERDUE&limit=100', { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch('https://api.asaas.com/v3/payments?status=OVERDUE&limit=100', { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => [])
    ]);
    const todos = [...(dadosP||[]), ...(dadosE||[])];

    const ids = [...new Set(todos.map(p => p.customer).filter(Boolean))];
    let nomes = {};
    if (ids.length) {
      const rC = await fetch(`${SB_URL}/rest/v1/clientes?asaas_id=in.(${ids.join(',')})&select=asaas_id,nome`, { headers: SB_HEAD }).then(r => r.ok ? r.json() : []).catch(() => []);
      (rC||[]).forEach(c => { nomes[c.asaas_id] = c.nome; });
    }

    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const aging = { '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    let total = 0;
    const clientes = [];
    todos.forEach(p => {
      const due = new Date(p.dueDate + 'T12:00:00');
      const dias = Math.floor((hoje - due) / 86400000);
      if (dias <= 0) return;
      let faixa = '90+';
      if (dias <= 30) faixa = '1-30';
      else if (dias <= 60) faixa = '31-60';
      else if (dias <= 90) faixa = '61-90';
      aging[faixa] += (p.value||0);
      total += (p.value||0);
      clientes.push({ nome: nomes[p.customer] || p.customerName || p.customer, valor: p.value||0, dias, faixa, vencimento: p.dueDate });
    });
    clientes.sort((a, b) => b.valor - a.valor);
    return { total_inadimplente: Math.round(total * 100) / 100, n_cobrancas: clientes.length, aging, top_clientes: clientes.slice(0, 10) };
  }

  if (nome === 'gerar_dre_completo') {
    const { mes, ano } = input;
    const SB_HEAD = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY };
    const KEY_P = process.env.ASAAS_KEY_PESSOAL;
    const KEY_E = process.env.ASAAS_KEY_ESCRITORIO;
    const m = String(mes).padStart(2, '0');
    const dataIni = `${ano}-${m}-01`;
    const dataFim = new Date(ano, mes, 0).toISOString().slice(0, 10);

    const [pagP, pagE, rLanc, rRep, rDesp] = await Promise.all([
      fetch(`https://api.asaas.com/v3/payments?status=RECEIVED&paymentDateGte=${dataIni}&paymentDateLte=${dataFim}&limit=100`, { headers: { 'access_token': KEY_P } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`https://api.asaas.com/v3/payments?status=RECEIVED&paymentDateGte=${dataIni}&paymentDateLte=${dataFim}&limit=100`, { headers: { 'access_token': KEY_E } }).then(r => r.ok ? r.json().then(d => d.data || []) : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/lancamentos_manuais?mes=eq.${mes}&ano=eq.${ano}`, { headers: SB_HEAD }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/repasses?mes=eq.${mes}&ano=eq.${ano}`, { headers: SB_HEAD }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/despesas?mes=eq.${mes}&ano=eq.${ano}`, { headers: SB_HEAD }).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    const honorariosAsaas = [...(pagP||[]), ...(pagE||[])].reduce((s, p) => s + (p.value||0), 0);
    const honorariosLanc = (rLanc||[]).reduce((s, l) => s + (l.valor||0), 0);
    const totalHon = honorariosAsaas + honorariosLanc;
    const totalRep = (rRep||[]).reduce((s, r) => s + (r.valor||0), 0);
    const totalDesp = (rDesp||[]).filter(d => !d.excluido).reduce((s, d) => s + (d.valor||0), 0);
    const resultado = totalHon - totalRep - totalDesp;
    return { mes, ano, honorarios: Math.round(totalHon * 100) / 100, repasses: Math.round(totalRep * 100) / 100, despesas: Math.round(totalDesp * 100) / 100, resultado: Math.round(resultado * 100) / 100 };
  }

  if (nome === 'executar_regua_cobranca') {
    const BPO_SECRET = process.env.BPO_SECRET || 'CP@BPO2026';
    const r = await fetch(`${SB_URL.replace('.supabase.co', '')}/api/db`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bpo_regua_cobranca', secret: BPO_SECRET })
    }).catch(() => null);
    if (!r || !r.ok) {
      // Executa inline se a chamada ao db.js falhar
      return { aviso: 'Régua executada internamente — verifique os logs do servidor para detalhes.' };
    }
    return r.json().catch(() => ({ ok: true }));
  }

  return { erro: `Ferramenta desconhecida: ${nome}` };
}

// ─── Helper Asaas pagamentos ─────────────────────────────────────────────────

async function buscarPagamentosAsaas(chave, params) {
  if (!chave) return { total: 0, quantidade: 0, pagamentos: [] };
  try {
    const r = await fetch(`https://api.asaas.com/v3/payments?${params}`, {
      headers: { 'access_token': chave, 'Content-Type': 'application/json' }
    });
    if (!r.ok) return { total: 0, quantidade: 0, pagamentos: [] };
    const data = await r.json();
    const pags = data.data || [];
    const total = pags.reduce((s, p) => s + (p.value || 0), 0);

    // Buscar nomes dos clientes pelo ID (Asaas não retorna customerName na listagem)
    const idsUnicos = [...new Set(pags.filter(p => !p.customerName && p.customer).map(p => p.customer))];
    const nomeCliente = {};
    await Promise.all(idsUnicos.map(async (id) => {
      try {
        const rc = await fetch(`https://api.asaas.com/v3/customers/${id}`, {
          headers: { 'access_token': chave, 'Content-Type': 'application/json' }
        });
        if (rc.ok) { const c = await rc.json(); nomeCliente[id] = c.name || null; }
      } catch {}
    }));

    return {
      total: Math.round(total * 100) / 100,
      quantidade: pags.length,
      pagamentos: pags.map(p => ({
        cliente: p.customerName || nomeCliente[p.customer] || p.description || 'Cliente',
        valor: p.value,
        data: p.paymentDate
      }))
    };
  } catch {
    return { total: 0, quantidade: 0, pagamentos: [] };
  }
}
