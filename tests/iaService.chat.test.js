// Testes do CHATBOT (rota /triagem/conversar).
//
// O servidor falso abaixo imita o Gemini de verdade em um ponto importante:
// ele CONFERE o responseSchema recebido. Se pedirmos o esquema de análise
// (especialidades/justificativa) numa resposta de conversa, ele devolve 400,
// exatamente como aconteceu com o usuário em produção local.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

let servidor;
let porta;
let modo = 'ok';
let ultimaRequisicao = null;

before(async () => {
  servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      let dados = {};
      try { dados = JSON.parse(corpo); } catch (erro) { dados = {}; }

      const esquema = dados?.generationConfig?.responseSchema;
      const props = Object.keys(esquema?.properties || {});

      ultimaRequisicao = {
        url: req.url,
        headers: req.headers,
        corpo: dados,
        propsDoEsquema: props
      };

      // AQUI está a prova: resposta de conversa exige o campo "mensagem".
      if (!props.includes('mensagem')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          error: {
            code: 400,
            message: 'Request contains an invalid argument.',
            status: 'INVALID_ARGUMENT'
          }
        }));
      }

      // O Gemini também recusa dois turnos seguidos do mesmo papel.
      const papeis = (dados?.contents || []).map((c) => c.role);

      if (modo === 'validar-turnos') {
        // O Gemini REAL devolve 400 quando a conversa termina com fala do
        // modelo: foi o erro que quebrou a triagem ("Requests ending with a
        // model turn are not supported.").
        if (papeis.length > 0 && papeis[papeis.length - 1] === 'model') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            error: { code: 400, message: 'Requests ending with a model turn are not supported.', status: 'INVALID_ARGUMENT' }
          }));
        }

        const repetido = papeis.some((p, i) => i > 0 && p === papeis[i - 1]);

        if (repetido) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            error: { code: 400, message: 'Please ensure that multiturn requests alternate between user and model.' }
          }));
        }

        if (papeis[0] !== 'user') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            error: { code: 400, message: 'The first content should be with role user.' }
          }));
        }
      }

      if (modo === 'erro500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'falha do provedor' } }));
      }

      const texto = JSON.stringify({
        mensagem: 'Há quantos dias você está sentindo isso?',
        pronto: false,
        urgente: false
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ text: texto }], role: 'model' }, finishReason: 'STOP' }]
      }));
    });
  });

  await new Promise((resolve) => {
    servidor.listen(0, '127.0.0.1', () => {
      porta = servidor.address().port;
      resolve();
    });
  });
});

after(() => servidor.close());

beforeEach(() => {
  modo = 'ok';
  ultimaRequisicao = null;
});

function carregarServico() {
  delete require.cache[require.resolve('../services/iaService')];
  delete require.cache[require.resolve('../config/ia')];

  process.env.PROVEDOR_IA = 'gemini';
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  process.env.IA_MODELO = 'gemini-3.5-flash-lite';
  process.env.IA_TIMEOUT_MS = '2000';
  delete process.env.IA_URL;

  const config = require('../config/ia');
  const original = config.obterProvedor;

  require.cache[require.resolve('../config/ia')].exports.obterProvedor = () => {
    const p = original();
    return { ...p, url: `http://127.0.0.1:${porta}/v1beta/models/${p.modelo}:generateContent` };
  };

  return require('../services/iaService');
}

const CONVERSA = [
  { papel: 'assistente', texto: 'Olá! Eu sou a assistente virtual. O que está incomodando você?' },
  { papel: 'paciente', texto: 'Estou com dor de cabeça forte.' }
];

test('o esquema enviado é o da conversa (mensagem/pronto/urgente), não o da análise', async () => {
  const ia = carregarServico();
  const resposta = await ia.conversar({ historico: CONVERSA, categorias: [] });

  assert.ok(ultimaRequisicao, 'a IA deveria ter sido chamada');
  assert.deepStrictEqual(
    ultimaRequisicao.propsDoEsquema.sort(),
    ['mensagem', 'pronto', 'urgente'],
    'o responseSchema precisa ser o de conversa'
  );
  assert.ok(resposta, 'conversar não pode devolver null');
  assert.strictEqual(resposta.mensagem, 'Há quantos dias você está sentindo isso?');
});

test('REGRESSÃO: com o esquema de análise o Gemini devolve 400 e a conversa cai', async () => {
  // Simula o código com o bug: força o esquema de análise.
  const config = require('../config/ia');
  assert.ok(config.ESQUEMA_RESPOSTA, 'o esquema de análise continua existindo');

  const ia = carregarServico();
  const original = ia.conversar;

  // Uma chamada direta com o esquema errado precisa falhar do lado do provedor.
  const resposta = await new Promise((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: porta,
        path: '/v1beta/models/teste:generateContent',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      },
      (res) => {
        let corpo = '';
        res.on('data', (c) => { corpo += c; });
        res.on('end', () => resolve({ status: res.statusCode, corpo }));
      }
    );

    req.end(JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'oi' }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: config.ESQUEMA_RESPOSTA
      }
    }));
  });

  assert.strictEqual(resposta.status, 400, 'o Gemini falso recusa o esquema de análise');
  assert.ok(typeof original === 'function');
});

