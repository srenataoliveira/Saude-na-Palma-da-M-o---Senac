// Garante que a disponibilidade dos médicos chega ao prompt da IA.
//
// Sem esse teste, alguém pode remover a marcação e nada quebra: a triagem
// continua recomendando especialidade, só deixa de considerar quem tem agenda.
// Foi o que o professor sugeriu na aula (21/11).

const test = require('node:test');
const assert = require('node:assert');

const { montarPrompt } = require('../services/iaService');

const ESPECIALIDADES = [
  { id: 'aaa', nome: 'Cardiologia', temAgenda: true },
  { id: 'bbb', nome: 'Oftalmologia', temAgenda: false }
];

function promptCom(especialidades) {
  return montarPrompt({
    categorias: ['Dor de cabeça'],
    sintomas: ['dor'],
    descricao: 'dor de cabeça há 3 dias',
    intensidade: 8,
    duracaoDias: 3,
    especialidades
  });
}

test('marca cada especialidade com a situação da agenda', () => {
  const prompt = promptCom(ESPECIALIDADES);

  assert.match(prompt, /Cardiologia \(id: aaa\) — com agenda/);
  assert.match(prompt, /Oftalmologia \(id: bbb\) — sem horário livre no momento/);
});

test('instrui a IA a preferir quem tem agenda', () => {
  const prompt = promptCom(ESPECIALIDADES);

  assert.match(prompt, /Prefira especialidades marcadas "com agenda"/);
});

test('sem a informação, trata como com agenda (não penaliza)', () => {
  const prompt = promptCom([{ id: 'ccc', nome: 'Clínica Geral' }]);

  // Recorta só o bloco da lista: a regra 6 também cita "sem horário livre".
  const lista = prompt
    .split('ESPECIALIDADES DISPONÍVEIS:')[1]
    .split('DADOS DO PACIENTE:')[0];

  assert.match(lista, /Clínica Geral \(id: ccc\) — com agenda/);
  assert.doesNotMatch(lista, /sem horário livre/);
});
