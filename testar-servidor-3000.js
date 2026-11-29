// TESTA O SERVIDOR QUE ESTÁ RODANDO NA PORTA 3000
//
// Diferença em relação ao verificar-tudo.js:
//   verificar-tudo.js  → sobe um servidor próprio e testa O CÓDIGO
//   este script        → fala com O SERVIDOR QUE ESTÁ NO AR e testa A INSTÂNCIA
//
// É assim que descobrimos se o problema é o código ou o processo em execução
// (por exemplo: um .env editado depois de subir o servidor, que só vale no
// próximo restart).
//
// COMO USAR (na pasta do backend, com o servidor rodando):
//
//   node testar-servidor-3000.js
//
// Gasta 1 chamada de IA.

const BASE = process.env.BASE_TESTE || 'http://127.0.0.1:3000';
const EMAIL = process.env.TESTE_EMAIL || 'teste.desafila@exemplo.com';
const SENHA = process.env.TESTE_SENHA || 'Teste@1234';

const JSONH = { 'Content-Type': 'application/json' };

const linha = () => console.log('─'.repeat(64));

async function main() {
  console.log('');
  linha();
  console.log('TESTE CONTRA O SERVIDOR NA PORTA 3000');
  linha();
  console.log(`Endereço: ${BASE}\n`);

  // ── 0. O servidor está no ar? ─────────────────────────────────────────────
  let diagnostico;

  try {
    const resposta = await fetch(`${BASE}/triagem/diagnostico`);
    diagnostico = await resposta.json();
  } catch (erro) {
    console.log('❌ Não consegui falar com o servidor.');
    console.log('   ' + erro.message);
    console.log('');
    console.log('   O servidor está rodando? Em outra janela:');
    console.log('     node reiniciar-servidor.js');
    process.exitCode = 1;
    return;
  }

  // Há quanto tempo este processo está no ar. É a informação que separa
  // "servidor velho" de "código errado".
  const minutos = Math.floor((diagnostico.segundosNoAr || 0) / 60);
  const horas = Math.floor(minutos / 60);

  const noAr = horas > 0
    ? `${horas}h${String(minutos % 60).padStart(2, '0')}`
    : `${minutos}min`;

  console.log('Servidor respondeu:');
  console.log('   PID: ' + diagnostico.pid);
  console.log('   no ar há: ' + noAr + '  ← se for muito tempo, ele não reiniciou depois do instalador');
  console.log('   temEntrevista: ' + diagnostico.temEntrevista);
  console.log('   arquivo de rotas: ' + (diagnostico.arquivoCarregado || '—'));
  console.log('   rotas: ' + (diagnostico.rotas || []).length);

  if (!diagnostico.temEntrevista) {
    console.log('');
    console.log('❌ O SERVIDOR QUE ESTÁ NO AR NÃO TEM A ROTA /entrevista.');
    console.log('   Ele é código antigo. Pare com Ctrl+C e suba de novo:');
    console.log('     node reiniciar-servidor.js');
    process.exitCode = 1;
    return;
  }

  console.log('   ✅ a rota existe neste servidor\n');

  // ── 1. Login ──────────────────────────────────────────────────────────────
  let login = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: JSONH,
    body: JSON.stringify({ email: EMAIL, senha: SENHA })
  });

  if (login.status === 401 || login.status === 404) {
    console.log('Conta não existe neste banco. Criando...');

    login = await fetch(`${BASE}/auth/cadastro`, {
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
  }

  const corpoLogin = await login.json().catch(() => ({}));

  if (!corpoLogin.token) {
    console.log('❌ Login falhou (HTTP ' + login.status + ')');
    console.log('   ' + (corpoLogin.error || 'sem detalhe'));
    process.exitCode = 1;
    return;
  }

  console.log('✅ Login ok: ' + (corpoLogin.paciente?.nome_completo || EMAIL) + '\n');

  const auth = { ...JSONH, Authorization: 'Bearer ' + corpoLogin.token };

  // ── 2. A conversa EXATAMENTE como o app envia ─────────────────────────────
  // O app manda a saudação da assistente e as respostas intercaladas,
  // terminando sempre numa fala da assistente.
  const conversa = [
    {
      papel: 'assistente',
      texto: 'Olá! Eu sou a assistente virtual do Desafila. Vou fazer algumas perguntas para entender o que você está sentindo. Para começar, o que está incomodando você?'
    },
    { papel: 'paciente', texto: 'Estou com dor de cabeça forte' },
    { papel: 'assistente', texto: 'Há quanto tempo você sente essa dor?' },
    { papel: 'paciente', texto: 'Faz 3 dias, piora à noite, uns 8 de 10' },
    { papel: 'assistente', texto: 'Você tomou algum medicamento?' },
    { papel: 'paciente', texto: 'Não tomei nada ainda' },
    { papel: 'assistente', texto: 'Obrigada. Já tenho o que preciso.' }
  ];

  console.log('Enviando a conversa como o app envia (' + conversa.length + ' mensagens)...');

  const inicio = Date.now();

  const entrevista = await fetch(`${BASE}/triagem/entrevista`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ historico: conversa, id_categorias: [] })
  });

  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  const dados = await entrevista.json().catch(() => ({}));

  linha();
  console.log(`HTTP ${entrevista.status} em ${segundos}s`);
  linha();
  console.log(JSON.stringify(dados, null, 2).slice(0, 1200));
  console.log('');

  if (entrevista.status === 201) {
    console.log('✅ ESTE SERVIDOR FUNCIONA.');
    console.log('');
    console.log('   Então o problema NÃO está no backend: está no que o front envia');
    console.log('   ou na ligação entre os dois (proxy do Vite, porta, token).');
    console.log('');
    console.log('   Próximo passo: no navegador, abra F12 → aba Network, clique em');
    console.log('   "Ver especialidade sugerida" e me diga o status de');
    console.log('   /api/triagem/entrevista.');
    return;
  }

  console.log('❌ ESTE SERVIDOR FALHOU — e o código em memória passou.');
  console.log('');
  console.log('   Isso significa: o PROCESSO que está no ar é diferente do código.');
  console.log('   Causa mais comum: o .env foi alterado depois que o servidor subiu.');
  console.log('');
  console.log('   O que fazer:');
  console.log('     1. Ache a janela do servidor e veja a linha');
  console.log('        "Falha na entrevista (tentativa 1): ..."');
  console.log('     2. Pare com Ctrl+C e suba de novo: node reiniciar-servidor.js');
  console.log('     3. Rode este script outra vez.');
  process.exitCode = 1;
}

main().catch((erro) => {
  console.error('\n❌ Erro inesperado: ' + erro.message);
  process.exitCode = 1;
});
