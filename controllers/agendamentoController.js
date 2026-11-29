const Agendamento = require('../models/Agendamento');
const Profissional = require('../models/Profissional');
const Clinica = require('../models/Clinica');
const Disponibilidade = require('../models/Disponibilidade');
const Triagem = require('../models/Triagem');
const {
  UUID_REGEX,
  HORARIO_REGEX,
  dataValida,
  diaDaSemana,
  agoraNaClinica
} = require('../utils/validacao');

async function listarAgendamentos(req, res) {
  try {
    const agendamentos = await Agendamento.getByPacienteId(req.usuario.id);

    res.json(agendamentos);
  } catch (error) {
    console.error('Erro ao listar agendamentos:', error.name);

    res.status(500).json({ error: 'Erro ao listar agendamentos' });
  }
}

async function buscarAgendamento(req, res) {
  try {
    const agendamento = await Agendamento.findById(req.params.id);

    // 404 também quando é de outro paciente, para não revelar que existe.
    if (
      !agendamento ||
      String(agendamento.id_paciente) !== String(req.usuario.id)
    ) {
      return res.status(404).json({ error: 'Agendamento não encontrado' });
    }

    res.json(agendamento);
  } catch (error) {
    console.error('Erro ao buscar agendamento:', error.name);

    res.status(500).json({ error: 'Erro ao buscar agendamento' });
  }
}

async function criarAgendamento(req, res) {
  try {
    const {
      id_profissional,
      id_clinica,
      id_triagem,
      data_consulta,
      horario_inicio,
      horario_fim
    } = req.body || {};

    if (
      !id_profissional ||
      !id_clinica ||
      !data_consulta ||
      !horario_inicio ||
      !horario_fim
    ) {
      return res.status(400).json({
        error: 'Profissional, clínica, data e horários são obrigatórios'
      });
    }

    if (
      !UUID_REGEX.test(String(id_profissional)) ||
      !UUID_REGEX.test(String(id_clinica))
    ) {
      return res.status(400).json({ error: 'Profissional ou clínica inválidos' });
    }

    if (!dataValida(data_consulta)) {
      return res.status(400).json({ error: 'Data inválida' });
    }

    if (
      !HORARIO_REGEX.test(String(horario_inicio)) ||
      !HORARIO_REGEX.test(String(horario_fim))
    ) {
      return res.status(400).json({ error: 'Informe os horários no formato HH:MM' });
    }

    const inicio = String(horario_inicio).slice(0, 5);
    const fim = String(horario_fim).slice(0, 5);

    if (inicio >= fim) {
      return res.status(400).json({
        error: 'O horário de início deve ser anterior ao horário de fim'
      });
    }

    const agora = agoraNaClinica();

    if (
      data_consulta < agora.data ||
      (data_consulta === agora.data && inicio <= agora.hora)
    ) {
      return res.status(400).json({
        error: 'Não é possível agendar em um horário que já passou'
      });
    }

    const profissional = await Profissional.findById(id_profissional);

    if (!profissional || !profissional.status) {
      return res.status(404).json({ error: 'Profissional não encontrado' });
    }

    if (profissional.id_clinica !== id_clinica) {
      return res.status(400).json({
        error: 'Este profissional não atende nesta clínica'
      });
    }

    const clinica = await Clinica.findById(id_clinica);

    if (!clinica || !clinica.status) {
      return res.status(404).json({ error: 'Clínica não encontrada' });
    }

    const cabeNaAgenda = await Disponibilidade.cobreHorario(
      id_profissional,
      diaDaSemana(data_consulta),
      inicio,
      fim
    );

    if (!cabeNaAgenda) {
      return res.status(400).json({
        error: 'Este horário não está na agenda do profissional'
      });
    }

    if (id_triagem) {
      const triagemValida =
        UUID_REGEX.test(String(id_triagem)) &&
        (await Triagem.pertenceAoPaciente(id_triagem, req.usuario.id));

      if (!triagemValida) {
        return res.status(400).json({ error: 'Pré-triagem inválida' });
      }
    }

    // A checagem de conflito e a gravação acontecem na mesma transação,
    // com trava por profissional + data. Sem isso, dois cliques simultâneos
    // passavam os dois pela verificação (ver models/Agendamento.js).
    const reserva = await Agendamento.reservarHorario({
      id_paciente: req.usuario.id,
      id_profissional,
      id_clinica,
      id_triagem: id_triagem || null,
      data_consulta,
      horario_inicio: inicio,
      horario_fim: fim,
      status: 'Agendado'
    });

    if (reserva.conflito) {
      return res.status(409).json({
        error: 'Já existe um agendamento para este profissional neste horário'
      });
    }

    res.status(201).json(reserva.agendamento);
  } catch (error) {
    console.error('Erro ao criar agendamento:', error.name);

    // Dois pacientes confirmando o mesmo horário ao mesmo tempo
    if (error.name === 'SequelizeExclusionConstraintError') {
      return res.status(409).json({
        error: 'Já existe um agendamento para este profissional neste horário'
      });
    }

    if (
      error.name === 'SequelizeValidationError' ||
      error.name === 'SequelizeForeignKeyConstraintError'
    ) {
      return res.status(400).json({ error: 'Dados do agendamento inválidos' });
    }

    res.status(500).json({ error: 'Erro ao criar agendamento' });
  }
}

