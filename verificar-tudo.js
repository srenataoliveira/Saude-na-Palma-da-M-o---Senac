// VERIFICADOR GERAL — um comando, uma resposta.
//
// Sobe o servidor por conta própria, numa porta separada, testa tudo e desliga.
// Você NÃO precisa de outro terminal, NÃO precisa reiniciar nada, NÃO precisa
// parar o npm start.
//
// COMO USAR (na pasta do backend):
//
//   node verificar-tudo.js
//
// Ele responde três perguntas:
//   1. O código novo está instalado nesta pasta?
//   2. Existe um servidor antigo preso na porta 3000?
//   3. A rota /triagem/entrevista funciona de verdade (com IA)?
//
// Gasta 1 chamada de IA (o limite é 20 por 15 minutos).

const fs = require('fs');
const path = require('path');
const net = require('net');

const PASTA = process.cwd();
const PORTA_TESTE = 3457;
const EMAIL = process.env.TESTE_EMAIL || 'teste.desafila@exemplo.com';
const SENHA = process.env.TESTE_SENHA || 'Teste@1234';

const linha = () => console.log('─'.repeat(64));
const titulo = (t) => { console.log(''); linha(); console.log(t); linha(); };

// ── 1. Código instalado ──────────────────────────────────────────────────────
const ARQUIVOS = [
  ['routes/triagemRoutes.js', "post('/entrevista'", 'a rota POST /triagem/entrevista'],
  ['controllers/iaController.js', 'fecharTriagemDoChat', 'a função que fecha a triagem'],
  ['services/iaService.js', 'entrevistarTriagem', 'a tradução da conversa em respostas'],
  ['models/Triagem.js', 'getPerguntasDeVariasCategorias', 'a consulta multidão de perguntas'],
  ['config/ia.js', 'ESQUEMA_RESPOSTA_ENTREVISTA', 'o formato de resposta da entrevista'],
  ['docs/openapi.js', '/triagem/entrevista', 'a documentação']
];

function conferirCodigo() {
  titulo('1. O CÓDIGO NOVO ESTÁ NESTA PASTA?');
  console.log('Pasta: ' + PASTA + '\n');

  let faltando = 0;

  ARQUIVOS.forEach(([arquivo, marca, descricao]) => {
    const caminho = path.join(PASTA, arquivo);

    if (!fs.existsSync(caminho)) {
      console.log(`❌ ${arquivo} — nem existe aqui`);
      faltando += 1;
      return;
    }

    const conteudo = fs.readFileSync(caminho, 'utf8');

    if (conteudo.includes(marca)) {
      console.log(`✅ ${arquivo}`);
    } else {
      console.log(`❌ ${arquivo} — falta ${descricao}`);
      faltando += 1;
    }
  });

  return faltando === 0;
}

// ── 2. Servidor preso na porta 3000 ─────────────────────────────────────────
function testarPorta(porta) {
  return new Promise((resolve) => {
    const soquete = net.connect({ port: porta, host: '127.0.0.1' });
    soquete.setTimeout(1500);
    soquete.on('connect', () => { soquete.destroy(); resolve(true); });
    soquete.on('timeout', () => { soquete.destroy(); resolve(false); });
    soquete.on('error', () => { soquete.destroy(); resolve(false); });
  });
}

async function conferirPorta3000() {
  titulo('2. TEM SERVIDOR ANTIGO PRESO NA PORTA 3000?');

  const ocupada = await testarPorta(3000);

  if (!ocupada) {
    console.log('✅ Porta 3000 livre. Nenhum servidor fantasma.');
    return null;
  }

  console.log('⚠️  Tem um servidor na porta 3000.');

  // Pergunta para ele mesmo se tem a rota nova.
  try {
    const resposta = await fetch('http://127.0.0.1:3000/triagem/diagnostico', {
      signal: AbortSignal.timeout(3000)
    });
    const dados = await resposta.json().catch(() => ({}));

    if (dados && dados.temEntrevista === true) {
      console.log('✅ Esse servidor JÁ TEM a rota nova. Está tudo certo.');
      return dados;
    }

    if (dados && dados.rotas) {
      console.log('❌ Esse servidor está com código ANTIGO (sem /entrevista).');
      console.log('   Ele é de uma execução anterior. Está usando a porta 3000.');
      return dados;
    }

    console.log('   Ele respondeu, mas não tem a rota /diagnostico.');
    console.log('   Isso confirma: é código antigo em execução.');
    return { antigo: true };
  } catch (erro) {
    console.log('   Não consegui falar com ele: ' + erro.message);
    console.log('   Provavelmente é outro programa usando a porta 3000.');
    return { antigo: true };
  }
}

