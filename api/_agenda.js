// Agenda de contatos da carteira (modelo de novembro/2026).
// Cada cliente mensalista tem um dia fixo da semana e dois contatos por mês:
//   1) Contato de valor: no dia fixo da semana anterior ao vencimento da mensalidade no Asaas;
//   2) Contato do cardápio: duas semanas depois, no mesmo dia da semana.
// O contato conta quando é da gestora (iniciativa "Gestora"), não é cobrança e foi feito
// até 2 dias antes ou até o dia útil seguinte ao dia marcado.
// Chamado por /api/posvenda com { acao: 'agenda', mes: 'AAAA-MM' }.

const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';
const ASAAS = 'https://api.asaas.com/v3';
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

// Faixas do bônus de cadência (proporcional, inspirado no modelo OTE).
const FAIXAS = [
  { min: 90, fator: 1, rotulo: 'Prêmio cheio' },
  { min: 70, fator: 0.7, rotulo: '70% do prêmio' },
  { min: 0, fator: 0, rotulo: 'Abaixo do gatilho de 70%' }
];

// Valores aprovados pela Mariana em 18/11/2026 (crescimento: 20% do 1º mês, sem teto).
const PREMIOS = {
  Diana: { cadencia: 500, carteira_saudavel: 1000, trimestre_perfeito: 300 },
  Laila: { cadencia: 400, carteira_saudavel: 800, trimestre_perfeito: 240 },
  Jade: { cadencia: 300, carteira_saudavel: 600, trimestre_perfeito: 180 }
};

const sb = (caminho) => {
  const K = process.env.SUPABASE_SERVICE_KEY;
  return fetch(`${SB_URL}/rest/v1/${caminho}`, { headers: { apikey: K, Authorization: `Bearer ${K}` } })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
};
const primeiroNome = s => String(s || '').trim().split(' ')[0];
const iso = d => d.toISOString().slice(0, 10);
const dataUTC = (a, m, d) => new Date(Date.UTC(a, m, d, 12));
const somaDias = (d, n) => new Date(d.getTime() + n * 86400000);
const hojeBahia = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

// Dia útil seguinte (pula sábado e domingo; feriados não são considerados).
function diaUtilSeguinte(d) {
  let x = somaDias(d, 1);
  while (x.getUTCDay() === 0 || x.getUTCDay() === 6) x = somaDias(x, 1);
  return x;
}

// Vencimento da mensalidade num mês (dia fixo, ajustado ao último dia do mês).
function vencimentoNoMes(ano, mes, dia) {
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return dataUTC(ano, mes, Math.min(dia, ultimo));
}

// Dia da semana sugerido quando a Mariana ainda não fixou um: 3 dias antes do vencimento, sem fim de semana.
function diaSugerido(diaVenc, ano, mes) {
  let d = somaDias(vencimentoNoMes(ano, mes, diaVenc), -3);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = somaDias(d, -1);
  return d.getUTCDay();
}

// Último dia da semana escolhido que cai pelo menos 2 dias antes do vencimento.
function contatoDeValor(venc, diaSemana) {
  let d = somaDias(venc, -2);
  while (d.getUTCDay() !== diaSemana) d = somaDias(d, -1);
  return d;
}

// Sem vencimento no Asaas: 2ª e 4ª ocorrência do dia da semana no mês.
function slotsSemVencimento(ano, mes, diaSemana) {
  const out = [];
  let d = dataUTC(ano, mes, 1);
  while (d.getUTCDay() !== diaSemana) d = somaDias(d, 1);
  out.push({ data: somaDias(d, 7), tipo: 'Contato de valor' });
  out.push({ data: somaDias(d, 21), tipo: 'Contato do cardápio' });
  return out;
}

// Assinatura ativa de cada cliente, lida de uma vez nas duas contas do Asaas.
// O casamento é pelo asaas_id, depois CPF/CNPJ, depois nome exato (ver _assinaturas.js).
// Antes a busca era só pelo asaas_id, e por isso os clientes de carteira caíam em "manual".
async function assinaturasPorCliente(clientes) {
  const A = require('./_assinaturas.js');
  const lista = A.casarClientes(await A.assinaturasAtivas().catch(() => []), clientes);
  const porCliente = {};
  lista.filter(a => a.cliente_id && a.proximo_vencimento).forEach(a => {
    const atual = porCliente[a.cliente_id];
    if (!atual || a.proximo_vencimento < atual.proximo_vencimento) porCliente[a.cliente_id] = a;
  });
  const out = {};
  Object.entries(porCliente).forEach(([id, a]) => {
    out[id] = { dia: Number(String(a.proximo_vencimento).slice(8, 10)), proximo: a.proximo_vencimento,
      valor: a.valor, ciclo: a.ciclo, vinculo: a.vinculo, conta: a.conta };
  });
  return out;
}

