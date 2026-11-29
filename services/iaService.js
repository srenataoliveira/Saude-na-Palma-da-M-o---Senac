// Serviço de IA para a pré-triagem (Desafila).
//
// O QUE ESTE ARQUIVO FAZ
//   1. Monta o prompt com o contexto do paciente E com a lista real de
//      especialidades que existem no banco.
//   2. Chama o provedor de IA (Groq ou OpenAI) com timeout e 1 retry.
//   3. Lê a resposta em JSON e VALIDA contra a tabela de especialidades.
//      Se a IA inventar uma especialidade que não existe, ela é descartada.
//   4. Se qualquer coisa falhar, devolve null — quem chama cai para as regras.
//
// O QUE ESTE ARQUIVO NÃO FAZ
//   - Não decide sozinho: nunca devolve especialidade fora da lista do banco.
//   - Não faz diagnóstico. A palavra "diagnóstico" nunca aparece na saída.

const {
  obterProvedor,
  ESQUEMA_RESPOSTA,
  ESQUEMA_RESPOSTA_CHAT,
  ESQUEMA_RESPOSTA_ENTREVISTA
} = require('../config/ia');

const MAX_TENTATIVAS = 2;
const LIMITE_TEXTO = 500;

function limparTexto(valor, limite = LIMITE_TEXTO) {
  return String(valor || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limite);
}

