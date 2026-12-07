-- ═══════════════════════════════════════════════════════════════════
-- MIGRAÇÃO: Prospecção sem contato repetido (CRM)
-- Executar no Supabase: painel → SQL Editor → colar tudo → Run
-- Pode rodar mais de uma vez sem problema (idempotente).
-- Não apaga nenhum dado.
-- ═══════════════════════════════════════════════════════════════════

-- 1. "Não contatar": quem pediu para não receber contato fica bloqueado
--    na fila e na importação, com o motivo, a data e quem registrou.
alter table leads add column if not exists nao_contatar        boolean not null default false;
alter table leads add column if not exists nao_contatar_motivo text;
alter table leads add column if not exists nao_contatar_em     timestamptz;
alter table leads add column if not exists nao_contatar_por    text;
create index if not exists leads_nao_contatar_idx on leads (nao_contatar) where nao_contatar;

-- 2. Raiz do CNPJ (8 primeiros dígitos), calculada sozinha a partir do CNPJ.
--    Matriz e filiais passam a ser a mesma empresa para a conferência de duplicados.
alter table leads add column if not exists cnpj_raiz text
  generated always as (nullif(left(regexp_replace(coalesce(cnpj, ''), '\D', '', 'g'), 8), '')) stored;
create index if not exists leads_cnpj_raiz_idx on leads (cnpj_raiz);

-- 3. Trava no banco: a mesma raiz de CNPJ não entra duas vezes.
--    Só é criada se hoje não houver repetidas; se houver, a lista aparece
--    no passo 6 e a trava fica para depois de resolver (o CRM já confere sozinho).
do $$
begin
  if exists (select 1 from leads where cnpj_raiz is not null group by cnpj_raiz having count(*) > 1) then
    raise notice 'Há empresas repetidas pela raiz do CNPJ. Veja o resultado do passo 6 antes de criar a trava.';
  else
    create unique index if not exists leads_cnpj_raiz_unico on leads (cnpj_raiz) where cnpj_raiz is not null;
  end if;
end $$;

-- 4. Contatos dos sócios em campos próprios (antes iam só para Observações)
alter table leads_contatos add column if not exists cpf           text;
alter table leads_contatos add column if not exists celular2      text;
alter table leads_contatos add column if not exists score_celular numeric;
alter table leads_contatos add column if not exists ordem         integer;
alter table leads_contatos add column if not exists invalido      boolean not null default false;

-- 5. Mensagem da fila por lista (vale para toda a equipe, não só para um computador)
create table if not exists leads_listas (
  nome           text primary key,
  mensagem_fila  text,
  atualizado_por text,
  updated_at     timestamptz not null default now()
);
alter table leads_listas enable row level security;

-- 6. Conferência: empresas repetidas pela raiz do CNPJ (vazio = trava criada)
select cnpj_raiz,
       count(*)                                  as cadastros,
       string_agg(coalesce(razao_social, '?') || ' · ' || coalesce(responsavel, 'sem responsável')
                  || ' · ' || coalesce(lista, 'sem lista'), ' | ') as onde_estao
  from leads
 where cnpj_raiz is not null
 group by cnpj_raiz
having count(*) > 1
 order by 2 desc;

-- ═══════════════════════════════════════════════════════════════════
-- Pronto. Se a aba Results vier vazia, a trava de duplicidade foi criada.
-- Se vier com linhas, essas empresas estão cadastradas mais de uma vez:
-- junte ou exclua as repetidas no CRM e rode este arquivo de novo.
-- ═══════════════════════════════════════════════════════════════════
