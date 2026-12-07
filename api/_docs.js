// Documentos internos (Caderno de POPs e Manual da Gestora) servidos só para quem está logado.
// Os arquivos ficam em api/_docs/, fora da pasta public, para não serem lidos pelo endereço direto.
// Chamado por /api/docs?nome=... (vercel.json reescreve para /api/db?rota=docs).
const fs = require('fs');
const path = require('path');
const { validarSessao } = require('./_sessao.js');

const DOCS = { pops: 'pops.html', 'manual-gestora': 'manual-gestora.html' };

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'https://sistemacp.vercel.app');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-session-token');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  const usuario = await validarSessao(req);
  if (!usuario) return res.status(401).json({ erro: 'Sessão inválida. Entre de novo no sistema.' });
  const arquivo = DOCS[String(req.query.nome || '')];
  if (!arquivo) return res.status(404).json({ erro: 'Documento não encontrado.' });
  const html = fs.readFileSync(path.join(__dirname, '_docs', arquivo), 'utf8');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(html);
};