async function montar(usuario, mesTxt) {
  const ano = Number(mesTxt.slice(0, 4)), mes = Number(mesTxt.slice(5, 7)) - 1;
  const hoje = hojeBahia();

  const base = 'clientes?status_relacionamento=neq.Cancelado&gestora_titular=not.is.null&order=nome.asc&limit=500&select=id,nome,gestora_titular,co_gestora,asaas_id,cpf_cnpj';
  let clientes = await sb(base + ',dia_contato,dia_vencimento');
  let migracao = true, vencManual = true;
  if (!clientes) { vencManual = false; clientes = await sb(base + ',dia_contato'); }
  if (!clientes) { // coluna dia_contato ainda não criada
    migracao = false;
    clientes = (await sb(base)) || [];
  }

  const eu = primeiroNome(usuario.nome).toLowerCase();
  if (!usuario.is_admin) {
    clientes = clientes.filter(c => [c.gestora_titular, c.co_gestora].some(g => primeiroNome(g).toLowerCase() === eu));
  }

  // Vencimentos no Asaas (em paralelo).
  const assin = await assinaturasPorCliente(clientes);
  const venc = clientes.map(c => {
    const a = assin[c.id];
    if (a) return { ...a, origem: 'Asaas' };
    // Vencimento informado à mão no cadastro, quando a assinatura não é achada no Asaas.
    const d = Number(c.dia_vencimento);
    if (d >= 1 && d <= 31) {
      const h = new Date(hoje + 'T12:00:00Z');
      let prox = vencimentoNoMes(h.getUTCFullYear(), h.getUTCMonth(), d);
      if (iso(prox) < hoje) prox = vencimentoNoMes(h.getUTCFullYear(), h.getUTCMonth() + 1, d);
      return { dia: d, proximo: iso(prox), valor: null, origem: 'manual' };
    }
    return null;
  });

  // Contatos da gestora numa janela que cobre o mês inteiro com folga.
  const ini = iso(somaDias(dataUTC(ano, mes, 1), -7));
  const fim = iso(somaDias(dataUTC(ano, mes + 1, 1), 7));
  const ids = clientes.map(c => c.id);
  const contatos = ids.length
    ? ((await sb(`carteira_contatos?cliente_id=in.(${ids.join(',')})&iniciativa=eq.Gestora&data_contato=gte.${ini}&data_contato=lt.${fim}&select=id,cliente_id,data_contato,tipo,canal,resumo&order=data_contato.asc&limit=2000`)) || [])
    : [];
  const validos = contatos.filter(ct => !/cobran/i.test(ct.tipo || ''));

  const gestoras = {};
  const listaClientes = [];

  clientes.forEach((c, i) => {
    const v = venc[i];
    const titular = primeiroNome(c.gestora_titular);
    // Sugestão estável: parte do próximo vencimento real, para não mudar de um mês para o outro.
    const sugerido = v ? diaSugerido(v.dia, Number(v.proximo.slice(0, 4)), Number(v.proximo.slice(5, 7)) - 1) : 2; // sem Asaas: terça
    const diaSemana = c.dia_contato ? Number(c.dia_contato) : sugerido;

    let slots;
    if (v) {
      slots = [];
      for (const desloc of [-1, 0, 1]) {
        const vm = vencimentoNoMes(ano, mes + desloc, v.dia);
        const a = contatoDeValor(vm, diaSemana);
        slots.push({ data: a, tipo: 'Contato de valor', vencimento: iso(vm) });
        slots.push({ data: somaDias(a, 14), tipo: 'Contato do cardápio', vencimento: iso(vm) });
      }
      slots = slots.filter(s => s.data.getUTCFullYear() === ano && s.data.getUTCMonth() === mes);
    } else {
      slots = slotsSemVencimento(ano, mes, diaSemana);
    }

    // Casa cada contato com no máximo um dia marcado.
    const usados = new Set();
    const doCliente = validos.filter(ct => ct.cliente_id === c.id);
    slots = slots.sort((a, b) => a.data - b.data).map(s => {
      const de = iso(somaDias(s.data, -2));
      const ate = iso(diaUtilSeguinte(s.data));
      const ct = doCliente.find(x => !usados.has(x.id) && String(x.data_contato).slice(0, 10) >= de && String(x.data_contato).slice(0, 10) <= ate);
      if (ct) usados.add(ct.id);
      const status = ct ? 'feito' : (hoje > ate ? 'perdido' : (iso(s.data) === hoje ? 'hoje' : 'pendente'));
      return {
        cliente_id: c.id, cliente: c.nome, gestora: titular, co_gestora: c.co_gestora ? primeiroNome(c.co_gestora) : null,
        data: iso(s.data), dia_semana: DIAS[s.data.getUTCDay()], prazo: ate, tipo: s.tipo, vencimento: s.vencimento || null,
        status, contato: ct ? { data: ct.data_contato, canal: ct.canal, resumo: ct.resumo } : null
      };
    });

    // Cliente compartilhado: a titular faz o contato de valor e a subgestora faz o do cardápio.
    // Cada contato entra na cadência (e no bônus) de quem é responsável por ele.
    slots.forEach(s => {
      s.responsavel = (s.tipo === 'Contato do cardápio' && s.co_gestora) ? s.co_gestora : titular;
      const g = gestoras[s.responsavel] || (gestoras[s.responsavel] = { gestora: s.responsavel, slots: [], previstos: 0, feitos: 0, vencidos: 0 });
      g.slots.push(s);
      g.previstos += 1;
      if (s.status === 'feito') g.feitos += 1;
      if (s.status === 'feito' || s.status === 'perdido') g.vencidos += 1;
    });

    listaClientes.push({
      id: c.id, nome: c.nome, gestora_titular: titular, co_gestora: c.co_gestora ? primeiroNome(c.co_gestora) : null,
      dia_contato: c.dia_contato || null, dia_usado: DIAS[diaSemana], dia_sugerido: DIAS[sugerido],
      vencimento_dia: v ? v.dia : null, proximo_vencimento: v ? v.proximo : null, vencimento_origem: v ? v.origem : null,
      dia_vencimento: c.dia_vencimento || null,
      assinatura_vinculo: v && v.vinculo ? v.vinculo : null,
      ...(usuario.is_admin && v && v.valor ? { mensalidade: v.valor } : {})
    });
  });

  Object.values(gestoras).forEach(g => {
    g.slots.sort((a, b) => a.data.localeCompare(b.data) || a.cliente.localeCompare(b.cliente));
    g.pct_mes = g.previstos ? Math.round((g.feitos / g.previstos) * 100) : 0;
    g.pct_ate_hoje = g.vencidos ? Math.round((g.feitos / g.vencidos) * 100) : null;
    const f = FAIXAS.find(x => g.pct_mes >= x.min);
    g.faixa = f.rotulo; g.fator = f.fator;
    if (usuario.is_admin && PREMIOS[g.gestora]) g.premio_cadencia = PREMIOS[g.gestora].cadencia * f.fator;
  });

  return { mes: mesTxt, hoje, migracao, venc_manual: vencManual, admin: !!usuario.is_admin, gestoras: Object.values(gestoras), clientes: listaClientes };
}

