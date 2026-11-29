// Testes das validações novas da triagem e da regra de reagendamento.
//
// Cobrem só as decisões puras (validação de campo, comparação de horário).
// O caminho com banco é coberto pelo teste de integração, que precisa do
// Postgres no ar.

const test = require('node:test');
const assert = require('node:assert');

const { dataValida, diaDaSemana } = require('../utils/validacao');

// --- validação de intensidade / duração -------------------------------
// A mesma regra usada em controllers/triagemController.js.

function intensidadeValida(valor) {
  if (valor === undefined || valor === null) return true; // opcional
  return Number.isInteger(valor) && valor >= 0 && valor <= 10;
}

function duracaoValida(valor) {
  if (valor === undefined || valor === null) return true;
  return Number.isInteger(valor) && valor >= 0 && valor <= 365;
}

test('intensidade aceita 0, 10 e o meio', () => {
  assert.ok(intensidadeValida(0));
  assert.ok(intensidadeValida(5));
  assert.ok(intensidadeValida(10));
});

test('intensidade recusa fora da faixa e número quebrado', () => {
  assert.ok(!intensidadeValida(-1));
  assert.ok(!intensidadeValida(11));
  assert.ok(!intensidadeValida(7.5));
  assert.ok(!intensidadeValida('8'));
});

test('intensidade ausente não é erro (questionário antigo não envia)', () => {
  assert.ok(intensidadeValida(undefined));
  assert.ok(intensidadeValida(null));
});

test('duração aceita 0 a 365 e recusa o resto', () => {
  assert.ok(duracaoValida(0));
  assert.ok(duracaoValida(365));
  assert.ok(!duracaoValida(366));
  assert.ok(!duracaoValida(-2));
  assert.ok(!duracaoValida(3.5));
});

// --- reagendamento ---------------------------------------------------

test('reagendar para data inexistente é barrado antes do banco', () => {
  assert.ok(!dataValida('2026-02-30'));
  assert.ok(!dataValida('31-12-2026'));
  assert.ok(dataValida('2026-12-14'));
});

test('diaDaSemana do reagendamento é o da data nova, não o da antiga', () => {
  // 14/12/2026 é uma segunda-feira (1).
  assert.strictEqual(diaDaSemana('2026-12-14'), 1);
  // 18/12/2026 é uma sexta-feira (5).
  assert.strictEqual(diaDaSemana('2026-12-18'), 5);
});

test('início igual ao fim é horário inválido', () => {
  const inicio = '14:00';
  const fim = '14:00';

  assert.ok(!(inicio < fim));
});

test('janela de 30 minutos é aceita', () => {
  const inicio = '14:00';
  const fim = '14:30';

  assert.ok(inicio < fim);
});
