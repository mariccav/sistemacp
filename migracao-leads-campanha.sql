-- ═══════════════════════════════════════════════════════════════════
-- MIGRAÇÃO: Leads de campanha (captação própria, NÃO comissionados)
-- Executar no Supabase: painel → SQL Editor → colar tudo → Run
-- Pode rodar mais de uma vez sem problema (idempotente).
--
-- Tabela separada da tabela "leads" do CRM: os leads da lista do
-- comercial são comissionados; estes vêm de site, campanhas, ManyChat,
-- WhatsApp com código de origem, contadores parceiros e eventos.
-- ═══════════════════════════════════════════════════════════════════

create table if not exists leads_campanha (
  id                       uuid primary key default gen_random_uuid(),
  criado_em                timestamptz not null default now(),
  atualizado_em            timestamptz not null default now(),

  -- Quem é
  nome                     text not null,
  empresa                  text,
  cnpj                     text,
  whatsapp                 text,
  email                    text,

  -- O que procura e de onde veio
  produto                  text,              -- assunto ou oferta (ex.: transação tributária)
  canal                    text not null default 'outro',
  ref                      text,              -- código [ref: origem-campanha-conteudo]
  pagina                   text,              -- página onde o formulário foi enviado
  utm_source               text,
  utm_medium               text,
  utm_campaign             text,
  utm_content              text,
  utm_term                 text,
  gclid                    text,
  fbclid                   text,
  consentimento            boolean not null default false,

  -- Funil
  status                   text not null default 'novo',
  faixa_qualificacao       text,
  motivo_desqualificacao   text,
  responsavel              text default 'Mariana Barboza',
  primeiro_contato_em      timestamptz,
  reuniao_em               timestamptz,
  compareceu               boolean,
  proposta_em              timestamptz,
  valor_honorario_inicial  numeric(12,2),
  valor_exito_estimado     numeric(12,2),
  contrato_em              timestamptz,
  valor_contrato           numeric(12,2),
  enviado_plataforma       boolean not null default false,  -- conversão devolvida à Meta/Google
  observacoes              text,

  -- Regra de negócio: captação própria não gera comissão
  comissionavel            boolean not null default false,

  -- Uso interno da rota pública (limite de envios repetidos); não é exibido
  ip_hash                  text
);

-- Valores aceitos (evita erro de digitação)
do $$ begin
  alter table leads_campanha add constraint leads_campanha_status_chk check (status in (
    'novo','contato_tentado','em_conversa','reuniao_agendada','reuniao_realizada',
    'proposta_enviada','convertido','agora_nao','desqualificado'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table leads_campanha add constraint leads_campanha_canal_chk check (canal in (
    'site','landing','whatsapp','manychat','instagram','anuncio','parceiro_contador',
    'indicacao','evento','outro'));
exception when duplicate_object then null; end $$;

create index if not exists leads_campanha_criado_idx on leads_campanha (criado_em desc);
create index if not exists leads_campanha_status_idx on leads_campanha (status);
create index if not exists leads_campanha_ip_idx     on leads_campanha (ip_hash, criado_em);

-- Atualiza "atualizado_em" sozinho a cada edição
create or replace function leads_campanha_tocar() returns trigger as $$
begin new.atualizado_em := now(); return new; end; $$ language plpgsql;

drop trigger if exists leads_campanha_tocar_trg on leads_campanha;
create trigger leads_campanha_tocar_trg before update on leads_campanha
  for each row execute function leads_campanha_tocar();

-- Segurança: ninguém acessa pela chave pública; só o sistema (chave de serviço)
alter table leads_campanha enable row level security;

-- ═══════════════════════════════════════════════════════════════════
-- Pronto. Depois de rodar, a tela "Captação" do sistema já funciona.
-- ═══════════════════════════════════════════════════════════════════
