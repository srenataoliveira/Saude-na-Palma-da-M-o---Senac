const { DataTypes, Model, Op } = require('sequelize');
const sequelize = require('../sequelize');

const Paciente = require('./Paciente');
const Profissional = require('./Profissional');
const Clinica = require('./Clinica');

const STATUS_VALIDOS = ['Agendado', 'Cancelado', 'Concluido'];

class AgendamentoDB extends Model {}

AgendamentoDB.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      defaultValue: DataTypes.UUIDV4
    },
    id_paciente: {
      type: DataTypes.UUID,
      allowNull: false
    },
    id_profissional: {
      type: DataTypes.UUID,
      allowNull: false
    },
    id_clinica: {
      type: DataTypes.UUID,
      allowNull: false
    },
    id_triagem: {
      type: DataTypes.UUID,
      allowNull: true
    },
    data_consulta: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    horario_inicio: {
      type: DataTypes.TIME,
      allowNull: false
    },
    horario_fim: {
      type: DataTypes.TIME,
      allowNull: false
    },
    // A coluna no banco é VARCHAR; por isso STRING + isIn (e não ENUM).
    status: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: 'Agendado',
      validate: { isIn: [STATUS_VALIDOS] }
    }
  },
  {
    sequelize,
    modelName: 'AgendamentoDB',
    tableName: 'agendamentos',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);

AgendamentoDB.belongsTo(Paciente, {
  foreignKey: 'id_paciente',
  as: 'pacienteRel'
});

AgendamentoDB.belongsTo(Profissional, {
  foreignKey: 'id_profissional',
  as: 'profissionalRel'
});

AgendamentoDB.belongsTo(Clinica, {
  foreignKey: 'id_clinica',
  as: 'clinicaRel'
});

function condicaoConflito(idProfissional, dataConsulta, horarioInicio, horarioFim) {
  return {
    id_profissional: idProfissional,
    data_consulta: dataConsulta,
    // Consulta cancelada libera o horário.
    status: { [Op.ne]: 'Cancelado' },
    horario_inicio: { [Op.lt]: horarioFim },
    horario_fim: { [Op.gt]: horarioInicio }
  };
}

