// Cria um paciente de teste (se ainda não existir) e testa a rota nova do chat.
// Não pede token, não pede senha: usa uma conta de teste que ele mesmo cria.
//
// COMO USAR (na pasta do backend, com "npm start" rodando em outra janela):
//
//   node criar-paciente-e-testar.js
//
// O que acontece no seu banco:
//   - cria UM paciente de teste com o e-mail abaixo, se ele não existir
//   - não mexe em nenhum outro dado
//
// Para apagar depois (SQL, no painel do banco):
//   DELETE FROM respostas_questionario WHERE id_historico_triagem IN
//     (SELECT id FROM historico_triagem_paciente WHERE id_paciente =
//       (SELECT id FROM pacientes WHERE email = 'teste.desafila@exemplo.com'));
//   DELETE FROM historico_triagem_paciente WHERE id_paciente =
//       (SELECT id FROM pacientes WHERE email = 'teste.desafila@exemplo.com');
//   DELETE FROM pacientes WHERE email = 'teste.desafila@exemplo.com';
//
// ⚠️ Cada execução gasta de 1 a 2 chamadas de IA. O limite é 20 por 15 min.

const BASE = process.env.API_URL || 'http://localhost:3000';

// Conta de teste. Pode trocar o e-mail se já existir outra conta sua.
const TESTE = {
  nome_completo: 'Paciente Teste Desafila',
  cpf: '11122233396',
  email: 'teste.desafila@exemplo.com',
  senha: 'Teste@1234',
  data_nascimento: '1990-05-10'
};

const CONVERSA = [
  { papel: 'paciente', texto: 'Estou com dor de cabeça forte.' },
  { papel: 'paciente', texto: 'Faz 3 dias e não passa com analgésico.' },
  { papel: 'paciente', texto: 'A dor é uns 8 de 10 e piora à noite.' }
];

function titulo(texto) {
  console.log('\n' + '─'.repeat(62));
  console.log(texto);
  console.log('─'.repeat(62));
}

async function chamar(caminho, opcoes = {}) {
  const resposta = await fetch(BASE + caminho, opcoes);
  const texto = await resposta.text();

  let corpo;
  try {
    corpo = JSON.parse(texto);
  } catch {
    corpo = texto;
  }

  return { status: resposta.status, corpo };
}

const JSON_HEADER = { 'Content-Type': 'application/json' };

async function garantirConta() {
  titulo('1. CONTA DE TESTE');

  console.log('Tentando criar:', TESTE.email);

  const cadastro = await chamar('/auth/cadastro', {
    method: 'POST',
    headers: JSON_HEADER,
    body: JSON.stringify(TESTE)
  });

  if (cadastro.status === 201 || cadastro.status === 200) {
    console.log('✅ Conta criada.');
    return true;
  }

  if (cadastro.status === 409) {
    console.log('ℹ️  A conta já existe. Vou tentar entrar com a senha do script.');
    return true;
  }

  console.log('❌ Não consegui criar a conta. HTTP', cadastro.status);
  console.log(JSON.stringify(cadastro.corpo, null, 2));
  console.log('\nPistas:');
  console.log('  400 → CPF ou data inválidos, ou e-mail já usado com outro CPF.');
  console.log('  429 → muitas tentativas. Espere alguns minutos.');
  console.log('  Se o CPF já existir, troque o CPF e o e-mail no topo deste arquivo.');
  return false;
}

async function entrar() {
  const login = await chamar('/auth/login', {
    method: 'POST',
    headers: JSON_HEADER,
    body: JSON.stringify({ email: TESTE.email, senha: TESTE.senha })
  });

  if (login.status === 200) {
    console.log('✅ Login ok:', login.corpo.paciente?.nome_completo || TESTE.email);
    return login.corpo.token;
  }

  console.log('❌ Login falhou com HTTP', login.status);
  console.log(JSON.stringify(login.corpo, null, 2));

  if (login.status === 401) {
    console.log('\nA conta existe, mas com OUTRA senha (você criou antes por outro caminho?).');
    console.log('Duas saídas:');
    console.log('  a) troque o e-mail no topo deste arquivo por um novo e rode de novo');
    console.log('  b) entre no seu banco e apague a conta ' + TESTE.email);
  }

  return null;
}

async function testarEntrevista(auth) {
  titulo('2. ENTREVISTA — POST /triagem/entrevista');

  console.log('Conversa enviada:');
  CONVERSA.forEach((m) => console.log('   paciente:', m.texto));
  console.log('\nChamando a IA...');

  const resp = await chamar('/triagem/entrevista', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ historico: CONVERSA, id_categorias: [] })
  });

  console.log('\nHTTP', resp.status);

  if (resp.status !== 201) {
    console.log('❌ Resposta crua:\n');
    console.log(JSON.stringify(resp.corpo, null, 2));
    console.log('\nDiagnóstico:');
    console.log('  404 → rota não registrada. Reinicie: Ctrl+C e "npm start".');
    console.log('  500 → provável falta do seed 005. Rode: node verificar-seed-005.js');
    console.log('  503 → a IA não respondeu (chave, cota ou provedor).');
    console.log('  429 → limite de 20 chamadas por 15 minutos.');
    return null;
  }

  return resp.corpo;
}

