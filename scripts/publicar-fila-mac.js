#!/usr/bin/env node
// scripts/publicar-fila-mac.js — Publica no blog do site os artigos que a Mariana mandou publicar.
//
// Por que existe: o Cloudflare do site barra pedidos vindos da Vercel (403 "Attention Required").
// Do Mac do escritório o site responde normalmente. Então o botão "Publicar" põe o artigo numa fila
// e este programa, rodando no Mac a cada 3 minutos (launchd), envia ao Comande e devolve o resultado.
// Quando o Cloudflare for liberado: cadastrar PUBLICAR_DIRETO=1 no Vercel e desligar este agendamento.
//
// Credenciais: login do Comande nas Chaves do macOS (serviço "cp-comande"); chave da fila em
// ~/.config/cp-briefing/chave (a mesma do disparo manual do briefing).
// Uso: node publicar-fila-mac.js            → publica a fila
//      node publicar-fila-mac.js --teste    → grava no Comande um post DESABILITADO de teste

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const API = 'https://sistemacp.vercel.app/api/db?rota=artigos-fila';
const log = (...m) => console.log(new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }), ...m);

function credenciais() {
  try {
    const senha = execFileSync('security', ['find-generic-password', '-s', 'cp-comande', '-w'], { encoding: 'utf8' }).trim();
    const info = execFileSync('security', ['find-generic-password', '-s', 'cp-comande'], { encoding: 'utf8' });
    // O usuário (não é segredo) pode ficar em ~/.config/cp-comande/login; senão, vem da conta gravada nas Chaves
    const arq = path.join(os.homedir(), '.config/cp-comande/login');
    const login = fs.existsSync(arq) ? fs.readFileSync(arq, 'utf8').trim() : (info.match(/"acct"<blob>="([^"]*)"/) || [])[1];
    if (!login || !senha) throw new Error('vazio');
    return { login, senha };
  } catch {
    throw new Error('Login do Comande não encontrado nas Chaves do Mac (serviço cp-comande).');
  }
}

async function api(metodo, corpo) {
  const chave = fs.readFileSync(path.join(os.homedir(), '.config/cp-briefing/chave'), 'utf8').trim();
  const r = await fetch(API, {
    method: metodo, headers: { 'x-briefing-chave': chave, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fila ${r.status}: ${d.erro || ''}`);
  return d;
}

async function main() {
  const teste = process.argv.includes('--teste');
  const { login, senha } = credenciais();
  process.env.COMANDE_LOGIN = login;
  process.env.COMANDE_SENHA = senha;
  // Instalado em ~/CP-Ferramentas/artigos-site (cópia do robô ao lado) ou rodando de dentro do sistemacp
  const robo = fs.existsSync(path.join(__dirname, '_comande.js')) ? path.join(__dirname, '_comande.js') : path.join(__dirname, '../api/_comande.js');
  const { publicar } = require(robo);

  if (teste) {
    const url = await publicar({
      titulo: 'TESTE ROBÔ (não publicar)', slug: 'teste-robo-sistemacp', descricao: 'Teste da publicação automática. Pode apagar.',
      tags: 'teste', corpo_html: '<p>Teste da publicação automática pelo sistema CP. Pode apagar.</p>', capa: 'transacao.jpg', legenda: 'Teste'
    }, { habilitado: false });
    log('Teste ok: post DESABILITADO gravado no Comande. Endereço previsto:', url);
    return;
  }

  const { fila } = await api('GET');
  for (const a of fila || []) {
    const pego = await api('POST', { id: a.id, acao: 'pegar' });
    if (!pego.ok) continue; // outro processo já pegou
    try {
      const url = await publicar(a);
      await api('POST', { id: a.id, ok: true, url });
      log('Publicado:', a.titulo, url);
    } catch (e) {
      await api('POST', { id: a.id, ok: false, erro: e.message, enviado: !!e.enviado, url: e.url || null });
      log('Erro ao publicar:', a.titulo, e.message);
    }
  }
}

main().catch(e => { log('Falha:', e.message); process.exitCode = 1; });