const Agendamento = {
  STATUS_VALIDOS,

  async getByPacienteId(idPaciente) {
    const agendamentos = await AgendamentoDB.findAll({
      where: { id_paciente: idPaciente },
      include: [
        {
          model: Paciente,
          as: 'pacienteRel',
          attributes: ['nome_completo'],
          required: true
        },
        {
          model: Profissional,
          as: 'profissionalRel',
          attributes: ['nome'],
          required: true
        },
        {
          model: Clinica,
          as: 'clinicaRel',
          attributes: ['nome'],
          required: true
        }
      ],
      order: [
        ['data_consulta', 'ASC'],
        ['horario_inicio', 'ASC']
      ]
    });

    return agendamentos.map((item) => {
      const dados = item.toJSON();

      return {
        id: dados.id,
        id_paciente: dados.id_paciente,
        id_profissional: dados.id_profissional,
        id_clinica: dados.id_clinica,
        id_triagem: dados.id_triagem,
        paciente: dados.pacienteRel.nome_completo,
        profissional: dados.profissionalRel.nome,
        clinica: dados.clinicaRel.nome,
        data_consulta: dados.data_consulta,
        horario_inicio: dados.horario_inicio,
        horario_fim: dados.horario_fim,
        status: dados.status,
        created_at: dados.created_at,
        updated_at: dados.updated_at
      };
    });
  },

  // Todos os agendamentos do sistema, para o painel do administrador.
  //
  // Devolve só o que o painel precisa: data, horário, clínica e status. Não
  // traz nome, CPF, telefone nem e-mail de paciente — o painel é agregado, e
  // dado pessoal não tem por que sair do banco para ser somado.
  async getParaPainel({ inicio, fim } = {}) {
    const where = {};

    if (inicio) where.data_consulta = { [Op.gte]: inicio };
    if (fim) {
      where.data_consulta = where.data_consulta
        ? { ...where.data_consulta, [Op.lte]: fim }
        : { [Op.lte]: fim };
    }

    const agendamentos = await AgendamentoDB.findAll({
      attributes: [
        'data_consulta',
        'horario_inicio',
        'status',
        'id_clinica'
      ],
      where,
      include: [
        {
          model: Clinica,
          as: 'clinicaRel',
          attributes: ['nome'],
          required: true
        }
      ],
      order: [
        ['data_consulta', 'ASC'],
        ['horario_inicio', 'ASC']
      ]
    });

    return agendamentos.map((item) => {
      const dados = item.toJSON();

      return {
        data_consulta: dados.data_consulta,
        horario_inicio: dados.horario_inicio,
        status: dados.status,
        clinica: dados.clinicaRel.nome
      };
    });
  },

  // Agenda do profissional. Mostra só o necessário sobre o paciente:
  // sem CPF, telefone ou e-mail.
  async getByProfissionalId(idProfissional) {
    const agendamentos = await AgendamentoDB.findAll({
      where: { id_profissional: idProfissional },
      include: [
        {
          model: Paciente,
          as: 'pacienteRel',
          attributes: ['id', 'nome_completo', 'data_nascimento'],
          required: true
        },
        {
          model: Clinica,
          as: 'clinicaRel',
          attributes: ['nome'],
          required: true
        }
      ],
      order: [
        ['data_consulta', 'ASC'],
        ['horario_inicio', 'ASC']
      ]
    });

    return agendamentos.map((item) => {
      const dados = item.toJSON();

      return {
        id: dados.id,
        id_triagem: dados.id_triagem,
        id_paciente: dados.pacienteRel.id,
        paciente: dados.pacienteRel.nome_completo,
        data_nascimento: dados.pacienteRel.data_nascimento,
        clinica: dados.clinicaRel.nome,
        // Só o aviso de que existe pré-triagem: a agenda mostra um selo sem
        // precisar de 8 requisições extras. O conteúdo vem sob demanda, em
        // GET /profissionais/me/agendamentos/:id/triagem.
        tem_triagem: Boolean(dados.id_triagem),
        data_consulta: dados.data_consulta,
        horario_inicio: dados.horario_inicio,
        horario_fim: dados.horario_fim,
        status: dados.status
      };
    });
  },

  async findById(id) {
    const agendamento = await AgendamentoDB.findByPk(id);

    return agendamento ? agendamento.toJSON() : undefined;
  },

  async verificarConflito(
    idProfissional,
    dataConsulta,
    horarioInicio,
    horarioFim
  ) {
    const resultado = await AgendamentoDB.findOne({
      attributes: ['id'],
      where: condicaoConflito(
        idProfissional,
        dataConsulta,
        horarioInicio,
        horarioFim
      )
    });

    return resultado ? resultado.toJSON() : undefined;
  },

  // Consulta horários ocupados para pacientes escolherem horários livres.
  // Retorna estritamente data e horários; nenhum dado do paciente ou agendamento.
  async getHorariosOcupados(idProfissional, dataInicio, dataFim) {
    const whereClause = {
      id_profissional: idProfissional,
      status: { [Op.ne]: 'Cancelado' }
    };

    if (dataInicio && dataFim) {
      whereClause.data_consulta = { [Op.between]: [dataInicio, dataFim] };
    } else if (dataInicio) {
      whereClause.data_consulta = { [Op.gte]: dataInicio };
    } else if (dataFim) {
      whereClause.data_consulta = { [Op.lte]: dataFim };
    }

    const agendamentos = await AgendamentoDB.findAll({
      attributes: ['data_consulta', 'horario_inicio', 'horario_fim'],
      where: whereClause,
      order: [
        ['data_consulta', 'ASC'],
        ['horario_inicio', 'ASC']
      ]
    });

    return agendamentos.map((item) => {
      const dados = item.toJSON();
      return {
        data: dados.data_consulta,
        horario_inicio: dados.horario_inicio,
        horario_fim: dados.horario_fim
      };
    });
  },

  // `opcoes.transacao` permite criar o agendamento dentro de uma transação
  // já aberta pelo controller (ver `reservarHorario` abaixo).
  // Reagendamento com a mesma garantia do agendamento novo: a checagem de
  // conflito e a gravação acontecem dentro da mesma transação, com trava por
  // profissional + data.
  //
  // `idIgnorado` é o id da própria consulta — sem ele, ela colidiria consigo
  // mesma ao trocar apenas o horário dentro da mesma janela.
  async reagendar(dados, idIgnorado) {
    const transacao = await sequelize.transaction();

    let transacaoAberta = true;

    try {
      await sequelize.query(
        `SELECT pg_advisory_xact_lock(
           hashtext($1 || ':' || $2)::bigint
         )`,
        {
          bind: [String(dados.id_profissional), dados.data_consulta],
          transaction: transacao
        }
      );

      const condicao = condicaoConflito(
        dados.id_profissional,
        dados.data_consulta,
        dados.horario_inicio,
        dados.horario_fim
      );

      if (idIgnorado) {
        condicao.id = { [Op.ne]: idIgnorado };
      }

      const conflito = await AgendamentoDB.findOne({
        attributes: ['id'],
        where: condicao,
        transaction: transacao
      });

      if (conflito) {
        await transacao.rollback();
        transacaoAberta = false;

        return { conflito: true };
      }

      const registro = await AgendamentoDB.findByPk(dados.id, {
        transaction: transacao
      });

      if (!registro) {
        await transacao.rollback();
        transacaoAberta = false;

        return { naoEncontrado: true };
      }

      await registro.update(
        {
          data_consulta: dados.data_consulta,
          horario_inicio: dados.horario_inicio,
          horario_fim: dados.horario_fim
        },
        { transaction: transacao }
      );

      await transacao.commit();
      transacaoAberta = false;

      return { agendamento: registro.toJSON() };
    } catch (erro) {
      if (transacaoAberta) {
        try {
          await transacao.rollback();
        } catch (erroRollback) {
          console.error('Erro ao desfazer transação do reagendamento.');
        }
      }

      throw erro;
    }
  },

  async create(agendamento, opcoes = {}) {
    const camposPermitidos = [
      'id_paciente',
      'id_profissional',
      'id_clinica',
      'id_triagem',
      'data_consulta',
      'horario_inicio',
      'horario_fim',
      'status'
    ];

    const dados = {};

    for (const campo of camposPermitidos) {
      if (agendamento[campo] !== undefined) {
        dados[campo] = agendamento[campo];
      }
    }

    const novoAgendamento = await AgendamentoDB.create(dados, {
      transaction: opcoes.transacao
    });

    return novoAgendamento.toJSON();
  },

  // Reserva de horário atômica.
  //
  // O problema que isto resolve: entre "perguntar se o horário está livre" e
  // "gravar o agendamento" existe uma janela de milissegundos. Dois pacientes
  // clicando juntos passavam os dois pela verificação e o segundo gravava em
  // cima do primeiro.
  //
  // Aqui a checagem e a gravação acontecem na MESMA transação. O
  // `pg_advisory_xact_lock` trava apenas aquele profissional naquele dia — não
  // a tabela inteira — e é liberado sozinho no COMMIT ou no ROLLBACK. Duas
  // requisições simultâneas passam a rodar em fila.
  //
  // Além disso, se a migração 002 estiver aplicada, o banco também recusa a
  // sobreposição pela constraint `agendamentos_sem_conflito`. Cinto e
  // suspensório: uma trava na aplicação, outra no banco.
  async reservarHorario(agendamento) {
    const transacao = await sequelize.transaction();

    let transacaoAberta = true;

    try {
      // Trava por (profissional, data). Hash de 64 bits, negativo para não
      // colidir com os ids numéricos usados pelo pg_advisory_lock.
      await sequelize.query(
        `SELECT pg_advisory_xact_lock(
           hashtext($1 || ':' || $2)::bigint
         )`,
        {
          bind: [String(agendamento.id_profissional), agendamento.data_consulta],
          transaction: transacao
        }
      );

      const conflito = await AgendamentoDB.findOne({
        attributes: ['id'],
        where: condicaoConflito(
          agendamento.id_profissional,
          agendamento.data_consulta,
          agendamento.horario_inicio,
          agendamento.horario_fim
        ),
        transaction: transacao
      });

      if (conflito) {
        await transacao.rollback();
        transacaoAberta = false;

        return { conflito: true };
      }

      const camposPermitidos = [
        'id_paciente',
        'id_profissional',
        'id_clinica',
        'id_triagem',
        'data_consulta',
        'horario_inicio',
        'horario_fim',
        'status'
      ];

      const dados = {};

      for (const campo of camposPermitidos) {
        if (agendamento[campo] !== undefined) {
          dados[campo] = agendamento[campo];
        }
      }

      const criado = await AgendamentoDB.create(dados, {
        transaction: transacao
      });

      await transacao.commit();
      transacaoAberta = false;

      return { agendamento: criado.toJSON() };
    } catch (erro) {
      if (transacaoAberta) {
        try {
          await transacao.rollback();
        } catch (erroRollback) {
          console.error('Erro ao desfazer transação do agendamento.');
        }
      }

      throw erro;
    }
  },

  // Depois de criado, só o status muda (cancelar, concluir).
  async update(id, agendamento) {
    const registro = await AgendamentoDB.findByPk(id);

    if (!registro) {
      return undefined;
    }

    const dados = {};

    if (agendamento.status !== undefined) {
      dados.status = agendamento.status;
    }

    await registro.update(dados);

    return registro.toJSON();
  }
};

module.exports = Agendamento;
