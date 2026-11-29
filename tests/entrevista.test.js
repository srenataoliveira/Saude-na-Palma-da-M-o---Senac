// Testes de validarEntrevista: o filtro que impede a IA de inventar.
//
// Substitui o antigo iaService.entrevista.test.js, que esperava a versão
// anterior da função (categorias como texto). Hoje a função devolve objetos
// { id, nome_categoria }, porque o controller precisa do id para gravar.

const test = require('node:test');
const assert = require('node:assert');

const { validarEntrevista } = require('../services/iaService');

const CATEGORIA_A = { id: 'categoria-a', nome_categoria: 'Grupo A' };
const CATEGORIA_B = { id: 'categoria-b', nome_categoria: 'Grupo B' };

const PERGUNTAS = [
  { id: 'p1', texto_pergunta: 'Pergunta A?', tipo_resposta: 'BOOLEAN', id_categoria: 'categoria-a' },
  { id: 'p2', texto_pergunta: 'Pergunta B?', tipo_resposta: 'BOOLEAN', id_categoria: 'categoria-a' }
];

const BASE = { categorias: [CATEGORIA_A], perguntas: PERGUNTAS };

test('devolve a categoria como objeto (id + nome), que é o que o controller grava', () => {
  const r = validarEntrevista({ categorias: ['Grupo A'] }, BASE);

  assert.deepStrictEqual(r.categorias, [{ id: 'categoria-a', nome_categoria: 'Grupo A' }]);
});

test('descarta grupo que não está na lista enviada', () => {
  const r = validarEntrevista(
    { categorias: ['Grupo A', 'Grupo Inventado'] },
    { categorias: [CATEGORIA_A, CATEGORIA_B], perguntas: PERGUNTAS }
  );

  assert.strictEqual(r.categorias.length, 1);
  assert.strictEqual(r.categorias[0].id, 'categoria-a');
});

test('limita a 3 grupos, mesmo que a IA devolva mais', () => {
  const muitas = ['A', 'B', 'C', 'D', 'E'].map((n) => ({
    id: 'cat-' + n,
    nome_categoria: 'Grupo ' + n
  }));

  const r = validarEntrevista(
    { categorias: muitas.map((c) => c.nome_categoria) },
    { categorias: muitas, perguntas: [] }
  );

  assert.strictEqual(r.categorias.length, 3);
});

test('descarta resposta de pergunta que não existe', () => {
  const r = validarEntrevista(
    { categorias: ['Grupo A'], respostas: [{ id_pergunta: 'p1', resposta_bool: true }, { id_pergunta: 'inexistente', resposta_bool: true }] },
    BASE
  );

  assert.strictEqual(r.respostas.length, 1);
  assert.strictEqual(r.respostas[0].id_pergunta, 'p1');
});

test('descarta nota e duração fora da faixa permitida', () => {
  const r = validarEntrevista(
    { categorias: ['Grupo A'], respostas: [], intensidade: 42, duracao_dias: 999 },
    BASE
  );

  assert.strictEqual(r.intensidade, null);
  assert.strictEqual(r.duracaoDias, null);
});

test('aceita nota e duração dentro da faixa', () => {
  const r = validarEntrevista(
    { categorias: ['Grupo A'], respostas: [], intensidade: 8, duracao_dias: 3 },
    BASE
  );

  assert.strictEqual(r.intensidade, 8);
  assert.strictEqual(r.duracaoDias, 3);
});

test('resposta vazia não entra', () => {
  const r = validarEntrevista(
    { categorias: ['Grupo A'], respostas: [{ id_pergunta: 'p1' }] },
    BASE
  );

  assert.strictEqual(r.respostas.length, 0);
});

test('nunca devolve sim/não e texto ao mesmo tempo', () => {
  const r = validarEntrevista(
    { categorias: ['Grupo A'], respostas: [{ id_pergunta: 'p1', resposta_bool: true, resposta_texto: 'texto' }] },
    BASE
  );

  assert.strictEqual(r.respostas[0].resposta_bool, true);
  assert.strictEqual(r.respostas[0].resposta_texto, null);
});

test('urgente só é verdadeiro quando a IA diz true', () => {
  assert.strictEqual(validarEntrevista({ categorias: [], urgente: true }, BASE).urgente, true);
  assert.strictEqual(validarEntrevista({ categorias: [], urgente: 'sim' }, BASE).urgente, false);
});