// ── 3. Teste real, com servidor próprio ─────────────────────────────────────
async function testarDeVerdade() {
  titulo('3. A ROTA FUNCIONA DE VERDADE?');

  console.log('Subindo um servidor de teste na porta ' + PORTA_TESTE + '...');
  console.log('(o seu npm start não é tocado)\n');

  // O app lê a porta do ambiente, então o servidor de teste sobe separado.
  process.env.PORT = String(PORTA_TESTE);

  let app;

  try {
    ({ app } = require('./app'));
  } catch (erro) {
    console.log('❌ Não consegui carregar o app.js');
    console.log('   ' + erro.message);
    console.log('');
    console.log('   Isso quase sempre é banco inalcançável ou variável faltando');
    console.log('   no .env. O npm start subiria com o mesmo erro.');
    return null;
  }

  // Espera o servidor aceitar conexões.
  let subiu = false;

  for (let tentativa = 0; tentativa < 20; tentativa += 1) {
    if (await testarPorta(PORTA_TESTE)) { subiu = true; break; }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!subiu) {
    console.log('❌ O servidor de teste não subiu.');
    return null;
  }

  console.log('✅ Servidor de teste no ar.\n');

  const BASE = 'http://127.0.0.1:' + PORTA_TESTE;
  const JSONH = { 'Content-Type': 'application/json' };

  try {
    // Confirma que ESTE processo tem a rota.
    const diag = await fetch(BASE + '/triagem/diagnostico');
    const info = await diag.json();

    console.log('Diagnóstico deste servidor:');
    console.log('   temEntrevista: ' + info.temEntrevista);
    console.log('   rotas: ' + info.rotas.length);

    if (!info.temEntrevista) {
      console.log('\n❌ O arquivo de rotas carregado NÃO tem a entrevista.');
      console.log('   Arquivo: ' + info.arquivoCarregado);
      return null;
    }

    // Login com a conta de teste. Se não existir, cria.
    let login = await fetch(BASE + '/auth/login', {
      method: 'POST',
      headers: JSONH,
      body: JSON.stringify({ email: EMAIL, senha: SENHA })
    });

    if (login.status === 401 || login.status === 404) {
      console.log('\nConta de teste não existe. Criando...');

      const cadastro = await fetch(BASE + '/auth/cadastro', {
        method: 'POST',
        headers: JSONH,
        body: JSON.stringify({
          nome_completo: 'Paciente Teste Desafila',
          cpf: '11122233396',
          email: EMAIL,
          senha: SENHA,
          data_nascimento: '1990-05-10'
        })
      });

      const corpoCadastro = await cadastro.json().catch(() => ({}));

      if (cadastro.status === 201) {
        console.log('✅ Conta criada.');
        login = { status: 201, corpo: corpoCadastro };
      } else {
        console.log('❌ Não consegui criar a conta (HTTP ' + cadastro.status + ')');
        console.log('   ' + (corpoCadastro.error || ''));
        console.log('   Se o CPF já existir, edite o CPF no topo de verificar-tudo.js.');
        return null;
      }
      var corpoLogin = corpoCadastro;
    } else {
      var corpoLogin = await login.json().catch(() => ({}));
    }

    if (!corpoLogin.token) {
      console.log('\n❌ Login falhou. HTTP ' + login.status);
      console.log('   ' + (corpoLogin.error || 'sem detalhe'));
      return null;
    }

    console.log('✅ Login ok: ' + (corpoLogin.paciente?.nome_completo || EMAIL));

    const auth = { ...JSONH, Authorization: 'Bearer ' + corpoLogin.token };

    // A conversa de teste.
    //
    // IMPORTANTE: a última fala é da ASSISTENTE, de propósito. É exatamente
    // assim que o chat real manda o histórico ao concluir (a IA se despede com
    // "já tenho o que preciso"). Uma versão anterior deste teste terminava com
    // o paciente e por isso passava mesmo quando o Gemini recusava a conversa
    // com "Requests ending with a model turn are not supported.".
    const conversa = [
      { papel: 'paciente', texto: 'Estou com dor de cabeça forte.' },
      { papel: 'assistente', texto: 'Há quanto tempo você está sentindo isso?' },
      { papel: 'paciente', texto: 'Faz 3 dias e não passa com analgésico.' },
      { papel: 'assistente', texto: 'De 0 a 10, o quanto incomoda?' },
      { papel: 'paciente', texto: 'A dor é uns 8 de 10 e piora à noite.' },
      { papel: 'assistente', texto: 'Obrigada. Já tenho o que preciso.' }
    ];

    console.log('\nChamando a IA (1 chamada)...');

    const inicio = Date.now();

    const entrevista = await fetch(BASE + '/triagem/entrevista', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ historico: conversa, id_categorias: [] })
    });

    const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
    const dados = await entrevista.json().catch(() => ({}));

    console.log('HTTP ' + entrevista.status + ' em ' + segundos + 's\n');

    if (entrevista.status !== 201) {
      console.log('❌ A rota respondeu com erro:');
      console.log(JSON.stringify(dados, null, 2));
      console.log('');

      if (entrevista.status === 503) {
        console.log('   → A IA não respondeu.');
        console.log('     Abra a janela do servidor (a do reiniciar-servidor.js) e');
        console.log('     veja a linha "Falha na entrevista (tentativa 1):".');
        console.log('     Ela diz o motivo: chave inválida, cota (429) ou formato.');
      } else if (entrevista.status === 500) {
        console.log('   → Erro ao gravar. Se falar de coluna, falta o seed 005.');
      }

      return null;
    }

    // ── Resultado ──
    console.log('O QUE A IA ENTENDEU:\n');

    const categorias = dados.categorias || [];
    console.log('Grupos identificados:');
    categorias.forEach((c) => console.log('   · ' + (c.nome_categoria || c.nome)));
    if (categorias.length === 0) console.log('   (nenhum)');

    const respostas = dados.respostas || [];
    console.log('\nRespostas:');
    respostas.forEach((r) => {
      const bool = r.resposta_bool === true || r.resposta_bool === false;
      const valor = bool ? (r.resposta_bool ? 'SIM' : 'NÃO') : JSON.stringify(r.resposta_texto);
      console.log('   · ' + (r.texto_pergunta || r.id_pergunta) + ' → ' + valor);
    });
    if (respostas.length === 0) console.log('   (nenhuma)');

    const cob = dados.cobertura || {};
    console.log('\nCobertura: ' + cob.respondidas + ' de ' + cob.total + ' perguntas');
    console.log('Duração lida: ' + (dados.duracao_dias ?? '—'));
    console.log('Intensidade lida: ' + (dados.intensidade ?? '—'));
    console.log('Triagem gravada: ' + (dados.triagem?.id ? 'sim' : 'NÃO'));

    return {
      ok: true,
      categorias: categorias.length,
      respostas: respostas.length,
      cobertura: cob,
      gravou: Boolean(dados.triagem?.id)
    };
  } catch (erro) {
    console.log('\n❌ Erro durante o teste: ' + erro.message);
    return null;
  } finally {
    // Desliga o servidor de teste.
    try {
      const { servidor } = require('./app');
      if (servidor && servidor.close) servidor.close();
    } catch { /* já foi */ }
  }
}

