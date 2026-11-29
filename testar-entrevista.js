// Testa a rota POST /triagem/entrevista de ponta a ponta, sem precisar
// caçar token no navegador: o script faz o login, guarda o token e chama a rota.
//
// COMO USAR (na pasta do backend, com o servidor rodando em outra janela):
//
//   node testar-entrevista.js
//
// O script pergunta o e-mail e a senha. A senha NÃO aparece na tela e não fica
// no histórico do terminal — por isso ela não vai como argumento.
//
// Se preferir passar tudo de uma vez (a senha fica no histórico, evite):
//
//   node testar-entrevista.js seuemail@exemplo.com suasenha
//
// Opcional, para testar também a análise depois da entrevista:
//
//   node testar-entrevista.js --analisar
//
// ⚠️ Cada execução gasta de 1 a 2 chamadas de IA. O limite é 20 por 15 minutos.

const BASE = process.env.API_URL || 'http://localhost:3000';

const argumentos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const tambemAnalisar = process.argv.includes('--analisar');
const email = argumentos[0];
const senha = argumentos[1];

const CONVERSA = [
  { papel: 'paciente', texto: 'Estou com dor de cabeça forte.' },
  { papel: 'paciente', texto: 'Faz 3 dias e não melhora com analgésico.' },
  { papel: 'paciente', texto: 'A dor é uns 8 de 10 e piora à noite.' }
];

// Leitura do terminal.
// Com terminal de verdade (TTY): pergunta uma de cada vez e, na senha, esconde
// o que é digitado. Sem TTY (entrada por pipe): lê as duas linhas de uma vez.
// Duas interfaces de readline separadas descartam a segunda linha, por isso as
// duas leituras acontecem aqui, juntas.
async function lerCredenciais(emailConhecido, senhaConhecida) {
  // Terminal interativo: um prompt por vez, senha oculta.
  if (process.stdin.isTTY) {
    const perguntar = (rotulo, oculto) => new Promise((resolve) => {
      process.stdout.write(rotulo);

      if (!oculto) {
        const rl = require('readline').createInterface({
          input: process.stdin,
          output: process.stdout
        });
        rl.question('', (resposta) => {
          rl.close();
          resolve(String(resposta).trim());
        });
        return;
      }

      const entrada = process.stdin;
      entrada.setRawMode(true);
      entrada.resume();
      entrada.setEncoding('utf8');

      let valor = '';

      const aoTeclar = (tecla) => {
        if (tecla === '\r' || tecla === '\n' || tecla === '\u0004') {
          entrada.setRawMode(false);
          entrada.pause();
          entrada.removeListener('data', aoTeclar);
          process.stdout.write('\n');
          return resolve(valor);
        }

        if (tecla === '\u0003') {
          entrada.setRawMode(false);
          process.stdout.write('\n');
          process.exit(1);
        }

        if (tecla === '\u007f' || tecla === '\b') {
          valor = valor.slice(0, -1);
          process.stdout.write('\b \b');
          return;
        }

        valor += tecla;
        process.stdout.write('*');
      };

      entrada.on('data', aoTeclar);
    });

    const email = emailConhecido || (await perguntar('E-mail do paciente de teste: ', false));
    const senha = senhaConhecida || (await perguntar('Senha (não aparece na tela): ', true));

    return { email, senha };
  }

  // Sem TTY: lê as duas linhas em sequência, de uma vez.
  return new Promise((resolve) => {
    if (emailConhecido) process.stdout.write('E-mail: (recebido)\n');
    else process.stdout.write('E-mail do paciente de teste: ');

    const linhas = [];
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (pedaco) => {
      for (const linha of pedaco.split('\n')) {
        if (linha.trim()) linhas.push(linha.trim());
      }
    });

    process.stdin.on('end', () => {
      resolve({
        email: emailConhecido || linhas[0] || '',
        senha: senhaConhecida || linhas[1] || ''
      });
    });

    process.stdin.resume();
  });
}

