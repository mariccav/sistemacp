-- ═══════════════════════════════════════════════════════════════════
-- MIGRAÇÃO: Artigos do site (rascunhos diários a partir das notícias)
-- Executar no Supabase: painel → SQL Editor → colar tudo → Run
-- Pode rodar mais de uma vez sem problema (idempotente).
--
-- Todo dia o sistema pesquisa as notícias tributárias, escolhe duas
-- pautas e redige os rascunhos. Nada vai ao site sem a Mariana ler e
-- clicar em "Publicar" na página artigos.html.
-- ═══════════════════════════════════════════════════════════════════

create table if not exists artigos_site (
  id               uuid primary key default gen_random_uuid(),
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  data_pauta       date not null default (now() at time zone 'America/Bahia')::date,

  -- pauta → rascunho → publicando → publicado | descartado | erro
  status           text not null default 'pauta',
  tema             text,              -- transacao | decisoes | reforma | saude
  noticia          jsonb,             -- { titulo, url, data, resumo, por_que }

  -- Campos que vão para o Comande
  titulo           text,
  slug             text,              -- campo "page" do Comande (final do endereço)
  descricao        text,              -- até 250 caracteres
  tags             text,
  corpo_html       text,
  capa             text,              -- caminho da imagem em /capas-blog/
  palavra_chave    text,              -- palavra-chave principal (SEO)
  legenda          text,              -- legenda da capa no Comande
  seo              jsonb,             -- nota e itens da régua de SEO (public/seo-artigo.js)

  fontes           jsonb default '[]'::jsonb,   -- [{ titulo, url }]
  pontos_conferir  jsonb default '[]'::jsonb,   -- o que a Mariana deve checar antes de publicar

  url_publicada    text,
  publicado_em     timestamptz,
  publicado_por    text,
  erro             text,
  uso              jsonb              -- tokens e buscas da geração (custo)
);

-- Se a tabela já existia antes destas colunas:
alter table artigos_site add column if not exists palavra_chave text;
alter table artigos_site add column if not exists legenda text;
alter table artigos_site add column if not exists seo jsonb;

create index if not exists artigos_site_data_idx on artigos_site (data_pauta desc);
create index if not exists artigos_site_status_idx on artigos_site (status);

alter table artigos_site enable row level security;
-- Sem políticas públicas: o acesso é só pelo servidor (chave de serviço).