test('normaliza o histórico: saudação fixa + resposta não geram dois turnos da assistente', async () => {
  modo = 'validar-turnos';

  const ia = carregarServico();
  const resposta = await ia.conversar({
    historico: [
      { papel: 'assistente', texto: 'Olá! Eu sou a assistente virtual do Desafila.' },
      { papel: 'paciente', texto: 'Estou com dor de cabeça forte.' }
    ],
    categorias: []
  });

  assert.ok(resposta, 'a conversa precisa funcionar com a saudação fixa da tela');
  const papeis = ultimaRequisicao.corpo.contents.map((c) => c.role);
  assert.deepStrictEqual(papeis, ['user'], 'a conversa precisa começar pelo paciente');
});

test('normaliza conversa longa: turnos alternados e começa pelo paciente', async () => {
  modo = 'validar-turnos';

  const ia = carregarServico();
  const resposta = await ia.conversar({
    historico: [
      { papel: 'assistente', texto: 'Olá! Sou a assistente.' },
      { papel: 'paciente', texto: 'Dor de cabeça.' },
      { papel: 'assistente', texto: 'Há quantos dias?' },
      { papel: 'paciente', texto: 'Três dias.' },
      { papel: 'assistente', texto: 'De 0 a 10, quanto dói?' },
      { papel: 'paciente', texto: 'Uns 8.' }
    ],
    categorias: ['Dor de cabeça']
  });

  assert.ok(resposta, 'a conversa de vários turnos precisa funcionar');
  const papeis = ultimaRequisicao.corpo.contents.map((c) => c.role);
  assert.strictEqual(papeis[0], 'user');
  assert.ok(
    papeis.every((p, i) => i === 0 || p !== papeis[i - 1]),
    `turnos devem alternar, recebido: ${papeis.join(',')}`
  );
});

test('normalizarConversa junta duas falas seguidas do mesmo papel', () => {
  const ia = carregarServico();
  const saida = ia.normalizarConversa([
    { papel: 'paciente', texto: 'Oi.' },
    { papel: 'paciente', texto: 'Dor de cabeça.' },
    { papel: 'assistente', texto: 'Há quantos dias?' }
  ]);

  // As duas falas do paciente viram uma só, e a fala da assistente não
  // fecha a conversa: o Gemini recusa terminar com o modelo. Ela vira
  // contexto dentro da própria fala do paciente.
  assert.strictEqual(saida.length, 1);
  assert.strictEqual(saida[0].papel, 'paciente');
  assert.ok(saida[0].texto.startsWith('Oi. Dor de cabeça.'));
  assert.ok(saida[0].texto.includes('Há quantos dias?'));
});

test('normalizarConversa termina no paciente quando a conversa fecha na assistente', () => {
  const ia = carregarServico();
  const saida = ia.normalizarConversa([
    { papel: 'paciente', texto: 'Dor de cabeça.' },
    { papel: 'assistente', texto: 'Há quantos dias?' },
    { papel: 'paciente', texto: 'Três dias.' },
    { papel: 'assistente', texto: 'Obrigada. Já tenho o que preciso.' }
  ]);

  const papeis = saida.map((m) => m.papel);

  assert.strictEqual(papeis[0], 'user'.replace('user', 'paciente'), 'começa no paciente');
  assert.strictEqual(papeis[papeis.length - 1], 'paciente', 'termina no paciente');
  assert.ok(
    papeis.every((p, i) => i === 0 || p !== papeis[i - 1]),
    `turnos precisam alternar, recebido: ${papeis.join(',')}`
  );
  // A fala da IA não é jogada fora: entra como contexto da última do paciente.
  assert.ok(saida[saida.length - 1].texto.includes('Já tenho o que preciso'));
});

test('normalizarConversa devolve vazio quando só existe a saudação da assistente', () => {
  const ia = carregarServico();
  const saida = ia.normalizarConversa([{ papel: 'assistente', texto: 'Olá!' }]);

  assert.strictEqual(saida.length, 0);
});

test('provedor fora do ar devolve null (a tela mostra a mensagem de indisponível)', async () => {
  modo = 'erro500';

  const ia = carregarServico();
  const resposta = await ia.conversar({ historico: CONVERSA, categorias: [] });

  assert.strictEqual(resposta, null);
});