function titulo(texto) {
  console.log('\n' + '─'.repeat(60));
  console.log(texto);
  console.log('─'.repeat(60));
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

async function main() {
  console.log('Servidor:', BASE);

  const { email: emailFinal, senha: senhaFinal } = await lerCredenciais(email, senha);

  if (!emailFinal || !senhaFinal) {
    console.log('\nFaltou e-mail ou senha. Rode de novo e informe os dois.');
    process.exit(1);
  }

  titulo('1. LOGIN');
  const login = await chamar('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: emailFinal, senha: senhaFinal })
  });

  if (login.status !== 200) {
    console.log('❌ Login falhou com HTTP', login.status);
    console.log(JSON.stringify(login.corpo, null, 2));
    console.log('\nSe aparecer erro de conexão com o banco (SequelizeConnectionError),');
    console.log('o problema NÃO é a senha: o .env aponta para um banco inalcançável.');
    process.exit(1);
  }

  const token = login.corpo.token;
  const paciente = login.corpo.paciente || {};

  console.log('✅ Login ok:', paciente.nome_completo || paciente.email);
  console.log('   Token começa com:', token.slice(0, 20) + '...');

  const auth = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + token
  };

  titulo('2. CATEGORIAS DISPONÍVEIS');
  const categorias = await chamar('/triagem/categorias', { headers: auth });
  console.log('HTTP', categorias.status);

  if (categorias.status === 200 && Array.isArray(categorias.corpo)) {
    categorias.corpo.forEach((c) => console.log('  ·', c.nome_categoria));
  } else {
    console.log(JSON.stringify(categorias.corpo, null, 2));
  }

  titulo('3. ENTREVISTA (a rota nova)');
  console.log('Conversa enviada:');
  CONVERSA.forEach((m) => console.log('  paciente:', m.texto));
  console.log('\nChamando...');

  const entrevista = await chamar('/triagem/entrevista', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ historico: CONVERSA, id_categorias: [] })
  });

  console.log('\nHTTP', entrevista.status);

  if (entrevista.status !== 201) {
    console.log('❌ A rota não devolveu 201. Resposta crua:\n');
    console.log(JSON.stringify(entrevista.corpo, null, 2));
    console.log('\nPistas:');
    console.log('  404 → a rota /triagem/entrevista não existe no servidor que está rodando.');
    console.log('          O servidor foi reiniciado depois que o código foi alterado?');
    console.log('  500 → provavelmente falta o seed 005 (colunas da IA no banco).');
    console.log('          Rode: node verificar-seed-005.js');
    console.log('  503 → a IA não respondeu (chave, cota ou provedor).');
    process.exit(1);
  }

  const dados = entrevista.corpo;

  titulo('4. O QUE A IA ENTENDEU');

  console.log('Categorias identificadas:');
  const listaCat = dados.categorias || [];
  listaCat.forEach((c) => {
    const nome = typeof c === 'string' ? c : c.nome_categoria || c.nome;
    const id = typeof c === 'string' ? '(sem id)' : c.id;
    console.log(`  · ${nome}  [${id}]`);
  });
  if (listaCat.length === 0) console.log('  (nenhuma — a IA não identificou grupo)');

  console.log('\nRespostas:');
  const respostas = dados.respostas || [];
  respostas.forEach((r) => {
    const valor = r.resposta_bool !== undefined && r.resposta_bool !== null
      ? (r.resposta_bool ? 'SIM' : 'NÃO')
      : JSON.stringify(r.resposta_texto);
    console.log(`  · ${r.texto_pergunta || r.id_pergunta} → ${valor}`);
  });
  if (respostas.length === 0) console.log('  (nenhuma)');

  const cobertura = dados.cobertura || {};
  if (cobertura.total !== undefined) {
    console.log(`\nCobertura: ${cobertura.respondidas} de ${cobertura.total} perguntas`);

    const pendentes = cobertura.pendentes || [];
    if (pendentes.length > 0) {
      console.log('Perguntas que ficaram em aberto (é esperado que existam):');
      pendentes.forEach((p) => console.log('  ·', p.texto_pergunta || p.id_pergunta));
    }
  }

  console.log('\nDuração lida:', dados.duracao_dias ?? '(não identificada)');
  console.log('Intensidade lida:', dados.intensidade ?? '(não identificada)');
  console.log('Triagem gravada, id:', dados.triagem?.id || '(sem id)');
  console.log('Aviso:', dados.aviso || '(sem aviso)');

  titulo('5. CHECAGEM DO CONTRATO');
  const problemas = [];

  if (!Array.isArray(dados.categorias)) problemas.push('categorias não é lista');
  if (!Array.isArray(dados.respostas)) problemas.push('respostas não é lista');
  if (!dados.cobertura) problemas.push('cobertura ausente');
  if (!dados.triagem?.id) problemas.push('triagem.id ausente');

  respostas.forEach((r) => {
    if (!r.id_pergunta) problemas.push('resposta sem id_pergunta');
    const temBool = r.resposta_bool === true || r.resposta_bool === false;
    const temTexto = typeof r.resposta_texto === 'string' && r.resposta_texto.length > 0;

    if (temBool && temTexto) {
      problemas.push(`id ${r.id_pergunta}: veio sim/não E texto ao mesmo tempo`);
    }
    if (!temBool && !temTexto) {
      problemas.push(`id ${r.id_pergunta}: não veio resposta nenhuma`);
    }
    if (temTexto && r.tipo_resposta === 'BOOLEAN') {
      problemas.push(`id ${r.id_pergunta}: pergunta é sim/não mas veio texto`);
    }
  });

  if (problemas.length === 0) {
    console.log('✅ O formato está correto para o front consumir.');
  } else {
    console.log('⚠️  Pontos de atenção:');
    problemas.forEach((p) => console.log('  ·', p));
  }

  if (tambemAnalisar) {
    titulo('6. ANÁLISE (a especialidade)');

    const idsCategorias = listaCat
      .map((c) => (typeof c === 'string' ? null : c.id))
      .filter(Boolean);

    const corpoAnalise = {
      id_categorias: idsCategorias,
      respostas: respostas.map((r) => (
        r.resposta_bool === true || r.resposta_bool === false
          ? { id_pergunta: r.id_pergunta, resposta_bool: r.resposta_bool }
          : { id_pergunta: r.id_pergunta, resposta_texto: r.resposta_texto }
      )),
      descricao: CONVERSA.map((m) => m.texto).join(' ').slice(0, 500),
      intensidade: dados.intensidade ?? null,
      duracao_dias: dados.duracao_dias ?? null
    };

    const analise = await chamar('/triagem/analisar', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify(corpoAnalise)
    });

    console.log('HTTP', analise.status);

    if (analise.status === 201) {
      const esp = analise.corpo.recomendacao?.especialidades || [];
      console.log('Origem:', analise.corpo.recomendacao?.origem);
      console.log('Especialidades sugeridas:');
      esp.forEach((e) => console.log(`  · ${e.nome} (${Math.round((e.confianca || 0) * 100)}%)`));
      if (esp.length === 0) {
        console.log('  ⚠️ lista vazia — provavelmente caiu no fallback por regras');
        console.log('     e a especialidade do fallback não existe no banco (ex.: Otorrino).');
      }
      console.log('Justificativa:', analise.corpo.recomendacao?.justificativa);
    } else {
      console.log('❌ Resposta crua:');
      console.log(JSON.stringify(analise.corpo, null, 2));
      console.log('\nSe for 400 dizendo "perguntas que não pertencem", o front');
      console.log('precisa mandar só id_pergunta que veio do /entrevista.');
    }
  }

  titulo('RESUMO');
  console.log('Entrevista: HTTP', entrevista.status);
  console.log('Respostas preenchidas:', respostas.length,
    '| Categorias:', listaCat.length,
    '| Cobertura:', cobertura.respondidas !== undefined
      ? `${cobertura.respondidas}/${cobertura.total}`
      : 'n/d');
  console.log('\nSe o formato está ok e a cobertura não é 100%, está tudo certo:');
  console.log('o esperado é a IA responder o que a conversa deu base e deixar o resto.');
}

main().catch((erro) => {
  const recusou = erro.cause?.code === 'ECONNREFUSED' || erro.message === 'fetch failed';

  if (recusou) {
    console.error('\n❌ Não consegui falar com o servidor em ' + BASE);
    console.error('\n   Abra OUTRA janela do terminal, entre na pasta do backend e rode:');
    console.error('     npm start');
    console.error('\n   Espere aparecer a mensagem de que o servidor subiu, e rode este script de novo.');
  } else {
    console.error('\n❌ Erro:', erro.message);
    if (erro.cause) console.error('   Causa:', erro.cause.message || erro.cause);
  }

  process.exit(1);
});