function mostrarResultado(dados) {
  titulo('3. O QUE A IA ENTENDEU');

  const categorias = Array.isArray(dados.categorias) ? dados.categorias : [];
  console.log('Grupos identificados:');
  categorias.forEach((c) => {
    const nome = typeof c === 'string' ? c : (c.nome_categoria || c.nome);
    const id = typeof c === 'string' ? '(sem id)' : c.id;
    console.log(`   · ${nome}   [${id}]`);
  });
  if (categorias.length === 0) console.log('   (nenhum)');

  const respostas = Array.isArray(dados.respostas) ? dados.respostas : [];
  console.log('\nRespostas preenchidas:');

  respostas.forEach((r) => {
    const ehBool = r.resposta_bool === true || r.resposta_bool === false;
    const valor = ehBool ? (r.resposta_bool ? 'SIM' : 'NÃO') : JSON.stringify(r.resposta_texto);
    console.log(`   · ${r.texto_pergunta || r.id_pergunta} → ${valor}`);
  });
  if (respostas.length === 0) console.log('   (nenhuma)');

  const cobertura = dados.cobertura || {};
  if (cobertura.total !== undefined) {
    console.log(`\nCobertura: ${cobertura.respondidas} de ${cobertura.total} perguntas`);
    const pendentes = cobertura.pendentes || [];
    if (pendentes.length > 0) {
      console.log('Em aberto (esperado — a conversa não cobre tudo):');
      pendentes.forEach((p) => console.log('   ·', p.texto_pergunta || p.id_pergunta));
    }
  }

  console.log('\nDuração lida:', dados.duracao_dias ?? '(não identificada)');
  console.log('Intensidade lida:', dados.intensidade ?? '(não identificada)');
  console.log('Triagem gravada:', dados.triagem?.id || '(sem id)  ⚠️');
  console.log('Aviso:', dados.aviso || '(sem aviso)');

  titulo('4. CHECAGEM DA GRAVAÇÃO');

  const problemas = [];

  respostas.forEach((r) => {
    if (!r.id_pergunta) {
      problemas.push('resposta sem id_pergunta');
      return;
    }

    const ehBool = r.resposta_bool === true || r.resposta_bool === false;
    const temTexto = typeof r.resposta_texto === 'string' && r.resposta_texto.length > 0;

    if (ehBool && temTexto) {
      problemas.push(`${r.id_pergunta}: veio sim/não E texto ao mesmo tempo`);
    }

    if (!ehBool && !temTexto) {
      problemas.push(`${r.id_pergunta}: não veio resposta nenhuma`);
    }

    if (temTexto && r.tipo_resposta === 'BOOLEAN') {
      problemas.push(`${r.id_pergunta}: pergunta é sim/não, mas veio TEXTO`);
    }
  });

  if (!dados.triagem?.id) problemas.push('a triagem não foi gravada (sem id de retorno)');

  if (problemas.length === 0) {
    console.log('✅ Formato correto. O front consegue consumir isso.');
    console.log('✅ A triagem foi gravada de verdade.');
  } else {
    console.log('⚠️  Pontos de atenção:');
    problemas.forEach((p) => console.log('   ·', p));
  }

  return problemas;
}

async function main() {
  console.log('Servidor:', BASE);
  console.log('Conta de teste:', TESTE.email);

  const criou = await garantirConta();
  if (!criou) {
    process.exitCode = 1;
    return;
  }

  const token = await entrar();
  if (!token) {
    process.exitCode = 1;
    return;
  }

  const auth = { ...JSON_HEADER, Authorization: 'Bearer ' + token };

  const categorias = await chamar('/triagem/categorias', { headers: auth });
  if (categorias.status === 200 && Array.isArray(categorias.corpo)) {
    console.log('\nGrupos de sintomas no banco:', categorias.corpo.length);
    categorias.corpo.forEach((c) => console.log('   ·', c.nome_categoria));
  }

  const dados = await testarEntrevista(auth);
  if (!dados) {
    process.exitCode = 1;
    return;
  }

  const problemas = mostrarResultado(dados);

  titulo('RESUMO');
  console.log('Entrevista: HTTP 201 ✅');
  console.log('Respostas preenchidas:', Array.isArray(dados.respostas) ? dados.respostas.length : 0);
  console.log('Grupos:', Array.isArray(dados.categorias) ? dados.categorias.length : 0);
  console.log('Problemas encontrados:', problemas.length);

  if (problemas.length === 0) {
    console.log('\n✅ Pode seguir para o teste no navegador.');
  } else {
    console.log('\n⚠️  Corrija os pontos acima antes de testar o front.');
  }
}

main().catch((erro) => {
  const recusou = erro.cause?.code === 'ECONNREFUSED' || erro.message === 'fetch failed';

  if (recusou) {
    console.error('\n❌ Não consegui falar com o servidor em ' + BASE);
    console.error('\n   Abra OUTRA janela do terminal, entre na pasta do backend e rode:');
    console.error('     npm start');
    console.error('\n   Espere a mensagem de que o servidor subiu e rode este script de novo.');
  } else {
    console.error('\n❌ Erro:', erro.message);
    if (erro.cause) console.error('   Causa:', erro.cause.message || erro.cause);
  }

  process.exitCode = 1;
});
