// REINICIAR O SERVIDOR — derruba o que está preso na porta 3000 e sobe o novo.
//
// COMO USAR (na pasta do backend):
//
//   node reiniciar-servidor.js
//
// O que ele faz:
//   1. Descobre qual processo está segurando a porta 3000
//   2. Encerra esse processo
//   3. Espera a porta liberar
//   4. Sobe o servidor com o código NOVO, nesta mesma janela
//
// Para parar depois: aperte as TECLAS Ctrl + C.

const net = require('net');
const { execSync, spawnSync } = require('child_process');

const PORTA = Number(process.env.PORT) || 3000;

function linha() {
  console.log('─'.repeat(62));
}

function portaOcupada(porta) {
  return new Promise((resolve) => {
    const soquete = net.connect({ port: porta, host: '127.0.0.1' });
    soquete.setTimeout(1200);
    soquete.on('connect', () => { soquete.destroy(); resolve(true); });
    soquete.on('timeout', () => { soquete.destroy(); resolve(false); });
    soquete.on('error', () => { soquete.destroy(); resolve(false); });
  });
}

// Descobre os PIDs que escutam na porta. Windows e Linux/Mac.
function descobrirPids(porta) {
  const pids = new Set();

  try {
    if (process.platform === 'win32') {
      const saida = execSync(`netstat -ano | findstr :${porta}`, { encoding: 'utf8' });
      saida.split('\n').forEach((linha) => {
        const partes = linha.trim().split(/\s+/);
        const ultimo = partes[partes.length - 1];
        if (/^\d+$/.test(ultimo) && ultimo !== '0') pids.add(ultimo);
      });
    } else {
      // Linux/Mac: tenta lsof, depois ss, depois netstat.
      const comandos = [
        `lsof -ti tcp:${porta} -sTCP:LISTEN`,
        `ss -lptn 'sport = :${porta}'`,
        `netstat -lptn 2>/dev/null | grep :${porta}`
      ];

      for (const comando of comandos) {
        try {
          const saida = execSync(comando, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

          saida.split('\n').forEach((l) => {
            // lsof devolve só o PID por linha
            const soNumero = l.trim();
            if (/^\d+$/.test(soNumero)) { pids.add(soNumero); return; }
            // ss/netstat trazem "users:((\"node\",pid=1234,fd=21))"
            const achados = l.match(/pid=(\d+)/g) || [];
            achados.forEach((a) => pids.add(a.replace('pid=', '')));
          });

          if (pids.size > 0) break;
        } catch {
          // comando não existe ou não achou nada: tenta o próximo
        }
      }
    }
  } catch {
    // netstat não achou nada ou não existe
  }

  return [...pids];
}

function matar(pid) {
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', pid, '/F'], { stdio: 'ignore' });
    } else {
      process.kill(Number(pid), 'SIGKILL');
    }
    return true;
  } catch {
    return false;
  }
}

async function esperarLiberar(porta, tentativas = 20) {
  for (let i = 0; i < tentativas; i += 1) {
    if (!(await portaOcupada(porta))) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function principal() {
  console.log('\nREINICIAR SERVIDOR\n');
  console.log('Porta:', PORTA);
  console.log('Pasta:', process.cwd() + '\n');

  linha();

  const ocupada = await portaOcupada(PORTA);

  if (!ocupada) {
    console.log('✅ A porta ' + PORTA + ' já está livre. Nada para derrubar.\n');
  } else {
    const pids = descobrirPids(PORTA);

    if (pids.length === 0) {
      console.log('⚠️  A porta está ocupada, mas não consegui descobrir o processo.');
      console.log('   Feche a outra janela do terminal onde o npm start está rodando');
      console.log('   e rode este comando de novo.\n');
      process.exitCode = 1;
      return;
    }

    console.log('Processos segurando a porta: ' + pids.join(', '));

    pids.forEach((pid) => {
      const ok = matar(pid);
      console.log('   ' + (ok ? '✅' : '❌') + ' encerrado PID ' + pid);
    });

    const liberou = await esperarLiberar(PORTA);

    if (!liberou) {
      console.log('\n❌ A porta continua ocupada.');
      console.log('   Abra o Gerenciador de Tarefas, procure "Node.js" e finalize.');
      process.exitCode = 1;
      return;
    }

    console.log('✅ Porta ' + PORTA + ' liberada.\n');
  }

  linha();
  console.log('Subindo o servidor com o código NOVO...\n');

  process.env.PORT = String(PORTA);

  try {
    require('./app');
  } catch (erro) {
    console.log('\n❌ Não consegui subir o servidor.');
    console.log('   ' + erro.message);
    console.log('');
    console.log('   Se falar de .env, confira DB_HOST, DB_PORT, DB_NAME,');
    console.log('   DB_USER, DB_PASSWORD e JWT_SECRET.');
    process.exitCode = 1;
    return;
  }

  console.log('');
  console.log('🔥 Deixe esta janela aberta.');
  console.log('   Para parar: aperte as TECLAS Ctrl + C.');
  console.log('');
  console.log('   Abra em outra janela para conferir:');
  console.log('     http://localhost:' + PORTA + '/triagem/diagnostico');
  console.log('');
}

principal();
