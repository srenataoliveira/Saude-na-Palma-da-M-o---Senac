const express = require('express');
const rateLimit = require('express-rate-limit');

const triagemController = require('../controllers/triagemController');
const iaController = require('../controllers/iaController');
const authMiddleware = require('../middleware/authMiddleware');

const { exigirPapel } = authMiddleware;

const router = express.Router();

const limitarRegistros = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas solicitações. Tente novamente em alguns minutos.' }
});

const limitarIA = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.IA_RATE_LIMIT) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas análises em pouco tempo. Tente novamente em alguns minutos.' }
});

// DIAGNÓSTICO — precisa vir ANTES do login e ficar aberto.
// Serve para confirmar, de dentro do processo que está RODANDO, se o arquivo
// de rotas carregado é o novo. Não expõe dado de ninguém.
// Remover depois que a instalação estiver validada.
router.get('/diagnostico', (req, res) => {
  const rotas = router.stack
    .filter((c) => c.route)
    .map((c) => Object.keys(c.route.methods).join(',').toUpperCase() + ' ' + c.route.path);

  res.json({
    pid: process.pid,
    iniciadoEm: new Date(process.uptime() * 1000 > 0
      ? Date.now() - process.uptime() * 1000
      : Date.now()).toISOString(),
    segundosNoAr: Math.round(process.uptime()),
    arquivoCarregado: __filename,
    temEntrevista: rotas.some((r) => r.includes('/entrevista')),
    rotas
  });
});

// Daqui para baixo, tudo exige paciente autenticado.
const exigirPaciente = [authMiddleware, exigirPapel('paciente')];

// Questionário
router.get('/categorias', exigirPaciente, triagemController.listarCategorias);
router.get('/categorias/:idCategoria/perguntas', exigirPaciente, triagemController.listarPerguntas);

// Análise com IA: recebe descrição + sintomas e devolve especialidades.
router.post('/analisar', exigirPaciente, limitarIA, iaController.analisar);

// Chatbot: um turno de conversa por requisição. Mesmo limite de custo da análise.
router.post('/conversar', exigirPaciente, limitarIA, iaController.conversarTriagem);

// Fecha o questionário a partir da conversa: a IA traduz a conversa nas
// respostas das perguntas e a triagem é gravada. Mesmo limite de custo.
router.post('/entrevista', exigirPaciente, limitarIA, iaController.fecharTriagemDoChat);

// Registro e histórico do próprio paciente
router.post('/', exigirPaciente, limitarRegistros, triagemController.registrarTriagem);
router.get('/meu-historico', exigirPaciente, triagemController.obterHistorico);

module.exports = router;
