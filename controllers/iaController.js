// Diz quais especialidades têm pelo menos um profissional ativo com janela de
// disponibilidade cadastrada.
//
// Por que isso existe: na aula o professor sugeriu passar a disponibilidade
// dos médicos como contexto para a IA ("especialidades dos médicos,
// disponibilidade deles"). Faz sentido clínico e prático: sugerir uma
// especialidade que ninguém atende na clínica manda o paciente para um beco
// sem saída no agendamento.
//
// Não é obrigatório: se os models falharem (banco diferente, migração
// pendente), devolvemos tudo como "sem agenda" em vez de derrubar a triagem.
async function marcarEspecialidadesComAgenda(especialidades) {
  try {
    const [profissionais, disponibilidades] = await Promise.all([
      Profissional.getPublicos(),
      Disponibilidade.getAll()
    ]);

    const profissionaisComAgenda = new Set(
      disponibilidades.map((d) => String(d.id_profissional))
    );

    const especialidadesComAgenda = new Set(
      profissionais
        .filter((p) => profissionaisComAgenda.has(String(p.id)))
        .map((p) => String(p.id_especialidade))
        .filter(Boolean)
    );

    return (especialidades || []).map((e) => ({
      ...e,
      temAgenda: especialidadesComAgenda.has(String(e.id))
    }));
  } catch (erro) {
    console.warn('Não foi possível ler a disponibilidade dos profissionais:', erro.message);
    return (especialidades || []).map((e) => ({ ...e, temAgenda: false }));
  }
}

// POST /triagem/analisar
//
// Recebe o que o paciente relatou (texto livre + sintomas + intensidade +
// duração), pede uma recomendação de especialidade à IA e grava a pré-triagem.
//
// Ponto importante de arquitetura: o APLICATIVO fala com ESTA rota, e esta rota
// fala com a IA. A chave da IA nunca sai do servidor.

const Especialidade = require('../models/Especialidade');
const Profissional = require('../models/Profissional');
const Disponibilidade = require('../models/Disponibilidade');
const Triagem = require('../models/Triagem');
const { UUID_REGEX } = require('../utils/validacao');
const { classificarTriagem } = require('../services/classificacaoTriagem');
const {
  analisarSintomas,
  conversar,
  entrevistarTriagem
} = require('../services/iaService');

const LIMITE_DESCRICAO = 500;

// Quantos grupos de sintomas a pessoa pode marcar de uma vez. Três cobre os
// casos reais ("dor de cabeça e febre", "tosse e dor de garganta") sem
// transformar a tela num formulário de marcar tudo.
const LIMITE_CATEGORIAS = 3;

// Aceita tanto o formato novo (lista) quanto o antigo (categoria única) e
// devolve sempre uma lista de UUIDs válidos, sem repetição.
function normalizarIdsCategorias(corpo) {
  const bruto = corpo.id_categorias ?? corpo.id_categoria;

  const lista = Array.isArray(bruto) ? bruto : [bruto];

  const validos = lista.filter(
    (id) => typeof id === 'string' && UUID_REGEX.test(id)
  );

  return [...new Set(validos)];
}

// Mapeia a orientação de segurança (TELECONSULTA / PRESENCIAL / POSSIVEL_URGENCIA)
// para a especialidade mais provável. Usado SÓ quando a IA não respondeu.
const ESPECIALIDADE_POR_CATEGORIA = {
  'Sintomas respiratórios': 'Clínica Geral',
  'Dor de cabeça e sintomas neurológicos': 'Clínica Geral',
  'Sintomas gastrointestinais': 'Clínica Geral',
  'Dores musculares e articulares': 'Ortopedia',
  'Sintomas urinários': 'Clínica Geral',
  'Problemas de pele': 'Dermatologia',
  'Febre e mal-estar geral': 'Clínica Geral',
  'Sintomas de ouvido, nariz e garganta': 'Otorrino',
  'Sintomas oculares': 'Oftalmologia',
  'Outros sintomas': 'Clínica Geral'
};