// ── 4. POR QUE a IA falhou (quando falha) ───────────────────────────────────
//
// A tela só mostra "não foi possível montar a triagem". O motivo real é o que
// o Google responde. Aqui a função é chamada direto, com a MESMA conversa que
// o chat envia, e o erro cru é impresso e traduzido.
async function diagnosticarIA() {
  titulo('4. POR QUE A IA FALHOU?');

  // O log normal é "IA respondeu com erro HTTP 400 {...}" — sem tradução e no
  // meio de outras linhas. Aqui o detalhe do provedor é capturado à parte.
  const capturado = [];

  const erroOriginal = console.error;

  console.error = (...partes) => {
    capturado.push(partes.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' '));
    erroOriginal(...partes);
  };

  const idCategoria = '11111111-1111-4111-8111-111111111111';

  const historico = [
    { papel: 'paciente', texto: 'Estou com dor de cabeça forte.' },
    { papel: 'assistente', texto: 'Há quanto tempo você sente isso?' },
    { papel: 'paciente', texto: 'Faz 3 dias, uns 8 de 10, e piora quando ando.' },
    { papel: 'assistente', texto: 'Obrigada. Já tenho o que preciso.' }
  ];

  let resultado;

  try {
    const ia = require('./services/iaService');

    resultado = await ia.entrevistarTriagem({
      historico,
      categorias: [{ id: idCategoria, nome_categoria: 'Dor de cabeça e sintomas neurológicos' }],
      perguntas: [
        {
          id: '22222222-2222-4222-8222-222222222221',
          texto_pergunta: 'Você está sentindo dor intensa?',
          tipo_resposta: 'BOOLEAN',
          id_categoria: idCategoria
        }
      ]
    });
  } catch (erro) {
    console.error = erroOriginal;
    console.log('  ❌ Erro ao chamar a IA: ' + erro.message);
    return;
  }

  console.error = erroOriginal;

  console.log('');

  if (resultado) {
    console.log('  ✅ A IA respondeu com a conversa que termina na assistente.');
    console.log('     Respostas: ' + resultado.respostas.length);
    console.log('     Ou seja: o código está certo. Se a tela ainda falhou,');
    console.log('     o servidor que está rodando é outro (veja o item 2).');
    return;
  }

  console.log('  ❌ A IA recusou. Motivo cru do Google (última tentativa):');
  console.log('');

  const detalhe = capturado.filter((l) => l.includes('IA respondeu com erro')).pop()
    || capturado.slice(-1)[0]
    || '(nada capturado)';

  console.log('  ' + detalhe.replace(/\s+/g, ' ').slice(0, 400));
  console.log('');

  const texto = detalhe.toLowerCase();

  if (texto.includes('api key not valid') || texto.includes('api key expired')) {
    console.log('  👉 A CHAVE do Gemini é inválida.');
    console.log('     Gere outra em https://aistudio.google.com/apikey');
    console.log('     e troque GEMINI_API_KEY no .env. Depois: node reiniciar-servidor.js');
  } else if (texto.includes('429') || texto.includes('quota') || texto.includes('rate limit')) {
    console.log('  👉 COTA estourada (limite do plano gratuito).');
    console.log('     Espere alguns minutos ou troque IA_MODELO no .env');
    console.log('     para gemini-2.0-flash.');
  } else if (texto.includes('404') || texto.includes('not found')) {
    console.log('  👉 O MODELO não existe para esta chave.');
    console.log('     No .env, coloque: IA_MODELO=gemini-2.0-flash');
  } else if (texto.includes('ending with a model turn')) {
    console.log('  👉 Voltou o bug do formato. O iaService.js em execução é o ANTIGO.');
    console.log('     Rode: node instalar-entrevista.js e depois node reiniciar-servidor.js');
  } else if (texto.includes('overloaded') || texto.includes('unavailable') || texto.includes('503')) {
    console.log('  👉 O serviço do Google está instável agora. Tente de novo em 1 minuto.');
  } else if (texto.includes('timeout') || texto.includes('abort')) {
    console.log('  👉 A resposta não chegou a tempo. No .env: IA_TIMEOUT_MS=30000');
  } else {
    console.log('  👉 Motivo não reconhecido. Copie a linha acima e me mande.');
  }
}

