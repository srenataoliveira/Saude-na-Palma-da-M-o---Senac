// Verifica se o banco já tem as colunas que a IA precisa para gravar a triagem.
//
// POR QUE ISSO EXISTE:
// A rota /triagem/entrevista (nova) e a /triagem/analisar gravam em 4 colunas
// que vêm do seed 005: intensidade, duracao_dias, descricao e
// especialidades_recomendadas. Se o seed não foi aplicado, o INSERT falha e a
// triagem inteira devolve 500 — inclusive a que vem do chat.
//
// Como usar (na pasta do backend):
//   node verificar-seed-005.js
//
// Não altera nada. Só lê.

const pool = require('./db'); // db.js já carrega o .env

const COLUNAS = [
  'intensidade',
  'duracao_dias',
  'descricao',
  'especialidades_recomendadas'
];

async function main() {
  console.log('Conectando ao banco...\n');

  const { rows } = await pool.query(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_name = 'historico_triagem_paciente'
  `);

  if (rows.length === 0) {
    console.log('❌ A tabela historico_triagem_paciente não existe.');
    console.log('   Rode primeiro o schema.sql.');
    process.exitCode = 1;
    return;
  }

  const existentes = rows.map((r) => r.column_name);
  const faltando = COLUNAS.filter((c) => !existentes.includes(c));

  console.log('Colunas encontradas na tabela:');
  console.log('  ' + existentes.join(', ') + '\n');

  if (faltando.length === 0) {
    console.log('✅ Banco pronto. As 4 colunas da IA existem.');
    console.log('   A triagem pelo chat pode gravar.');
  } else {
    console.log('❌ Faltam colunas: ' + faltando.join(', '));
    console.log('\n   O que fazer:');
    console.log('   1. Abra o painel SQL do seu banco (Supabase → SQL Editor,');
    console.log('      ou psql, se for Postgres local).');
    console.log('   2. Cole o conteúdo do arquivo:');
    console.log('      seeds/005_intensidade_duracao_ia.sql');
    console.log('   3. Execute. O script é seguro para rodar mais de uma vez.');
    console.log('\n   Sem isso, /triagem/entrevista e /triagem/analisar');
    console.log('   respondem 500 na hora de GRAVAR.');
    process.exitCode = 1;
  }

  // Bônus: confere também quantas especialidades e perguntas existem.
  const esp = await pool.query('SELECT COUNT(*)::int AS total FROM especialidades WHERE status = true');
  const perg = await pool.query('SELECT COUNT(*)::int AS total FROM perguntas_categoria');
  const cat = await pool.query('SELECT COUNT(*)::int AS total FROM categorias_sintomas');

  console.log('\nConteúdo atual:');
  console.log(`  ${cat.rows[0].total} grupos de sintomas`);
  console.log(`  ${perg.rows[0].total} perguntas`);
  console.log(`  ${esp.rows[0].total} especialidades ativas`);

  if (esp.rows[0].total === 0) {
    console.log('\n⚠️  Nenhuma especialidade ativa: a IA não tem entre o que escolher.');
    console.log('   Rode o seeds/004_catalogo_demo.sql.');
  }

  const nomes = await pool.query('SELECT nome FROM especialidades ORDER BY nome');
  console.log('  → ' + nomes.rows.map((r) => r.nome).join(', '));

  const temOtorrino = nomes.rows.some((r) => r.nome.toLowerCase().includes('otorrino'));

  if (!temOtorrino) {
    console.log('\nℹ️  "Otorrino" não existe no banco.');
    console.log('   O fallback por regras aponta sintomas de ouvido/nariz/garganta');
    console.log('   para Otorrino e devolve lista vazia quando ela não existe.');
    console.log('   Opções: incluir Otorrino no banco, ou trocar no');
    console.log('   ESPECIALIDADE_POR_CATEGORIA (controllers/iaController.js).');
  }
}

main()
  .catch((erro) => {
    console.error('\n❌ Não foi possível conectar ao banco.');
    console.error('   ' + erro.message);
    console.error('\n   Confira o arquivo .env: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD.');
    console.error('   Se estiver usando o Supabase, use a URL do pooler e DB_SSL=true.');
    process.exitCode = 1;
  })
  .finally(() => pool.end());