async function cancelarAgendamento(req, res) {
  try {
    const agendamento = await Agendamento.findById(req.params.id);

    if (
      !agendamento ||
      String(agendamento.id_paciente) !== String(req.usuario.id)
    ) {
      return res.status(404).json({ error: 'Agendamento não encontrado' });
    }

    if (agendamento.status !== 'Agendado') {
      return res.status(409).json({
        error: 'Só é possível cancelar consultas agendadas'
      });
    }

    const atualizado = await Agendamento.update(agendamento.id, {
      status: 'Cancelado'
    });

    res.json(atualizado);
  } catch (error) {
    console.error('Erro ao cancelar agendamento:', error.name);

    res.status(500).json({ error: 'Erro ao cancelar agendamento' });
  }
}

// PATCH /agendamentos/:id/reagendar
// Troca data e horário de uma consulta já marcada do próprio paciente.
// Reaproveita as mesmas regras do agendamento novo: a janela precisa estar
// na disponibilidade do profissional e não pode colidir com outra consulta.
async function reagendarAgendamento(req, res) {
  try {
    const {
      data_consulta,
      horario_inicio,
      horario_fim
    } = req.body || {};

    if (!data_consulta || !horario_inicio || !horario_fim) {
      return res.status(400).json({
        error: 'Data e horários são obrigatórios'
      });
    }

    if (!dataValida(data_consulta)) {
      return res.status(400).json({ error: 'Data inválida' });
    }

    if (
      !HORARIO_REGEX.test(String(horario_inicio)) ||
      !HORARIO_REGEX.test(String(horario_fim))
    ) {
      return res.status(400).json({
        error: 'Informe os horários no formato HH:MM'
      });
    }

    const inicio = String(horario_inicio).slice(0, 5);
    const fim = String(horario_fim).slice(0, 5);

    if (inicio >= fim) {
      return res.status(400).json({
        error: 'O horário de início deve ser anterior ao horário de fim'
      });
    }

    const agora = agoraNaClinica();

    if (
      data_consulta < agora.data ||
      (data_consulta === agora.data && inicio <= agora.hora)
    ) {
      return res.status(400).json({
        error: 'Não é possível reagendar para um horário que já passou'
      });
    }

    const agendamento = await Agendamento.findById(req.params.id);

    // 404 também quando é de outro paciente, para não revelar que existe.
    if (
      !agendamento ||
      String(agendamento.id_paciente) !== String(req.usuario.id)
    ) {
      return res.status(404).json({ error: 'Agendamento não encontrado' });
    }

    if (agendamento.status !== 'Agendado') {
      return res.status(409).json({
        error: 'Só é possível reagendar consultas agendadas'
      });
    }

    if (
      data_consulta === agendamento.data_consulta &&
      inicio === String(agendamento.horario_inicio).slice(0, 5) &&
      fim === String(agendamento.horario_fim).slice(0, 5)
    ) {
      return res.status(400).json({
        error: 'O novo horário é igual ao atual'
      });
    }

    const cabeNaAgenda = await Disponibilidade.cobreHorario(
      agendamento.id_profissional,
      diaDaSemana(data_consulta),
      inicio,
      fim
    );

    if (!cabeNaAgenda) {
      return res.status(400).json({
        error: 'Este horário não está na agenda do profissional'
      });
    }

    const resultado = await Agendamento.reagendar(
      {
        id: agendamento.id,
        id_profissional: agendamento.id_profissional,
        data_consulta,
        horario_inicio: inicio,
        horario_fim: fim
      },
      // A própria consulta não conta como conflito consigo mesma.
      agendamento.id
    );

    if (resultado.conflito) {
      return res.status(409).json({
        error: 'Já existe um agendamento para este profissional neste horário'
      });
    }

    return res.json(resultado.agendamento);
  } catch (error) {
    console.error('Erro ao reagendar agendamento:', error.name);

    if (error.name === 'SequelizeExclusionConstraintError') {
      return res.status(409).json({
        error: 'Já existe um agendamento para este profissional neste horário'
      });
    }

    return res.status(500).json({ error: 'Erro ao reagendar agendamento' });
  }
}

module.exports = {
  listarAgendamentos,
  buscarAgendamento,
  criarAgendamento,
  reagendarAgendamento,
  cancelarAgendamento
};
