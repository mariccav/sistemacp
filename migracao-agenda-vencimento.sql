-- Vencimento da mensalidade informado à mão (dia do mês), usado pela agenda
-- quando o sistema não encontra a assinatura do cliente no Asaas.
alter table clientes add column if not exists dia_vencimento smallint;
alter table clientes drop constraint if exists clientes_dia_vencimento_chk;
alter table clientes add constraint clientes_dia_vencimento_chk check (dia_vencimento is null or dia_vencimento between 1 and 31);
