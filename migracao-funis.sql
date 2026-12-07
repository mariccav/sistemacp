-- ═══════════════════════════════════════════════════════════════════
-- MIGRAÇÃO: Funis comerciais (produto, tipo de empresa e histórico)
-- Executar no Supabase: painel → SQL Editor → colar tudo → Run
-- Pode rodar mais de uma vez sem problema (idempotente).
-- Não apaga nem altera nenhum dado existente.
-- ═══════════════════════════════════════════════════════════════════

-- 1. Produto no CRM (lista comissionada), para funil por produto
alter table leads add column if not exists produto text;

-- 2. Tipo de empresa na Captação (leads de campanha)
alter table leads_campanha
  add column if not exists porte text,
  add column if not exists setor text;

-- 3. Histórico de ações da Captação (o que o comercial fez e quando)
create table if not exists leads_campanha_eventos (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references leads_campanha(id) on delete cascade,
  criado_em   timestamptz not null default now(),
  tipo        text not null,          -- etapa, whatsapp, registro, edicao, nota
  de          text,                   -- etapa anterior (quando tipo = etapa)
  para        text,                   -- etapa nova (quando tipo = etapa)
  descricao   text,
  criado_por  text
);
create index if not exists leads_campanha_eventos_lead_idx on leads_campanha_eventos (lead_id, criado_em desc);
create index if not exists leads_campanha_eventos_data_idx on leads_campanha_eventos (criado_em desc);
alter table leads_campanha_eventos enable row level security;

-- ═══════════════════════════════════════════════════════════════════
-- Pronto. Depois de rodar, a aba "Comercial" da Gestão já funciona.
-- ═══════════════════════════════════════════════════════════════════