function normalizarNome(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function validarInteiros(corpo) {
  const { intensidade, duracao_dias: duracaoDias } = corpo;

  // Ambos são opcionais: a triagem antiga continua funcionando sem eles.
  if (intensidade !== undefined && intensidade !== null) {
    if (!Number.isInteger(intensidade) || intensidade < 0 || intensidade > 10) {
      return 'A intensidade deve ser um número inteiro de 0 a 10.';
    }
  }

  if (duracaoDias !== undefined && duracaoDias !== null) {
    if (!Number.isInteger(duracaoDias) || duracaoDias < 0 || duracaoDias > 365) {
      return 'A duração deve ser um número inteiro de dias entre 0 e 365.';
    }
  }

  return null;
}

// Modo seguro: usa a classificação por regras que JÁ EXISTE no projeto.
// Recebe a lista de categorias marcadas. Usa a primeira que tiver uma
// especialidade correspondente no mapa de segurança.
function recomendacaoPorRegras(categorias, perguntas, respostas, especialidades) {
  const lista = Array.isArray(categorias) ? categorias : [categorias];
  const categoria = lista[0];
  let classificacao = null;

  try {
    classificacao = classificarTriagem(categoria, perguntas, respostas);
  } catch (erro) {
    // A classificação por regras exige perguntas específicas por nome.
    // Se a categoria não estiver mapeada, seguimos sem orientação.
    console.warn('Classificação por regras indisponível:', erro.message);
  }

  // Procura a primeira categoria marcada que tenha especialidade mapeada.
  let encontrada = null;

  for (const cat of lista) {
    const nomeSugerido = ESPECIALIDADE_POR_CATEGORIA[cat?.nome_categoria];
    if (!nomeSugerido) continue;

    const alvo = normalizarNome(nomeSugerido);
    const candidatas = (especialidades || []).filter(
      (e) => normalizarNome(e.nome) === alvo
    );

    if (candidatas.length > 0) {
      // Mesma preferência do prompt: quem tem agenda primeiro, para o fallback
      // não contradizer a IA.
      encontrada =
        candidatas.find((e) => e.temAgenda !== false) || candidatas[0];
      break;
    }
  }

  return {
    classificacao,
    especialidades: encontrada
      ? [{ id: encontrada.id, nome: encontrada.nome, confianca: null }]
      : [],
    justificativa: 'Orientação definida pelas regras fixas de segurança do sistema.',
    modelo: null,
    origem: 'regras',
    aviso: 'Recomendação orientativa. Não é diagnóstico e não substitui avaliação médica.'
  };
}

async function analisar(req, res) {
  try {
    const idPaciente = req.usuario?.id;

    if (!UUID_REGEX.test(idPaciente || '')) {
      return res.status(401).json({ error: 'Usuário não autenticado corretamente.' });
    }

    const corpo = req.body || {};
    const { respostas, descricao } = corpo;
    const intensidade = corpo.intensidade ?? null;
    const duracaoDias = corpo.duracao_dias ?? null;

    // A pessoa pode marcar mais de um grupo de sintomas. Aceitamos:
    //   id_categorias: ["uuid", "uuid"]   (formato novo, múltipla escolha)
    //   id_categoria:  "uuid"             (formato antigo, uma só)
    const idsCategorias = normalizarIdsCategorias(corpo);

    if (idsCategorias.length === 0) {
      return res.status(400).json({ error: 'Informe pelo menos uma categoria válida.' });
    }

    if (idsCategorias.length > LIMITE_CATEGORIAS) {
      return res.status(400).json({
        error: `Selecione no máximo ${LIMITE_CATEGORIAS} grupos de sintomas.`
      });
    }

    // Mantido para o restante do código (gravação usa a primeira; o histórico
    // tem uma coluna só de categoria).
    const idCategoria = idsCategorias[0];

    if (!Array.isArray(respostas) || respostas.length === 0) {
      return res.status(400).json({ error: 'Informe pelo menos uma resposta.' });
    }

    if (descricao !== undefined && typeof descricao !== 'string') {
      return res.status(400).json({ error: 'A descrição deve ser um texto.' });
    }

    if (typeof descricao === 'string' && descricao.length > LIMITE_DESCRICAO) {
      return res.status(400).json({
        error: `A descrição deve ter até ${LIMITE_DESCRICAO} caracteres.`
      });
    }

    const erroInteiros = validarInteiros(corpo);
    if (erroInteiros) {
      return res.status(400).json({ error: erroInteiros });
    }

    // Carrega TODAS as categorias marcadas, com suas perguntas.
    const categorias = [];

    for (const id of idsCategorias) {
      const encontrada = await Triagem.getCategoriaPorId(id);

      if (!encontrada) {
        return res.status(404).json({ error: 'Categoria de triagem não encontrada.' });
      }

      const perguntasDaCategoria = await Triagem.getPerguntasPorCategoria(id);
      categorias.push({ ...encontrada, perguntas: perguntasDaCategoria });
    }

    const categoria = categorias[0];

    // Perguntas e respostas de todos os grupos marcados, numa lista só.
    const perguntas = categorias.flatMap((c) => c.perguntas);
    const idsPerguntas = new Set(perguntas.map((p) => p.id));

    for (const resposta of respostas) {
      if (!resposta || typeof resposta.id_pergunta !== 'string') {
        return res.status(400).json({ error: 'Uma das perguntas informadas é inválida.' });
      }

      if (!idsPerguntas.has(resposta.id_pergunta)) {
        return res.status(400).json({
          error: 'Há perguntas que não pertencem às categorias selecionadas.'
        });
      }
    }

    const especialidadesBase = await Especialidade.getAtivas();

    // Cada especialidade leva junto se tem médico com agenda. Vai no prompt
    // (a IA prefere quem tem horário) e no fallback por regras.
    const especialidades = await marcarEspecialidadesComAgenda(especialidadesBase);

    // 1ª tentativa: IA. Se voltar null, cai para as regras.
    let resultado = await analisarSintomas({
      categorias: categorias.map((c) => c.nome_categoria),
      perguntas,
      respostas,
      especialidades,
      descricao,
      intensidade,
      duracaoDias
    });

    if (!resultado || resultado.especialidades.length === 0) {
      resultado = recomendacaoPorRegras(categorias, perguntas, respostas, especialidades);
    }

    // Persiste a triagem junto com a recomendação.
    // A gravação dos campos novos depende da migration (intensidade / duracao /
    // especialidades_recomendadas). Enquanto ela não existir, gravamos só o
    // básico e seguimos — a recomendação continua sendo devolvida ao app.
    let triagem = null;

    try {
      triagem = await Triagem.salvarTriagem(
        idPaciente,
        idCategoria,
        'Pre_triagem_registrada',
        respostas,
        {
          intensidade,
          duracaoDias,
          descricao: typeof descricao === 'string' ? descricao.trim() : null,
          especialidadesRecomendadas: resultado.especialidades.map((e) => e.id)
        }
      );
    } catch (erro) {
      console.error('Erro ao gravar pré-triagem com recomendação:', erro.message);
      return res.status(500).json({ error: 'Não foi possível registrar a pré-triagem.' });
    }

    return res.status(201).json({
      message: 'Pré-triagem analisada com sucesso.',
      triagem,
      classificacao: resultado.classificacao || null,
      recomendacao: {
        especialidades: resultado.especialidades,
        justificativa: resultado.justificativa,
        origem: resultado.origem,
        modelo: resultado.modelo
      },
      aviso: resultado.aviso
    });
  } catch (erro) {
    console.error('Erro ao analisar pré-triagem:', erro.message);
    return res.status(500).json({ error: 'Erro ao analisar a pré-triagem.' });
  }
}

// POST /triagem/conversar
//
// Um turno da conversa com a assistente virtual. Recebe o histórico e devolve
// a próxima pergunta. Não grava nada no banco: a gravação acontece quando a
// pessoa conclui, em POST /triagem/analisar.
const LIMITE_MENSAGEM = 600;
const LIMITE_TURNOS = 20;

// POST /triagem/entrevista
//
// Fecha o questionário a partir da conversa. É a ponte que faltava: o chat
// conversa, esta rota traduz a conversa nas respostas das perguntas que
// existem no banco e grava a triagem. A recomendação de especialidade continua
// sendo feita depois por /triagem/analisar.
//
// Regra de ouro: só entra resposta que a conversa deu base. O serviço descarta
// pergunta sem base e pergunta que não existe.
async function fecharTriagemDoChat(req, res) {
  try {
    const idPaciente = req.usuario?.id;

    if (!UUID_REGEX.test(idPaciente || '')) {
      return res.status(401).json({ error: 'Usuário não autenticado corretamente.' });
    }

    const corpo = req.body || {};
    const { historico } = corpo;

    if (!Array.isArray(historico) || historico.length === 0) {
      return res.status(400).json({ error: 'Envie ao menos uma mensagem.' });
    }

    if (historico.length > LIMITE_TURNOS) {
      return res.status(400).json({
        error: `A conversa passou do limite de ${LIMITE_TURNOS} mensagens.`
      });
    }

    const historicoLimpo = [];

    for (const mensagem of historico) {
      if (!mensagem || typeof mensagem.texto !== 'string') {
        return res.status(400).json({ error: 'Mensagem inválida no histórico.' });
      }

      const texto = mensagem.texto.trim();

      if (!texto) {
        return res.status(400).json({ error: 'Não envie mensagem vazia.' });
      }

      if (texto.length > LIMITE_MENSAGEM) {
        return res.status(400).json({
          error: `Cada mensagem deve ter até ${LIMITE_MENSAGEM} caracteres.`
        });
      }

      historicoLimpo.push({
        papel: mensagem.papel === 'assistente' ? 'assistente' : 'paciente',
        texto
      });
    }

    // A descrição é o que fica gravado: só as falas do paciente.
    const descricao = historicoLimpo
      .filter((m) => m.papel === 'paciente')
      .map((m) => m.texto)
      .join(' ')
      .slice(0, LIMITE_DESCRICAO);

    // Todas as categorias ativas (a IA escolhe 1 a 3) ou só as marcadas.
    const idsMarcados = normalizarIdsCategorias(corpo);

    const todasCategorias = await Triagem.getCategorias();
    const categorias = idsMarcados.length > 0
      ? todasCategorias.filter((c) => idsMarcados.includes(c.id))
      : todasCategorias;

    if (categorias.length === 0) {
      return res.status(400).json({ error: 'Nenhum grupo de sintomas disponível.' });
    }

    const perguntas = await Triagem.getPerguntasDeVariasCategorias(
      categorias.map((c) => c.id)
    );

    if (perguntas.length === 0) {
      return res.status(400).json({
        error: 'Não há perguntas cadastradas para os grupos de sintomas.'
      });
    }

    const resultado = await entrevistarTriagem({
      historico: historicoLimpo,
      categorias,
      perguntas
    });

    if (!resultado) {
      return res.status(503).json({
        error: 'Não foi possível montar a triagem a partir da conversa agora. Use o formulário.'
      });
    }

    if (resultado.categorias.length === 0) {
      return res.status(422).json({
        error: 'Não consegui identificar um grupo de sintomas na conversa.',
        detalhe: 'Escolha os grupos manualmente e tente de novo.'
      });
    }

    const idCategoria = resultado.categorias[0].id;

    const perguntasPorId = new Map(perguntas.map((p) => [String(p.id), p]));

    const respostasParaGravar = resultado.respostas
      .filter((r) => perguntasPorId.has(String(r.id_pergunta)))
      .map((r) => ({
        id_pergunta: r.id_pergunta,
        resposta_bool: r.resposta_bool,
        resposta_texto: r.resposta_texto
      }));

    let triagem = null;

    try {
      triagem = await Triagem.salvarTriagem(
        idPaciente,
        idCategoria,
        'Pre_triagem_registrada',
        respostasParaGravar,
        {
          intensidade: resultado.intensidade,
          duracaoDias: resultado.duracaoDias,
          descricao,
          especialidadesRecomendadas: null
        }
      );
    } catch (erro) {
      console.error('Erro ao gravar triagem da conversa:', erro.message);

      // Sem as colunas da IA o INSERT falha. A pré-triagem não pode quebrar
      // por causa disso: avisa que precisa da migration.
      if (erro.code === '42703') {
        return res.status(500).json({
          error: 'O banco ainda não tem as colunas da pré-triagem inteligente. Rode o seed 005.'
        });
      }

      return res.status(500).json({ error: 'Não foi possível registrar a pré-triagem.' });
    }

    // O que ficou em aberto, para a tela poder perguntar.
    const respondidas = new Set(respostasParaGravar.map((r) => String(r.id_pergunta)));

    const pendentes = perguntas
      .filter((p) => resultado.categorias.some((c) => c.id === p.id_categoria))
      .filter((p) => !respondidas.has(String(p.id)))
      .map((p) => ({
        id_pergunta: p.id,
        texto_pergunta: p.texto_pergunta,
        tipo_resposta: p.tipo_resposta,
        id_categoria: p.id_categoria
      }));

    return res.status(201).json({
      message: 'Pré-triagem registrada a partir da conversa.',
      triagem,
      categorias: resultado.categorias.map((c) => ({
        id: c.id,
        nome_categoria: c.nome_categoria
      })),
      respostas: resultado.respostas,
      cobertura: {
        respondidas: respostasParaGravar.length,
        total: resultado.respostas.length + pendentes.length,
        pendentes
      },
      intensidade: resultado.intensidade,
      duracao_dias: resultado.duracaoDias,
      urgente: resultado.urgente,
      aviso:
        'Este registro não é um diagnóstico nem substitui uma avaliação profissional.'
    });
  } catch (erro) {
    console.error('Erro na entrevista de triagem:', erro.message);
    return res.status(500).json({ error: 'Erro ao montar a triagem a partir da conversa.' });
  }
}

async function conversarTriagem(req, res) {
  try {
    const idPaciente = req.usuario?.id;

    if (!UUID_REGEX.test(idPaciente || '')) {
      return res.status(401).json({ error: 'Usuário não autenticado corretamente.' });
    }

    const corpo = req.body || {};
    const { historico, id_categorias: idCategoriasBrutas } = corpo;

    if (!Array.isArray(historico) || historico.length === 0) {
      return res.status(400).json({ error: 'Envie ao menos uma mensagem.' });
    }

    if (historico.length > LIMITE_TURNOS) {
      return res.status(400).json({
        error: `A conversa passou do limite de ${LIMITE_TURNOS} mensagens.`
      });
    }

    const historicoLimpo = [];

    for (const mensagem of historico) {
      if (!mensagem || typeof mensagem.texto !== 'string') {
        return res.status(400).json({ error: 'Mensagem inválida no histórico.' });
      }

      const texto = mensagem.texto.trim();

      if (!texto) {
        return res.status(400).json({ error: 'Não envie mensagem vazia.' });
      }

      if (texto.length > LIMITE_MENSAGEM) {
        return res.status(400).json({
          error: `Cada mensagem deve ter até ${LIMITE_MENSAGEM} caracteres.`
        });
      }

      historicoLimpo.push({
        papel: mensagem.papel === 'assistente' ? 'assistente' : 'paciente',
        texto
      });
    }

    // Nomes dos grupos marcados (opcional) entram no contexto da conversa.
    const idsCategorias = normalizarIdsCategorias(corpo);
    const categorias = [];

    for (const id of idsCategorias.slice(0, LIMITE_CATEGORIAS)) {
      const encontrada = await Triagem.getCategoriaPorId(id);
      if (encontrada) categorias.push(encontrada.nome_categoria);
    }

    const resposta = await conversar({ historico: historicoLimpo, categorias });

    if (!resposta) {
      return res.status(503).json({
        error: 'A assistente virtual está indisponível agora. Use o formulário de pré-triagem.'
      });
    }

    return res.status(200).json({
      mensagem: resposta.mensagem,
      pronto: resposta.pronto,
      urgente: resposta.urgente,
      modelo: resposta.modelo
    });
  } catch (erro) {
    console.error('Erro no chatbot:', erro.message);
    return res.status(500).json({ error: 'Erro ao conversar com a assistente.' });
  }
}

module.exports = { analisar, conversarTriagem, fecharTriagemDoChat };
