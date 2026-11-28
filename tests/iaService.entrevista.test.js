const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

let servidor;
let porta;
let modo = 'ok';
let ultimaRequisicao = null;
let respostaIA;

before(async () => {
  servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      let dados = {};
      try { dados = JSON.parse(corpo); } catch (erro) { dados = {}; }

      const esquema = dados?.generationConfig?.responseSchema;
      const props = Object.keys(esquema?.properties || {});

      ultimaRequisicao = { corpo: dados, propsDoEsquema: props };

      if (!props.includes('respostas')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'Esquema de entrevista inválido.' } }));
      }

      if (modo === 'erro500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'falha do provedor' } }));
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: JSON.stringify(respostaIA) }], role: 'model' },
          finishReason: 'STOP'
        }]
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
  respostaIA = {
    categorias: ['Grupo A'],
    respostas: [
      { id_pergunta: 'pergunta-a', resposta_bool: true },
      { id_pergunta: 'pergunta-b', resposta_texto: 'Não informado' }
    ],
    duracao_dias: 3,
    intensidade: 7
  };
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
    const provedor = original();
    return {
      ...provedor,
      url: `http://127.0.0.1:${porta}/v1beta/models/${provedor.modelo}:generateContent`
    };
  };

  return require('../services/iaService');
}

const PERGUNTAS = [
  { id: 'pergunta-a', nome_categoria: 'Grupo A', texto_pergunta: 'Há dor?' },
  { id: 'pergunta-b', nome_categoria: 'Grupo B', texto_pergunta: 'Há febre?' }
];
const CATEGORIAS = [
  { id: 'categoria-a', nome_categoria: 'Grupo A' },
  { id: 'categoria-b', nome_categoria: 'Grupo B' }
];
const HISTORICO = [{ papel: 'paciente', texto: 'Estou com dor há três dias.' }];

test('devolve respostas válidas e filtra pergunta de outra categoria', async () => {
  const ia = carregarServico();
  const resultado = await ia.entrevistarTriagem({
    historico: HISTORICO,
    perguntas: PERGUNTAS,
    categorias: CATEGORIAS
  });

  assert.deepStrictEqual(resultado.categorias, ['Grupo A']);
  assert.deepStrictEqual(resultado.respostas, [
    { id_pergunta: 'pergunta-a', resposta_bool: true }
  ]);
  assert.strictEqual(resultado.duracao_dias, 3);
  assert.strictEqual(resultado.intensidade, 7);
});

test('devolve null quando o provedor falha', async () => {
  modo = 'erro500';

  const ia = carregarServico();
  const resultado = await ia.entrevistarTriagem({
    historico: HISTORICO,
    perguntas: PERGUNTAS,
    categorias: CATEGORIAS
  });

  assert.strictEqual(resultado, null);
});

test('descarta nota e duração fora da faixa permitida', async () => {
  respostaIA.intensidade = 11;
  respostaIA.duracao_dias = 366;

  const ia = carregarServico();
  const resultado = await ia.entrevistarTriagem({
    historico: HISTORICO,
    perguntas: PERGUNTAS,
    categorias: CATEGORIAS
  });

  assert.ok(resultado);
  assert.strictEqual(Object.hasOwn(resultado, 'intensidade'), false);
  assert.strictEqual(Object.hasOwn(resultado, 'duracao_dias'), false);
});

test('envia o esquema de entrevista com o campo respostas', async () => {
  const ia = carregarServico();
  await ia.entrevistarTriagem({
    historico: HISTORICO,
    perguntas: PERGUNTAS,
    categorias: CATEGORIAS
  });

  assert.ok(ultimaRequisicao);
  assert.ok(ultimaRequisicao.propsDoEsquema.includes('respostas'));
  assert.deepStrictEqual(
    ultimaRequisicao.corpo.generationConfig.responseSchema.required,
    ['categorias', 'respostas']
  );
});
