-- Agenda de contatos da carteira (novembro/2026)
-- Dia fixo da semana para o contato de cada cliente: 1 = segunda ... 5 = sexta.
-- Se ficar vazio, o sistema sugere o dia pela data de vencimento no Asaas.
alter table clientes add column if not exists dia_contato smallint;
alter table clientes drop constraint if exists clientes_dia_contato_chk;
alter table clientes add constraint clientes_dia_contato_chk check (dia_contato is null or dia_contato between 1 and 5);

-- Contatos da agenda viram tarefas no módulo Tarefas (origem = 'carteira').
-- A chave evita tarefa repetida para o mesmo cliente, dia e tipo de contato.
alter table tarefas_astrea add column if not exists chave_agenda text;
create unique index if not exists tarefas_astrea_chave_agenda_uk on tarefas_astrea (chave_agenda);