// Remove acento e caixa alta para comparar nomes ("Clínica Geral" == "clinica geral").
function normalizarNome(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function montarSintomas(respostas, perguntas) {
  if (!Array.isArray(respostas) || respostas.length === 0) return [];

  const perguntaPorId = new Map(
    (perguntas || []).map((p) => [p.id, p])
  );

  const descritos = [];

  respostas.forEach((resposta) => {
    const pergunta = perguntaPorId.get(resposta.id_pergunta);
    if (!pergunta) return;

    const texto = limparTexto(pergunta.texto_pergunta, 200);

    if (typeof resposta.resposta_bool === 'boolean') {
      if (resposta.resposta_bool) descritos.push(texto);
    } else if (resposta.resposta_texto) {
      descritos.push(`${texto} ${limparTexto(resposta.resposta_texto, 100)}`);
    }
  });

  return descritos;
}

function montarPrompt({ categoria, categorias, sintomas, descricao, intensidade, duracaoDias, especialidades }) {
  const lista = especialidades
    .map((e) => {
      // A marca de agenda vem do controller. Especialidade sem marca (ou sem
      // a informação) é tratada como "tem agenda", para não penalizar quem
      // chamar a função sem passar o campo.
      const semAgenda = e.temAgenda === false;
      return `- ${e.nome} (id: ${e.id})${semAgenda ? ' — sem horário livre no momento' : ' — com agenda'}`;
    })
    .join('\n');

  const linhas = [];

  linhas.push('Você é um assistente de pré-triagem de uma clínica no Brasil.');
  linhas.push('Sua tarefa é sugerir QUAL ESPECIALIDADE médica o paciente deve procurar.');
  linhas.push('');
  linhas.push('REGRAS OBRIGATÓRIAS:');
  linhas.push('1. Escolha entre 1 e 3 especialidades, SOMENTE da lista abaixo.');
  linhas.push('2. Use exatamente o nome e o id como aparecem na lista.');
  linhas.push('3. Nunca invente especialidade que não esteja na lista.');
  linhas.push('4. Não dê diagnóstico, não cite doenças e não prescreva nada.');
  linhas.push('5. Responda SOMENTE com JSON válido, sem texto antes ou depois.');
  linhas.push('6. Prefira especialidades marcadas "com agenda" — são as que têm horário livre para o paciente. Só sugira uma "sem horário livre" se for a única opção clinicamente adequada, e diga isso na justificativa.');
  linhas.push('');
  linhas.push('ESPECIALIDADES DISPONÍVEIS:');
  linhas.push(lista);
  linhas.push('');
  linhas.push('DADOS DO PACIENTE:');

  // O paciente pode marcar mais de um grupo de sintomas. A IA precisa ver todos
  // para não ignorar um deles na recomendação. Aceitamos as duas formas de
  // chamada: "categoria" (texto único, formato antigo) e "categorias" (lista).
  const listaCategorias = Array.isArray(categorias)
    ? categorias.filter(Boolean)
    : (categoria ? [categoria] : []);

  if (listaCategorias.length === 1) {
    linhas.push(`- Categoria relatada: ${limparTexto(listaCategorias[0], 120)}`);
  } else if (listaCategorias.length > 1) {
    linhas.push(`- Categorias relatadas: ${listaCategorias.map((c) => limparTexto(c, 120)).join('; ')}`);
  }
  if (sintomas.length) linhas.push(`- Sintomas marcados: ${sintomas.join('; ')}`);
  if (descricao) linhas.push(`- Descrição do paciente: ${limparTexto(descricao)}`);
  if (intensidade !== null && intensidade !== undefined) {
    linhas.push(`- Intensidade informada: ${intensidade} de 10`);
  }
  if (duracaoDias !== null && duracaoDias !== undefined) {
    linhas.push(`- Duração: ${duracaoDias} dia(s)`);
  }
  linhas.push('');
  linhas.push('FORMATO DA RESPOSTA (JSON):');
  linhas.push('{"especialidades":[{"id":"<id da lista>","nome":"<nome da lista>","confianca":0.0}],"justificativa":"<1 frase curta>"}');

  return linhas.join('\n');
}

const INSTRUCAO_SISTEMA =
  'Você responde apenas com JSON válido. Nunca dá diagnóstico médico.';

// Google Gemini: endpoint, header e corpo são DIFERENTES do padrão OpenAI.
//   header:  x-goog-api-key
//   corpo:   { contents: [{ parts: [{ text }] }], generationConfig: {...} }
//   resposta: candidates[0].content.parts[0].text
function requisicaoGemini(prompt, config, opcoes = {}) {
  const {
    historico = [],
    instrucao = INSTRUCAO_SISTEMA,
    json = true,
    temperatura = 0.2,
    maxTokens = 500,
    esquema = ESQUEMA_RESPOSTA
  } = opcoes;

  // No modo conversa cada turno é um item de "contents": o paciente é "user"
  // e a assistente é "model". No modo análise é uma mensagem só.
  const contents = historico.length > 0
    ? historico.map((m) => ({
        role: m.papel === 'assistente' ? 'model' : 'user',
        parts: [{ text: m.texto }]
      }))
    : [{ role: 'user', parts: [{ text: prompt }] }];

  return {
    url: config.url,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.chave
    },
    corpo: {
      systemInstruction: { parts: [{ text: instrucao }] },
      contents,
      generationConfig: {
        temperature: temperatura,
        maxOutputTokens: maxTokens,
        ...(json
          ? { responseMimeType: 'application/json', responseSchema: esquema }
          : {})
      }
    },
    extrair: (dados) =>
      dados?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || ''
  };
}

