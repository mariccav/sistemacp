// Assinaturas recorrentes do Asaas (mensalidades dos clientes de carteira).
// Lê as assinaturas ATIVAS das duas contas (escritório e pessoal), o cadastro do
// cliente no Asaas e as cobranças em aberto de cada assinatura (vencimento e link
// do boleto/Pix). Só faz leitura: não cria, altera nem envia nada no Asaas.
//
// Por que existe: a agenda da carteira procurava a assinatura só pelo asaas_id
// salvo no cadastro do cliente. Quando a assinatura está em outro cadastro do Asaas
// (cliente duplicado, outra conta ou asaas_id vazio), ela não era encontrada e o
// vencimento caía para "manual". Aqui o cliente é casado pelo asaas_id, depois
// pelo CPF/CNPJ e, por último, pelo nome exato.
// O prefixo "_" faz o Vercel não contar este arquivo como função.

const ASAAS = 'https://api.asaas.com/v3';
const SB_URL = 'https://svwwmxapmppjkmbazhul.supabase.co';
const CACHE_MS = 3 * 60 * 1000;
let cache = null; // { quando, lista }

const contas = () => [
  { conta: 'escritorio', key: process.env.ASAAS_KEY_ESCRITORIO },
  { conta: 'pessoal', key: process.env.ASAAS_KEY_PESSOAL }
].filter(c => c.key);

async function asaas(key, rota) {
  const r = await fetch(`${ASAAS}/${rota}`, { headers: { access_token: key, 'User-Agent': 'sistemacp' } }).catch(() => null);
  if (!r || !r.ok) return null;
  return r.json().catch(() => null);
}

async function paginar(key, rota) {
  const out = [];
  const sep = rota.includes('?') ? '&' : '?';
  for (let offset = 0; offset < 2000; offset += 100) {
    const d = await asaas(key, `${rota}${sep}limit=100&offset=${offset}`);
    if (!d) break;
    out.push(...(d.data || []));
    if (!d.hasMore) break;
  }
  return out;
}

const soDigitos = s => String(s || '').replace(/\D/g, '');
const nomeNormal = s => String(s || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/\b(ltda|me|epp|eireli|s\/?a|sa|ss|slu)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

// Lista todas as assinaturas ativas, com cliente do Asaas e cobranças em aberto.
async function assinaturasAtivas({ semCache = false } = {}) {
  if (!semCache && cache && Date.now() - cache.quando < CACHE_MS) return cache.lista;
  const lista = [];
  for (const { conta, key } of contas()) {
    const subs = await paginar(key, 'subscriptions?status=ACTIVE');
    const clientesAsaas = {};
    await Promise.all([...new Set(subs.map(s => s.customer))].map(async id => {
      clientesAsaas[id] = (await asaas(key, `customers/${id}`)) || {};
    }));
    const itens = await Promise.all(subs.map(async s => {
      const pags = await asaas(key, `payments?subscription=${encodeURIComponent(s.id)}&limit=50`);
      const abertas = ((pags && pags.data) || [])
        .filter(p => p.status === 'PENDING' || p.status === 'OVERDUE')
        .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
        .map(p => ({
          id: p.id, vencimento: p.dueDate, valor: Number(p.value || 0),
          situacao: p.status === 'OVERDUE' ? 'vencida' : 'a vencer',
          link: p.invoiceUrl || null, boleto: p.bankSlipUrl || null
        }));
      const c = clientesAsaas[s.customer] || {};
      return {
        conta, assinatura_id: s.id, customer: s.customer,
        nome_asaas: c.name || null, cpf_cnpj: soDigitos(c.cpfCnpj) || null,
        telefone_asaas: c.mobilePhone || c.phone || null,
        valor: Number(s.value || 0), ciclo: s.cycle || null, forma: s.billingType || null,
        descricao: s.description || null,
        proximo_vencimento: s.nextDueDate || null,
        cobrancas_abertas: abertas
      };
    }));
    lista.push(...itens);
  }
  cache = { quando: Date.now(), lista };
  return lista;
}

// Casa cada assinatura com um cliente do sistema (asaas_id > CPF/CNPJ > nome exato).
// clientes: [{ id, nome, asaas_id, cpf_cnpj }]
function casarClientes(assinaturas, clientes) {
  const porAsaas = {}, porDoc = {}, porNome = {};
  clientes.forEach(c => {
    if (c.asaas_id) porAsaas[c.asaas_id] = c;
    const d = soDigitos(c.cpf_cnpj);
    if (d.length === 11 || d.length === 14) porDoc[d] = c;
    const n = nomeNormal(c.nome);
    if (n) (porNome[n] = porNome[n] || []).push(c);
  });
  return assinaturas.map(a => {
    let cliente = porAsaas[a.customer] || null, vinculo = cliente ? 'asaas_id' : null;
    if (!cliente && a.cpf_cnpj && porDoc[a.cpf_cnpj]) { cliente = porDoc[a.cpf_cnpj]; vinculo = 'cpf_cnpj'; }
    if (!cliente) {
      const mesmos = porNome[nomeNormal(a.nome_asaas)] || [];
      if (mesmos.length === 1) { cliente = mesmos[0]; vinculo = 'nome'; }
    }
    return { ...a, cliente_id: cliente ? cliente.id : null, cliente_nome: cliente ? cliente.nome : null, vinculo };
  });
}

// Clientes do sistema (com fallback se a coluna cpf_cnpj não existir).
async function clientesDoSistema() {
  const K = process.env.SUPABASE_SERVICE_KEY;
  const get = sel => fetch(`${SB_URL}/rest/v1/clientes?select=${sel}&limit=2000`, { headers: { apikey: K, Authorization: `Bearer ${K}` } })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  return (await get('id,nome,asaas_id,cpf_cnpj,contato,status_relacionamento,gestora_titular'))
    || (await get('id,nome,asaas_id,contato,status_relacionamento,gestora_titular'))
    || [];
}

// Assinaturas já casadas com os clientes do sistema.
async function assinaturasComClientes(opcoes) {
  const [assinaturas, clientes] = await Promise.all([assinaturasAtivas(opcoes), clientesDoSistema()]);
  return casarClientes(assinaturas, clientes);
}

module.exports = { assinaturasAtivas, casarClientes, assinaturasComClientes, clientesDoSistema, soDigitos, nomeNormal };