// ── Principal ───────────────────────────────────────────────────────────────
async function principal() {
  console.log('\nVERIFICADOR DO DESAFILA\n');
  console.log('Um comando. Nada para reiniciar.');

  const codigoOk = conferirCodigo();
  const porta = await conferirPorta3000();
  const teste = await testarDeVerdade();

  if (!teste) {
    await diagnosticarIA();
  }

  titulo('RESUMO');

  console.log('Código instalado: ' + (codigoOk ? '✅ sim' : '❌ não'));
  console.log('Servidor fantasma na 3000: ' +
    (porta === null ? '✅ não' : (porta.temEntrevista ? '✅ não (o que está lá é o novo)' : '⚠️ sim, com código antigo')));
  console.log('Rota funcionando: ' + (teste?.ok ? '✅ sim' : '❌ não'));

  linha();

  if (codigoOk && teste?.ok) {
    console.log('\n✅ TUDO PRONTO. A triagem pelo chat funciona.\n');
    if (porta && !porta.temEntrevista) {
      console.log('Só falta reiniciar o servidor da porta 3000:');
      console.log('   Aperte as TECLAS Ctrl+C na janela do npm start');
      console.log('   Depois rode: npm start');
    }
    process.exitCode = 0;
    return;
  }

  if (!codigoOk) {
    console.log('\n❌ Os arquivos não estão completos nesta pasta.');
    console.log('   Rode primeiro: node instalar-entrevista.js');
    process.exitCode = 1;
    return;
  }

  if (!teste?.ok) {
    console.log('\n❌ O código está certo, mas a rota falhou no teste.');
    console.log('   A mensagem de erro acima diz o motivo.');
    process.exitCode = 1;
  }
}

principal();