// Groq e OpenAI: mesmo formato entre si (chat/completions).
function requisicaoOpenAI(prompt, config, opcoes = {}) {
  const {
    historico = [],
    instrucao = INSTRUCAO_SISTEMA,
    json = true,
    temperatura = 0.2,
    maxTokens = 400
  } = opcoes;

  const messages = [{ role: 'system', content: instrucao }];

  if (historico.length > 0) {
    for (const m of historico) {
      messages.push({
        role: m.papel === 'assistente' ? 'assistant' : 'user',
        content: m.texto
      });
    }
  } else {
    messages.push({ role: 'user', content: prompt });
  }

  return {
    url: config.url,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.chave}`
    },
    corpo: {
      model: config.modelo,
      temperature: temperatura,
      max_tokens: maxTokens,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      messages
    },
    extrair: (dados) => dados?.choices?.[0]?.message?.content || ''
  };
}

async function chamarProvedor(prompt, config, opcoes = {}) {
  const controlador = new AbortController();
  // Conversa pode ter respostas mais longas que a análise; o timeout acompanha.
  const timeout = setTimeout(
    () => controlador.abort(),
    opcoes.timeoutMs || config.timeoutMs
  );

  const montar =
    config.formato === 'gemini' ? requisicaoGemini : requisicaoOpenAI;
  const { url, headers, corpo, extrair } = montar(prompt, config, opcoes);

  try {
    const resposta = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(corpo),
      signal: controlador.signal
    });

    if (!resposta.ok) {
      const detalhe = await resposta.text().catch(() => '');
      // Log sem a chave e sem o prompt completo.
      console.error('IA respondeu com erro HTTP', resposta.status, detalhe.slice(0, 200));
      throw new Error(`Provedor de IA respondeu ${resposta.status}`);
    }

    const dados = await resposta.json();
    return extrair(dados);
  } finally {
    clearTimeout(timeout);
  }
}

// A IA pode devolver o JSON dentro de ```json ... ```. Isso limpa.
function extrairJson(texto) {
  if (!texto) return null;

  const semCerca = String(texto)
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const inicio = semCerca.indexOf('{');
  const fim = semCerca.lastIndexOf('}');
  if (inicio === -1 || fim === -1 || fim <= inicio) return null;

  try {
    return JSON.parse(semCerca.slice(inicio, fim + 1));
  } catch (erro) {
    return null;
  }
}

// ETAPA CRÍTICA: a IA pode inventar. Aqui só passa o que existe no banco.
function validarRecomendacoes(bruto, especialidades) {
  const lista = Array.isArray(bruto?.especialidades) ? bruto.especialidades : [];

  const porId = new Map(especialidades.map((e) => [String(e.id), e]));
  const porNome = new Map(especialidades.map((e) => [normalizarNome(e.nome), e]));

  const vistas = new Set();
  const validas = [];

  for (const item of lista) {
    if (!item) continue;

    const encontrada =
      (item.id && porId.get(String(item.id))) ||
      (item.nome && porNome.get(normalizarNome(item.nome)));

    if (!encontrada) {
      console.warn('IA sugeriu especialidade inexistente e ela foi descartada:', item.nome || item.id);
      continue;
    }

    if (vistas.has(encontrada.id)) continue;
    vistas.add(encontrada.id);

    const confianca = Number(item.confianca);
    validas.push({
      id: encontrada.id,
      nome: encontrada.nome,   // nome sempre o do banco, não o que a IA escreveu
      confianca: Number.isFinite(confianca) ? Math.min(Math.max(confianca, 0), 1) : null
    });

    if (validas.length === 3) break;
  }

  return validas;
}

/**
 * Analisa a pré-triagem e recomenda especialidades.
 *
 * @returns {Promise<null | {especialidades, justificativa, modelo, origem, aviso}>}
 *          null quando a IA não está configurada ou falhou — quem chama usa as regras.
 */
async function analisarSintomas({ categoria, categorias, perguntas, respostas, especialidades, descricao, intensidade, duracaoDias }) {
  // Compatibilidade: chamadas antigas mandam "categoria" (texto único).
  // As novas mandam "categorias" (lista). Normalizamos aqui para o prompt.
  const listaCategorias = Array.isArray(categorias)
    ? categorias.filter(Boolean)
    : (categoria ? [categoria] : []);

  let config;

  try {
    config = obterProvedor();
  } catch (erro) {
    console.warn('Serviço de IA indisponível:', erro.message);
    return null;
  }

  const disponiveis = (especialidades || []).filter((e) => e && e.status !== false);

  if (disponiveis.length === 0) {
    console.warn('Nenhuma especialidade ativa no banco — a IA não tem entre o que escolher.');
    return null;
  }

  const sintomas = montarSintomas(respostas, perguntas);

  const prompt = montarPrompt({
    categorias: listaCategorias,
    sintomas,
    descricao,
    intensidade,
    duracaoDias,
    especialidades: disponiveis
  });

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa += 1) {
    try {
      const bruto = await chamarProvedor(prompt, config);
      const json = extrairJson(bruto);

      if (!json) {
        console.warn(`IA devolveu resposta não interpretável (tentativa ${tentativa}).`);
        continue;
      }

      const recomendadas = validarRecomendacoes(json, disponiveis);

      if (recomendadas.length === 0) {
        console.warn('IA não sugeriu nenhuma especialidade válida.');
        continue;
      }

      return {
        especialidades: recomendadas,
        justificativa: limparTexto(json.justificativa, 240),
        modelo: config.modelo,
        origem: 'ia',
        aviso: 'Recomendação gerada por inteligência artificial como orientação inicial. Não é diagnóstico e não substitui avaliação médica.'
      };
    } catch (erro) {
      console.error(`Falha ao consultar a IA (tentativa ${tentativa}):`, erro.message);
    }
  }

  return null;
}

// Deixa o histórico em turnos alternados. Falas repetidas do mesmo lado são
// juntadas.
//
// O Gemini tem DUAS exigências de formato na conversa:
//   1. o primeiro item de "contents" precisa ser do paciente;
//   2. o último também. Se a conversa termina com uma fala da assistente, ele
//      responde 400 "Requests ending with a model turn are not supported." —
//      era exatamente o que acontecia ao concluir a triagem, porque a última
//      mensagem do chat é sempre "a assistente já tem o que precisa".
//
// Em vez de jogar fora a última fala da IA (que às vezes tem informação útil,
// como a orientação de urgência), ela é reaproveitada como CONTEXTO para o
// paciente: vira uma fala do paciente do tipo "respondendo à pergunta anterior".
// Assim a conversa termina em "user" sem perder nada do que foi dito.
function normalizarConversa(mensagens) {
  const saida = [];

  for (const mensagem of mensagens) {
    const ultima = saida[saida.length - 1];

    if (ultima && ultima.papel === mensagem.papel) {
      ultima.texto = `${ultima.texto} ${mensagem.texto}`.trim();
      continue;
    }

    saida.push({ ...mensagem });
  }

  // 1) A conversa precisa começar pelo paciente.
  while (saida.length > 0 && saida[0].papel === 'assistente') {
    saida.shift();
  }

  // 2) ... e precisa terminar pelo paciente, mantendo a alternância.
  //    Se a última é da assistente, ela sai da lista e o que ela disse vira
  //    contexto dentro de uma fala do paciente. Se a fala anterior já era do
  //    paciente, o texto entra nela — senão ficariam duas seguidas, e o Gemini
  //    também recusa turnos que não alternam.
  if (saida.length > 0 && saida[saida.length - 1].papel === 'assistente') {
    const ultimaDaAssistente = saida.pop().texto;

    // Sobrou só a fala da assistente: não há conversa para analisar.
    if (saida.length === 0) {
      return [];
    }

    const contexto =
      `(respondendo à sua última mensagem: "${ultimaDaAssistente}") ` +
      'Encerrei o relato.';

    const anterior = saida[saida.length - 1];

    if (anterior.papel === 'paciente') {
      anterior.texto = `${anterior.texto} ${contexto}`.trim();
    } else {
      saida.push({ papel: 'paciente', texto: contexto });
    }
  }

  return saida;
}

// ═══════════════════════════════════════════════════════════════════════════
// CHATBOT CONVERSACIONAL
//
// Diferença em relação a analisarSintomas: aqui a IA conversa. Ela recebe o
// histórico e devolve a próxima pergunta. Quando já tem informação suficiente,
// avisa que pode concluir (pronto: true) — e a tela oferece o botão de
// encerrar, que chama a rota de análise de sempre.
// ═══════════════════════════════════════════════════════════════════════════

const INSTRUCAO_CHAT = [
  'Você é a assistente virtual de pré-triagem do Desafila, uma clínica no Brasil.',
  'Converse em português do Brasil, com linguagem simples, acolhedora e direta.',
  '',
  'REGRAS OBRIGATÓRIAS:',
  '1. Faça UMA pergunta por vez. Nunca duas.',
  '2. Perguntas curtas: no máximo 25 palavras.',
  '3. Você precisa descobrir: o que a pessoa sente, há quantos dias, qual a',
  '   intensidade de 0 a 10, e se há algum sinal de alerta.',
  '4. Depois de cobrir esses pontos (ou no máximo 5 perguntas), marque',
  '   "pronto": true e ofereça a conclusão.',
  '5. NUNCA dê diagnóstico, nunca cite doenças, nunca receite nada, nunca',
  '   diga qual é o problema da pessoa.',
  '6. Se a pessoa relatar dor no peito, falta de ar intensa, desmaio,',
  '   sangramento forte ou ideia de se machucar, oriente procurar atendimento',
  '   de urgência imediatamente e marque "urgente": true.',
  '7. Responda SOMENTE com JSON válido, sem texto antes ou depois.'
].join('\n');

function montarPromptChat({ categorias }) {
  const linhas = [];

  linhas.push('FORMATO DA RESPOSTA (JSON):');
  linhas.push('{"mensagem":"<sua próxima fala>","pronto":false,"urgente":false}');
  linhas.push('');
  if (categorias.length > 0) {
    linhas.push(`Grupos de sintomas que a pessoa já marcou: ${categorias.join('; ')}`);
  } else {
    linhas.push('A pessoa ainda não marcou nenhum grupo de sintomas.');
  }
  linhas.push('Comece cumprimentando e fazendo a primeira pergunta.');

  return linhas.join('\n');
}

/**
 * Conduz um turno da conversa.
 *
 * @returns {Promise<null | {mensagem, pronto, urgente, modelo}>}
 *          null quando a IA não está configurada ou falhou.
 */
async function conversar({ historico, categorias }) {
  let config;

  try {
    config = obterProvedor();
  } catch (erro) {
    console.warn('Chatbot indisponível:', erro.message);
    return null;
  }

  const listaCategorias = Array.isArray(categorias) ? categorias.filter(Boolean) : [];

  const prompt = montarPromptChat({ categorias: listaCategorias });

  // O histórico que chega da tela já contém a nova mensagem da pessoa.
  const mensagens = historico
    .filter((m) => m && typeof m.texto === 'string')
    .map((m) => ({
      papel: m.papel === 'assistente' ? 'assistente' : 'paciente',
      texto: limparTexto(m.texto, 600)
    }));

  // A tela abre com uma saudação fixa da assistente (para não gastar chamada).
  // Quando a pessoa responde, chegam DUAS falas da assistente seguidas — e o
  // Gemini recusa isso com 400. Aqui a conversa é normalizada para alternar
  // paciente / assistente / paciente.
  const normalizado = normalizarConversa(mensagens)
    .slice(-20); // teto de segurança: conversa longa não estoura o contexto

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa += 1) {
    try {
      // Mesmo cuidado do chat: com histórico o "prompt" é descartado pelo
      // provedor, então o contexto dos grupos marcados vai na instrução.
      const instrucaoCompleta = `${INSTRUCAO_CHAT}\n\n${prompt}`;

      const bruto = await chamarProvedor(prompt, config, {
        historico: normalizado,
        instrucao: instrucaoCompleta,
        json: true,
        esquema: ESQUEMA_RESPOSTA_CHAT,  // formato da conversa, não o da análise
        temperatura: 0.5,  // um pouco mais solta: conversa, não análise
        maxTokens: 250,
        timeoutMs: 20000
      });

      const json = extrairJson(bruto);

      if (!json || typeof json.mensagem !== 'string' || !json.mensagem.trim()) {
        console.warn(`Chatbot devolveu resposta inválida (tentativa ${tentativa}).`);
        continue;
      }

      return {
        mensagem: limparTexto(json.mensagem, 400),
        pronto: json.pronto === true,
        urgente: json.urgente === true,
        modelo: config.modelo
      };
    } catch (erro) {
      console.error(`Falha no chatbot (tentativa ${tentativa}):`, erro.message);
    }
  }

  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// ENTREVISTA — a conversa responde o questionário de triagem
//
// O chat conversa; esta etapa TRADUZ a conversa em respostas das perguntas que
// existem no banco. É o que permite a triagem acontecer sem o paciente
// preencher o formulário.
//
// Regra de ouro: só responde o que a conversa deu base. Pergunta sem base fica
// de fora — resposta inventada em sintoma é pior que pergunta em branco.
// ═══════════════════════════════════════════════════════════════════════════

const INSTRUCAO_ENTREVISTA = [
  'Você organiza o relato de um paciente nas perguntas de uma pré-triagem.',
  'Você NÃO dá diagnóstico, NÃO cita doenças e NÃO recomenda tratamento.',
  '',
  'REGRAS OBRIGATÓRIAS:',
  '1. Escolha de 1 a 3 grupos de sintomas, SOMENTE entre os nomes da lista',
  '   enviada. Copie o nome exatamente como está escrito.',
  '2. Responda uma pergunta apenas quando a conversa der base para isso.',
  '3. Sem base suficiente: OMITA a pergunta. Nunca chute.',
  '4. Use resposta_bool somente quando a pessoa afirmou ou negou claramente.',
  '5. Use resposta_texto curto (até 200 caracteres) para perguntas dissertativas.',
  '6. Preencha duracao_dias apenas se a conversa disser quantos dias.',
  '7. Preencha intensidade apenas se a pessoa citar uma nota de 0 a 10.',
  '8. Marque urgente como true se houver dor no peito, falta de ar intensa,',
  '   desmaio, sangramento forte ou ideia de se machucar.',
  '9. Responda SOMENTE com JSON válido, sem texto antes ou depois.'
].join('\n');

function montarPromptEntrevista({ categorias, perguntas }) {
  const linhas = [];

  linhas.push('GRUPOS DE SINTOMAS DISPONÍVEIS (escolha 1 a 3):');
  (categorias || []).forEach((c) => linhas.push(`- ${c.nome_categoria}`));
  linhas.push('');

  linhas.push('PERGUNTAS DE PRÉ-TRIAGEM (use o texto para achar a resposta na conversa):');

  const porCategoria = new Map();

  (perguntas || []).forEach((p) => {
    const nome = p.nome_categoria || 'Geral';
    if (!porCategoria.has(nome)) porCategoria.set(nome, []);
    porCategoria.get(nome).push(p);
  });

  porCategoria.forEach((lista, nome) => {
    linhas.push(`[${nome}]`);
    lista.forEach((p) => {
      const tipo = p.tipo_resposta === 'TEXT' ? 'texto' : 'sim/não';
      linhas.push(`  id: ${p.id} | ${tipo} | ${limparTexto(p.texto_pergunta, 160)}`);
    });
  });

  linhas.push('');
  linhas.push('FORMATO DA RESPOSTA (JSON):');
  linhas.push(JSON.stringify({
    categorias: ['<nome exato da lista>'],
    respostas: [
      { id_pergunta: '<id da lista>', resposta_bool: true },
      { id_pergunta: '<id da lista>', resposta_texto: '<até 200 caracteres>' }
    ],
    duracao_dias: 0,
    intensidade: 0,
    urgente: false
  }));

  return linhas.join('\n');
}

// Descarta o que a IA inventou: pergunta inexistente, categoria inexistente,
// valor fora da faixa, resposta dos dois tipos ao mesmo tempo.
function validarEntrevista(bruto, { categorias, perguntas }) {
  const idsValidos = new Set((perguntas || []).map((p) => String(p.id)));
  const nomesValidos = new Map();

  (categorias || []).forEach((c) => {
    nomesValidos.set(normalizarNome(c.nome_categoria), c);
  });

  const categoriasEscolhidas = [];
  const vistas = new Set();

  const brutoCategorias = Array.isArray(bruto?.categorias) ? bruto.categorias : [];

  for (const nome of brutoCategorias) {
    const encontrada = nomesValidos.get(normalizarNome(nome));
    if (!encontrada) {
      console.warn('Entrevista sugeriu grupo inexistente e ele foi descartado:', nome);
      continue;
    }
    if (vistas.has(encontrada.id)) continue;
    vistas.add(encontrada.id);
    categoriasEscolhidas.push(encontrada);
    if (categoriasEscolhidas.length === 3) break;
  }

  const porId = new Map((perguntas || []).map((p) => [String(p.id), p]));
  const respondidas = new Set();
  const respostas = [];

  const brutoRespostas = Array.isArray(bruto?.respostas) ? bruto.respostas : [];

  for (const item of brutoRespostas) {
    if (!item || !item.id_pergunta) continue;

    const pergunta = porId.get(String(item.id_pergunta));

    if (!pergunta) {
      console.warn('Entrevista respondeu pergunta que não existe e foi descartada:', item.id_pergunta);
      continue;
    }

    if (respondidas.has(pergunta.id)) continue;

    const temBool = item.resposta_bool === true || item.resposta_bool === false;
    const temTexto = typeof item.resposta_texto === 'string' && item.resposta_texto.trim();

    // Nunca os dois: o banco tem CHECK de exclusividade.
    if (temBool && temTexto) {
      console.warn('Resposta veio com sim/não e texto ao mesmo tempo; ficou só o sim/não:', pergunta.id);
    }

    const registro = {
      id_pergunta: pergunta.id,
      texto_pergunta: pergunta.texto_pergunta,
      tipo_resposta: pergunta.tipo_resposta
    };

    if (temBool) {
      registro.resposta_bool = item.resposta_bool;
      registro.resposta_texto = null;
    } else if (temTexto) {
      registro.resposta_bool = null;
      registro.resposta_texto = limparTexto(item.resposta_texto, 200);
    } else {
      continue; // resposta vazia não entra
    }

    respondidas.add(pergunta.id);
    respostas.push(registro);
  }

  const duracao = Number(bruto?.duracao_dias);
  const intensidade = Number(bruto?.intensidade);

  return {
    categorias: categoriasEscolhidas,
    respostas,
    duracaoDias:
      Number.isInteger(duracao) && duracao >= 0 && duracao <= 365 ? duracao : null,
    intensidade:
      Number.isInteger(intensidade) && intensidade >= 0 && intensidade <= 10 ? intensidade : null,
    urgente: bruto?.urgente === true
  };
}

/**
 * Traduz a conversa nas respostas do questionário de pré-triagem.
 *
 * @returns {Promise<null | {categorias, respostas, duracaoDias, intensidade, urgente}>}
 *          null quando a IA não está configurada ou falhou.
 */
async function entrevistarTriagem({ historico, categorias, perguntas }) {
  let config;

  try {
    config = obterProvedor();
  } catch (erro) {
    console.warn('Entrevista indisponível:', erro.message);
    return null;
  }

  if (!Array.isArray(perguntas) || perguntas.length === 0) {
    console.warn('Entrevista sem perguntas para analisar.');
    return null;
  }

  const mensagens = normalizarConversa(
    (historico || [])
      .filter((m) => m && typeof m.texto === 'string')
      .map((m) => ({
        papel: m.papel === 'assistente' ? 'assistente' : 'paciente',
        texto: limparTexto(m.texto, 600)
      }))
  ).slice(-20);

  if (mensagens.length === 0) {
    console.warn('Entrevista sem falas do paciente.');
    return null;
  }

  const prompt = montarPromptEntrevista({ categorias, perguntas });

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa += 1) {
    try {
      // Com histórico, o provedor envia só as falas: a lista de perguntas
      // precisa ir junto da instrução do sistema, senão a IA não sabe o que
      // responder (e devolve lixo).
      const instrucaoCompleta = `${INSTRUCAO_ENTREVISTA}\n\n${prompt}`;

      const bruto = await chamarProvedor(prompt, config, {
        historico: mensagens,
        instrucao: instrucaoCompleta,
        json: true,
        esquema: ESQUEMA_RESPOSTA_ENTREVISTA,
        temperatura: 0.2,
        maxTokens: 900,
        timeoutMs: 25000
      });

      const json = extrairJson(bruto);

      if (!json) {
        console.warn(`Entrevista devolveu resposta não interpretável (tentativa ${tentativa}).`);
        continue;
      }

      return validarEntrevista(json, { categorias, perguntas });
    } catch (erro) {
      console.error(`Falha na entrevista (tentativa ${tentativa}):`, erro.message);
    }
  }

  return null;
}

module.exports = {
  conversar,
  analisarSintomas,
  // exportadas para teste
  montarPrompt,
  montarPromptChat,
  normalizarConversa,
  montarPromptEntrevista,
  validarEntrevista,
  entrevistarTriagem,
  montarSintomas,
  validarRecomendacoes,
  extrairJson,
  normalizarNome
};
