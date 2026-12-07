-- ═══════════════════════════════════════════════════════════════════
-- MIGRAÇÃO: Listas de prospecção por funil
-- Executar no Supabase: painel → SQL Editor → colar tudo → Run
-- Pode rodar mais de uma vez sem problema (idempotente).
-- Não apaga nenhum dado. Só preenche o que está vazio.
-- ═══════════════════════════════════════════════════════════════════

-- 1. Nome da lista de onde o lead veio (ex.: "Clínicas Salvador · out/2026")
alter table leads add column if not exists lista text;

-- 1b. E-mail da empresa vindo da planilha (o telefone já tem campo próprio)
alter table leads add column if not exists email_receita text;

-- 2. Índices para filtrar rápido por funil e por lista
create index if not exists leads_produto_idx on leads (produto);
create index if not exists leads_lista_idx   on leads (lista);

-- 3. Empresas antigas sem funil: quem tem dívida ou modalidade de transação
--    vai para o funil de Transação tributária. O resto fica sem funil.
update leads
   set produto = 'Transação tributária'
 where produto is null
   and (modalidade_transacao is not null or coalesce(valor_divida, 0) > 0);

-- 4. Empresas antigas sem lista: ficam agrupadas como "Base inicial"
update leads set lista = 'Base inicial' where lista is null;

-- 5. Conferência: quantas empresas ficaram em cada funil e lista
select coalesce(produto, 'Sem funil') as funil,
       lista,
       count(*) as empresas
  from leads
 group by 1, 2
 order by 3 desc;

-- ═══════════════════════════════════════════════════════════════════
-- Pronto. O resultado da conferência aparece embaixo, na aba Results.
-- ═══════════════════════════════════════════════════════════════════
