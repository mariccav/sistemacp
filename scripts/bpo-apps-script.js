// ─────────────────────────────────────────────────────────────────
// BPO Financeiro — Cavalcante Pinheiro Advocacia
// Google Apps Script — colar em https://script.google.com
//
// TRIGGERS a configurar:
//   executarBPODiario       → Time-driven → Day timer → 9h
//   enviarRelatorioMensal   → Time-driven → Day timer → 8h
//
// VARIÁVEL DE AMBIENTE (Propriedades do Script):
//   BPO_SECRET = a mesma senha longa (16 caracteres ou mais) cadastrada como
//   BPO_SECRET nas variáveis de ambiente da Vercel. Nunca escreva a senha aqui no código.
// ─────────────────────────────────────────────────────────────────

var BASE_URL = 'https://sistemacp.vercel.app/api/db';
var BPO_SECRET = PropertiesService.getScriptProperties().getProperty('BPO_SECRET');
if (!BPO_SECRET) throw new Error('Cadastre BPO_SECRET em Configurações do projeto > Propriedades do script.');

/**
 * Executa a régua de cobrança diária.
 * Trigger: todo dia às 9h.
 * Envia WhatsApp para clientes com D+3, D+7 ou D+15 de atraso.
 * Envia alerta para Mariana com resumo.
 */
function executarBPODiario() {
  try {
    var r = UrlFetchApp.fetch(BASE_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ action: 'bpo_regua_cobranca', secret: BPO_SECRET }),
      muteHttpExceptions: true
    });

    var status = r.getResponseCode();
    var corpo = r.getContentText();
    Logger.log('BPO Diário [' + status + ']: ' + corpo.slice(0, 500));

    if (status !== 200) {
      Logger.log('ERRO na régua BPO: HTTP ' + status);
    }
  } catch (e) {
    Logger.log('EXCEÇÃO na régua BPO: ' + e.toString());
  }
}

/**
 * Gera e envia o relatório mensal via WhatsApp.
 * Trigger: todo dia às 8h (função verifica internamente se é dia 1º).
 */
function enviarRelatorioMensal() {
  var hoje = new Date();
  if (hoje.getDate() !== 1) {
    Logger.log('Relatório mensal: não é dia 1º, pulando.');
    return;
  }

  try {
    var r = UrlFetchApp.fetch(BASE_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ action: 'bpo_relatorio_mensal', secret: BPO_SECRET }),
      muteHttpExceptions: true
    });

    var status = r.getResponseCode();
    var corpo = r.getContentText();
    Logger.log('Relatório Mensal [' + status + ']: ' + corpo.slice(0, 500));

    if (status !== 200) {
      Logger.log('ERRO no relatório mensal: HTTP ' + status);
    }
  } catch (e) {
    Logger.log('EXCEÇÃO no relatório mensal: ' + e.toString());
  }
}

// ─────────────────────────────────────────────────────────────────
// Para testar manualmente (sem trigger), rode estas funções:
//   testarRegua()         — simula a régua de hoje
//   testarRelatorio()     — simula o relatório do mês anterior
// ─────────────────────────────────────────────────────────────────

function testarRegua() { executarBPODiario(); }
function testarRelatorio() {
  // Forçar execução ignorando a checagem de data
  var r = UrlFetchApp.fetch(BASE_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ action: 'bpo_relatorio_mensal', secret: BPO_SECRET }),
    muteHttpExceptions: true
  });
  Logger.log('Teste relatório [' + r.getResponseCode() + ']: ' + r.getContentText().slice(0, 800));
}
