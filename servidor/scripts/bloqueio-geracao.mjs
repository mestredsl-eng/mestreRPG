import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const VERSAO_BLOQUEIO = 1;

function processoAtivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    if (erro?.code === "ESRCH") return false;
    // EPERM significa que o processo existe, mas não pode ser sinalizado.
    if (erro?.code === "EPERM") return true;
    throw erro;
  }
}

function lerProprietario(arquivo) {
  try {
    const dono = JSON.parse(fs.readFileSync(arquivo, "utf8"));
    if (dono?.version !== VERSAO_BLOQUEIO
      || !Number.isSafeInteger(dono.pid) || dono.pid <= 0
      || typeof dono.token !== "string" || !dono.token) {
      throw new Error("formato inválido");
    }
    return dono;
  } catch (erro) {
    throw new Error(
      "Bloqueio de db:generate ilegível ou inválido; intervenção manual necessária: "
      + (erro?.message ?? erro),
    );
  }
}

/**
 * Serializa TODA a operação db:generate, inclusive recuperação do manifesto.
 * O diretório é criado atomicamente; execuções concorrentes falham fechadas.
 * Bloqueios órfãos não são removidos automaticamente: após confirmar que o
 * PID terminou, o operador remove .drizzle-generate.lock e a recuperação do
 * manifesto pendente pode prosseguir sem risco de interromper outro processo.
 */
export function adquirirBloqueioGeracao(diretorio, opcoes = {}) {
  const verificarProcessoAtivo = typeof opcoes.processoAtivo === "function"
    ? opcoes.processoAtivo
    : processoAtivo;
  const arquivoDono = path.join(diretorio, "owner.json");
  fs.mkdirSync(path.dirname(diretorio), { recursive: true });

  try {
    fs.mkdirSync(diretorio);
  } catch (erro) {
    if (erro?.code !== "EEXIST") throw erro;

    const dono = lerProprietario(arquivoDono);
    if (verificarProcessoAtivo(dono.pid)) {
      throw new Error(
        `db:generate já está em execução (PID ${dono.pid}); nenhuma migration foi alterada.`,
      );
    }
    throw new Error(
      `Bloqueio órfão de db:generate (PID ${dono.pid}). Confirme que o processo terminou `
      + `e remova manualmente "${diretorio}" antes de executar a recuperação.`,
    );
  }

  const dono = {
    version: VERSAO_BLOQUEIO,
    pid: process.pid,
    token: randomUUID(),
    startedAt: new Date().toISOString(),
  };

  let fd;
  try {
    fd = fs.openSync(arquivoDono, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(dono) + "\n", "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
  } catch (erro) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(diretorio, { recursive: true, force: true });
    throw erro;
  }

  let liberado = false;
  return function liberarBloqueioGeracao() {
    if (liberado) return;
    liberado = true;
    try {
      const atual = lerProprietario(arquivoDono);
      // Nunca remove um bloqueio que tenha sido substituído por outra execução.
      if (atual.token === dono.token && atual.pid === dono.pid) {
        fs.rmSync(diretorio, { recursive: true, force: false });
      }
    } catch (erro) {
      // Não esconder a falha: deixar um bloqueio órfão é mais seguro do que
      // permitir uma segunda geração concorrente sobre a mesma cadeia.
      console.error("Não foi possível liberar o bloqueio de db:generate:", erro?.message ?? erro);
    }
  };
}