async function agenda(usuario, body) {
  const mesTxt = /^\d{4}-\d{2}$/.test(body.mes || '') ? body.mes : hojeBahia().slice(0, 7);
  // Mantém as tarefas em dia sempre que alguém abre a agenda do mês corrente.
  if (mesTxt >= hojeBahia().slice(0, 7)) await sincronizarTarefas().catch(() => null);
  return { status: 200, json: await montar(usuario, mesTxt) };
}

// ── Tarefas ────────────────────────────────────────────────────────────────
// Cada contato da agenda vira uma tarefa pendente em tarefas_astrea (módulo Tarefas),
// criada até 14 dias antes do dia marcado. Quando o contato é registrado no Portal
// de Carteiras, a tarefa é concluída sozinha. Não usa prazo_fatal, para não disparar
// os alertas de prazo processual.
const RESPONSAVEL_TAREFA = { Diana: 'Diana', Jade: 'Jade', Laila: 'Laila Costa', Mariana: 'Mariana Pinheiro' };
const HORIZONTE_DIAS = 14;
// O modelo novo vale a partir da agenda de dezembro/2026 (primeiro contato em 30/11).
const INICIO_TAREFAS = '2026-11-30';

async function sincronizarTarefas() {
  const K = process.env.SUPABASE_SERVICE_KEY;
  const H = { apikey: K, Authorization: `Bearer ${K}`, 'Content-Type': 'application/json' };
  const hoje = hojeBahia();
  const limite = iso(somaDias(new Date(hoje + 'T12:00:00Z'), HORIZONTE_DIAS));
  const meses = [...new Set([hoje.slice(0, 7), limite.slice(0, 7)])];
  const admin = { nome: 'Sistema', is_admin: true };
  const slots = [];
  for (const m of meses) (await montar(admin, m)).gestoras.forEach(g => slots.push(...g.slots));

  // Tarefas já criadas pela agenda (com a coluna chave_agenda, se a migração rodou).
  let comChave = true;
  let existentes = await sb(`tarefas_astrea?origem=eq.carteira&prazo=gte.${meses[0]}-01&select=id,cliente_id,prazo,titulo,status,chave_agenda&limit=2000`);
  if (!existentes) {
    comChave = false;
    existentes = (await sb(`tarefas_astrea?origem=eq.carteira&prazo=gte.${meses[0]}-01&select=id,cliente_id,prazo,titulo,status&limit=2000`)) || [];
  }
  const chaveDe = s => `${s.cliente_id}|${s.data}|${s.tipo}`;
  const porChave = {};
  existentes.forEach(t => {
    const tipo = String(t.titulo || '').startsWith('Contato do cardápio') ? 'Contato do cardápio' : 'Contato de valor';
    porChave[t.chave_agenda || `${t.cliente_id}|${t.prazo}|${tipo}`] = t;
  });

  const novas = [], concluir = [];
  const vistas = new Set();
  slots.forEach(s => {
    const t = porChave[chaveDe(s)];
    if (t) vistas.add(t.id);
    if (t) { if (s.status === 'feito' && t.status !== 'concluido') concluir.push(t.id); return; }
    if (s.status === 'feito' || s.data > limite || s.status === 'perdido' || s.data < INICIO_TAREFAS) return;
    const dupla = s.co_gestora ? ` Cliente em dupla com ${s.responsavel === s.gestora ? s.co_gestora : s.gestora}.` : '';
    const venc = s.vencimento && s.tipo === 'Contato de valor' ? ` A mensalidade vence em ${s.vencimento.slice(8, 10)}/${s.vencimento.slice(5, 7)}; não fale de pagamento.` : '';
    const tarefa = {
      titulo: `${s.tipo}: ${s.cliente}`,
      responsavel: RESPONSAVEL_TAREFA[s.responsavel] || s.responsavel,
      prazo: s.data,
      prazo_interno: s.data,
      descricao: `Contato da agenda da carteira, marcado para ${s.data.slice(8, 10)}/${s.data.slice(5, 7)} (${s.dia_semana}). Vale até ${s.prazo.slice(8, 10)}/${s.prazo.slice(5, 7)}.${venc}${dupla} Para concluir, registre o contato no Portal de Carteiras (sistemacp.vercel.app/carteiras.html); a tarefa fecha sozinha.`,
      cliente_id: s.cliente_id,
      cliente: s.cliente,
      status: 'a_fazer',
      origem: 'carteira'
    };
    if (comChave) tarefa.chave_agenda = chaveDe(s);
    novas.push(tarefa);
  });

  if (novas.length) {
    const url = `${SB_URL}/rest/v1/tarefas_astrea${comChave ? '?on_conflict=chave_agenda' : ''}`;
    await fetch(url, { method: 'POST', headers: { ...H, Prefer: comChave ? 'resolution=ignore-duplicates,return=minimal' : 'return=minimal' }, body: JSON.stringify(novas) }).catch(() => null);
  }
  // Tarefa futura e em aberto que não corresponde mais a nenhum contato da agenda
  // (o dia fixo mudou ou o cliente saiu da carteira): remove para não sobrar tarefa fantasma.
  const meses0 = meses[0] + '-01';
  const sobrando = existentes.filter(t => !vistas.has(t.id) && t.status !== 'concluido' && String(t.prazo) >= hoje && String(t.prazo) >= meses0).map(t => t.id);
  if (sobrando.length) {
    await fetch(`${SB_URL}/rest/v1/tarefas_astrea?origem=eq.carteira&status=neq.concluido&id=in.(${sobrando.join(',')})`, { method: 'DELETE', headers: { ...H, Prefer: 'return=minimal' } }).catch(() => null);
  }
  if (concluir.length) {
    await fetch(`${SB_URL}/rest/v1/tarefas_astrea?id=in.(${concluir.join(',')})`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'concluido' }) }).catch(() => null);
  }
  return { criadas: novas.length, concluidas: concluir.length, removidas: sobrando.length };
}

module.exports = { agenda, sincronizarTarefas };
