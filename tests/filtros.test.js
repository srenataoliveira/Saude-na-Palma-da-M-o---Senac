// Testes dos filtros e buscas das listagens.
//
// Rodam sem banco: a regra de comparação é pura e é ela que erra na prática
// (acento, maiúscula, curinga do LIKE, filtro vazio vindo do front).

const test = require('node:test');
const assert = require('node:assert');

const {
  MAX_BUSCA,
  normalizarTexto,
  termoDeBusca,
  filtroEspecialidade
} = require('../utils/filtros');

test('normalizarTexto ignora maiúscula, espaço sobrando e acento', () => {
  assert.strictEqual(normalizarTexto('  Cardiologia  '), 'cardiologia');
  assert.strictEqual(normalizarTexto('Oftalmológia'), 'oftalmologia');
  assert.strictEqual(normalizarTexto('OTORRINO'), 'otorrino');
});

test('busca vazia não vira filtro', () => {
  assert.strictEqual(termoDeBusca(''), null);
  assert.strictEqual(termoDeBusca('   '), null);
  assert.strictEqual(termoDeBusca(undefined), null);
  assert.strictEqual(termoDeBusca(null), null);
});

test('busca com curinga do LIKE não vira "todos"', () => {
  // Quem digita % ou _ está procurando esse caractere, não pedindo a lista toda.
  assert.strictEqual(termoDeBusca('%'), '\\%');
  assert.strictEqual(termoDeBusca('a_b'), 'a\\_b');
  assert.strictEqual(termoDeBusca('50%'), '50\\%');
});

test('busca é cortada no limite para não virar consulta gigante', () => {
  const gigante = 'x'.repeat(500);

  assert.strictEqual(termoDeBusca(gigante).length, MAX_BUSCA);
});

test('filtro de especialidade vazio é tratado como "sem filtro"', () => {
  assert.strictEqual(filtroEspecialidade(''), null);
  assert.strictEqual(filtroEspecialidade('   '), null);
  assert.strictEqual(filtroEspecialidade(undefined), null);
  assert.strictEqual(filtroEspecialidade(null), null);
});

test('filtro de especialidade devolve o id aparado', () => {
  assert.strictEqual(filtroEspecialidade(' abc-123 '), 'abc-123');
});
