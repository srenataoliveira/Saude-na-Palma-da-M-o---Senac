// Diz, arquivo por arquivo, se o código novo da ENTREVISTA está instalado
// nesta pasta. Não altera nada e não precisa do servidor rodando.
//
// COMO USAR (na pasta do backend, a mesma onde está o package.json):
//
//   node verificar-instalacao.js

const fs = require('fs');
const path = require('path');

const ARQUIVOS = [
  {
    arquivo: 'routes/triagemRoutes.js',
    marca: "post('/entrevista'",
    descricao: 'a rota POST /triagem/entrevista'
  },
  {
    arquivo: 'controllers/iaController.js',
    marca: 'fecharTriagemDoChat',
    descricao: 'a função que fecha a triagem pelo chat'
  },
  {
    arquivo: 'services/iaService.js',
    // A marca tem de ser algo que SÓ existe na versão corrigida.
    // 'entrevistarTriagem' existia antes da correção, então o arquivo antigo
    // passava no teste e o script dizia "tudo instalado" com o bug no ar.
    marca: 'Encerrei o relato',
    descricao: 'a correção que garante conversa terminando no paciente'
  },
  {
    arquivo: 'models/Triagem.js',
    marca: 'getPerguntasDeVariasCategorias',
    descricao: 'a consulta das perguntas de vários grupos'
  },
  {
    arquivo: 'config/ia.js',
    marca: 'ESQUEMA_RESPOSTA_ENTREVISTA',
    descricao: 'o formato de resposta da entrevista'
  },
  {
    arquivo: 'docs/openapi.js',
    marca: '/triagem/entrevista',
    descricao: 'a documentação no Swagger'
  }
];

const pasta = process.cwd();

console.log('Pasta analisada:');
console.log('  ' + pasta + '\n');

// Um erro comum: a pasta ficou dentro de outra pasta igual.
// Ex.: Downloads\Projeto\Projeto
const pai = path.basename(path.dirname(pasta));
const atual = path.basename(pasta);

if (pai && pai.toLowerCase() === atual.toLowerCase()) {
  console.log('⚠️  ATENÇÃO: esta pasta está DENTRO de outra com o mesmo nome.');
  console.log('   Isso costuma acontecer ao extrair um ZIP cuja pasta raiz tem');
  console.log('   o mesmo nome da pasta onde ele foi extraído.\n');
}

if (!fs.existsSync('package.json')) {
  console.log('❌ Não encontrei o package.json aqui.');
  console.log('   Você está na pasta certa? Entre na pasta do backend antes de rodar.\n');
}

let faltando = 0;
let presentes = 0;

console.log('Conferindo os arquivos:\n');

ARQUIVOS.forEach((item) => {
  const caminho = path.join(pasta, item.arquivo);

  if (!fs.existsSync(caminho)) {
    console.log(`❌ ${item.arquivo}`);
    console.log(`   O arquivo nem existe aqui. Falta ${item.descricao}.`);
    faltando += 1;
    return;
  }

  const conteudo = fs.readFileSync(caminho, 'utf8');

  if (conteudo.includes(item.marca)) {
    console.log(`✅ ${item.arquivo}`);
    presentes += 1;
    return;
  }

  console.log(`❌ ${item.arquivo}`);
  console.log(`   O arquivo existe, mas NÃO tem ${item.descricao}.`);
  console.log(`   Procurei por: ${item.marca}`);
  faltando += 1;
});

console.log('\n' + '─'.repeat(58) + '\n');

if (faltando === 0) {
  console.log('✅ TUDO INSTALADO.');
  console.log('\nAgora:');
  console.log('   1. Pare o servidor e suba de novo (o código novo só vale');
  console.log('      depois de reiniciar):');
  console.log('        Ctrl+C   ← aperte as TECLAS, não digite a palavra');
  console.log('        npm start');
  console.log('   2. Em outra janela:');
  console.log('        node criar-paciente-e-testar.js');
} else {
  console.log(`❌ FALTAM ${faltando} de ${ARQUIVOS.length} arquivos.`);
  console.log(`   ${presentes} já estão prontos.`);
  console.log('');
  console.log('   O que fazer:');
  console.log('   1. Feche o servidor: aperte Ctrl+C (as teclas, não digite).');
  console.log('   2. Abra a pasta do ZIP "desafila-back-entrevista".');
  console.log('   3. Selecione as pastas config, services, controllers, models,');
  console.log('      routes e docs.');
  console.log('   4. Copie (Ctrl+C) e cole (Ctrl+V) AQUI:');
  console.log('        ' + pasta);
  console.log('   5. Confirme "Substituir os arquivos no destino".');
  console.log('   6. Rode este verificador de novo.');
}

console.log('');
