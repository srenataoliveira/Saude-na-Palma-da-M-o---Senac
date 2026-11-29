const pool = require('../db');

// Perguntas antigas de duração/descrição que saíram da tela.
// A duração virou o campo numérico "duracao_dias" e a descrição livre virou
// "descricao". Elas continuam no banco por causa do histórico.
const CONDICAO_FORA_DA_TELA = `
  texto_pergunta NOT ILIKE 'Há quanto tempo esses sintomas começaram%'
  AND texto_pergunta NOT ILIKE 'Ha quanto tempo esses sintomas começaram%'
  AND texto_pergunta NOT ILIKE 'Há quantos dias os sintomas começaram%'
  AND texto_pergunta NOT ILIKE 'Ha quantos dias os sintomas começaram%'
  AND texto_pergunta NOT ILIKE 'Descreva os sintomas que você está sentindo e há quanto tempo%'
`;

const Triagem = {
  async getCategorias() {
    const { rows } = await pool.query(`
      SELECT id, nome_categoria, acao_imediata, ordem_exibicao
      FROM categorias_sintomas
      ORDER BY ordem_exibicao ASC
    `);

    return rows;
  },

  async getCategoriaPorId(idCategoria) {
    const { rows } = await pool.query(`
      SELECT id, nome_categoria, acao_imediata
      FROM categorias_sintomas
      WHERE id = $1
      LIMIT 1
    `, [idCategoria]);

    return rows[0] || null;
  },

  async getPerguntasPorCategoria(idCategoria) {
    // Só as perguntas ativas vão para a tela. As desativadas continuam no banco
    // porque o histórico de triagens antigas aponta para elas.
    //
    // Duas proteções:
    // 1. As perguntas de DURAÇÃO em texto ficam fora. A duração agora é o campo
    //    numérico duracao_dias, que aparece uma vez só no fim da tela. Sem isso
    //    a pergunta repetia em cada grupo de sintomas marcado.
    // 2. Se a coluna "ativa" ainda não existir (seed 006 não rodado), o
    //    Postgres devolve 42703 e caímos na consulta sem esse filtro. Assim o
    //    deploy pode chegar antes da migration sem derrubar a pré-triagem.
    try {
      const { rows } = await pool.query(`
        SELECT id, texto_pergunta, tipo_resposta, ordem_exibicao
        FROM perguntas_categoria
        WHERE id_categoria = $1
          AND perguntas_categoria.ativa = true
          AND ${CONDICAO_FORA_DA_TELA}
        ORDER BY ordem_exibicao ASC
      `, [idCategoria]);

      return rows;
    } catch (erro) {
      if (erro.code !== '42703') throw erro;

      const { rows } = await pool.query(`
        SELECT id, texto_pergunta, tipo_resposta, ordem_exibicao
        FROM perguntas_categoria
        WHERE id_categoria = $1
          AND ${CONDICAO_FORA_DA_TELA}
        ORDER BY ordem_exibicao ASC
      `, [idCategoria]);

      return rows;
    }
  },

  async getPerguntasDaCategoriaPorIds(idCategoria, idsPerguntas) {
    // Aqui NÃO filtramos por "ativa": a validação precisa aceitar respostas de
    // perguntas que existiam quando a triagem foi feita.
    const { rows } = await pool.query(`
      SELECT id, tipo_resposta
      FROM perguntas_categoria
      WHERE id_categoria = $1
        AND id = ANY($2::uuid[])
    `, [idCategoria, idsPerguntas]);

    return rows;
  },

    // O 5º parâmetro é opcional: quem chama com 4 continua funcionando igual.
  async salvarTriagem(idPaciente, idCategoria, statusFinal, respostas, extras = {}) {
    const {
      intensidade = null,
      duracaoDias = null,
      descricao = null,
      especialidadesRecomendadas = null
    } = extras;

    const client = await pool.connect();
    let transacaoIniciada = false;

    try {
      await client.query('BEGIN');
      transacaoIniciada = true;

      const resHistorico = await client.query(`
        INSERT INTO historico_triagem_paciente
          (id_paciente, id_categoria_selecionada, status_final,
           intensidade, duracao_dias, descricao, especialidades_recomendadas)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, status_final, data_registro,
                  intensidade, duracao_dias, especialidades_recomendadas
      `, [
        idPaciente,
        idCategoria,
        statusFinal,
        intensidade,
        duracaoDias,
        descricao,
        especialidadesRecomendadas
      ]);
      
      const historicoCriado = resHistorico.rows[0];

      for (const resp of respostas) {
        await client.query(`
          INSERT INTO respostas_questionario
            (id_historico_triagem, id_pergunta, resposta_bool, resposta_texto)
          VALUES ($1, $2, $3, $4)
        `, [
          historicoCriado.id,
          resp.id_pergunta,
          resp.resposta_bool ?? null,
          resp.resposta_texto ?? null
        ]);
      }

      await client.query('COMMIT');
      transacaoIniciada = false;

      return historicoCriado;
    } catch (error) {
      if (transacaoIniciada) {
        try {
          await client.query('ROLLBACK');
        } catch (erroRollback) {
          console.error('Erro ao desfazer transação da triagem.');
        }
      }

      throw error;
    } finally {
      client.release();
    }
  },

  async getHistoricoPorPaciente(idPaciente) {
    const { rows } = await pool.query(`
      SELECT
        h.id,
        c.nome_categoria,
        h.status_final,
        h.data_registro
      FROM historico_triagem_paciente h
      JOIN categorias_sintomas c
        ON h.id_categoria_selecionada = c.id
      WHERE h.id_paciente = $1
      ORDER BY h.data_registro DESC
    `, [idPaciente]);

    return rows;
  },

  // A triagem informada pertence a este paciente?
  async pertenceAoPaciente(idTriagem, idPaciente) {
    const { rows } = await pool.query(`
      SELECT 1
      FROM historico_triagem_paciente
      WHERE id = $1 AND id_paciente = $2
    `, [idTriagem, idPaciente]);

    return rows.length > 0;
  },

  // Perguntas de VÁRIAS categorias de uma vez, com o nome da categoria junto.
  // A entrevista precisa saber de qual grupo é cada pergunta para escolher
  // onde encaixar o que a pessoa contou.
  async getPerguntasDeVariasCategorias(idsCategorias) {
    if (!Array.isArray(idsCategorias) || idsCategorias.length === 0) return [];

    const base = `
      SELECT p.id, p.texto_pergunta, p.tipo_resposta, p.id_categoria,
             c.nome_categoria, p.ordem_exibicao
      FROM perguntas_categoria p
      JOIN categorias_sintomas c ON c.id = p.id_categoria
      WHERE p.id_categoria = ANY($1::uuid[])
        AND ${CONDICAO_FORA_DA_TELA.replace(/texto_pergunta/g, 'p.texto_pergunta')}
    `;

    try {
      const { rows } = await pool.query(`
        ${base}
        AND p.ativa = true
        ORDER BY p.id_categoria, p.ordem_exibicao ASC
      `, [idsCategorias]);

      return rows;
    } catch (erro) {
      // Coluna "ativa" ainda não existe (seed 006 não rodado).
      if (erro.code !== '42703') throw erro;

      const { rows } = await pool.query(`
        ${base}
        ORDER BY p.id_categoria, p.ordem_exibicao ASC
      `, [idsCategorias]);

      return rows;
    }
  },

  // Pré-triagem de uma consulta, para o profissional. A permissão está na
  // própria consulta: só devolve se o agendamento for deste profissional.
  async getPorAgendamentoDoProfissional(idAgendamento, idProfissional) {
    // O profissional precisa do que o paciente CONTou, não só dos cliques:
    // o relato em texto livre, a intensidade (0-10) e há quantos dias.
    // Sem esses três, a pré-triagem chega como um questionário sem contexto.
    const { rows } = await pool.query(`
      SELECT h.id,
             c.nome_categoria,
             h.status_final,
             h.data_registro,
             h.descricao,
             h.intensidade,
             h.duracao_dias
      FROM agendamentos a
      JOIN historico_triagem_paciente h ON h.id = a.id_triagem
      JOIN categorias_sintomas c ON c.id = h.id_categoria_selecionada
      WHERE a.id = $1 AND a.id_profissional = $2
    `, [idAgendamento, idProfissional]);

    if (!rows[0]) return null;

    const respostas = await pool.query(`
      SELECT p.texto_pergunta, p.tipo_resposta,
             r.resposta_bool, r.resposta_texto
      FROM respostas_questionario r
      JOIN perguntas_categoria p ON p.id = r.id_pergunta
      WHERE r.id_historico_triagem = $1
      ORDER BY p.ordem_exibicao ASC
    `, [rows[0].id]);

    return { ...rows[0], respostas: respostas.rows };
  }
};

module.exports = Triagem;
