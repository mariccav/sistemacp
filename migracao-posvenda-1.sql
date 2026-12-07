-- Pós-venda, etapa 1: dados do contrato no cadastro do cliente.
-- Rodar uma vez no Supabase (SQL Editor). Pode rodar de novo sem problema.

alter table clientes add column if not exists produto text;
alter table clientes add column if not exists contrato_inicio date;
alter table clientes add column if not exists contrato_fim date;
alter table clientes add column if not exists renovacao_status text;

-- Valores aceitos para a renovação (vazio = ainda não tratada)
alter table clientes drop constraint if exists clientes_renovacao_status_check;
alter table clientes add constraint clientes_renovacao_status_check
  check (renovacao_status is null or renovacao_status in ('A tratar', 'Em negociação', 'Renovado', 'Não renovará'));

create index if not exists clientes_contrato_fim_idx on clientes (contrato_fim);
