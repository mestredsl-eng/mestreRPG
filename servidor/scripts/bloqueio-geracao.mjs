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
  let conteudo;
  try {
    conteudo = fs.readFileSync(arquivo, "utf8");
  } catch (erro) {
    if (erro?.code === "ENOENT") {
      throw new Error(
        "Bloqueio de db:generate já existe, mas o registro do proprietário ainda não foi publicado. "
        + "Outra execução pode estar inicializando o lock; não remova enquanto houver geração ativa. "
        + "Aguarde e tente novamente. Se persistir, confirme que não há processo db:generate ativo; "
        + "somente então remova manualmente o diretório de lock e tente novamente.",
      );
    }
    throw new Error(
      "Não foi possível ler o proprietário do bloqueio de db:generate: "
      + (erro?.message ?? erro),
    );
  }

  let dono;
  try {
    dono = JSON.parse(conteudo);
  } catch (erro) {
    throw new Error(
      "Registro do proprietário do bloqueio de db:generate incompleto ou inválido. "
      + "Outra execução pode estar inicializando ou ter sido interrompida durante a gravação; "
      + "não remova o lock sem confirmar que não há processo db:generate ativo. "
      + "Se persistir após essa verificação, remova manualmente o diretório de lock. "
      + "Detalhe: " + (erro?.message ?? erro),
    );
  }
  if (dono?.version !== VERSAO_BLOQUEIO
    || !Number.isSafeInteger(dono.pid) || dono.pid <= 0
    || typeof dono.token !== "string" || !dono.token) {
    throw new Error(
      "Registro do proprietário do bloqueio de db:generate tem formato inválido. "
      + "Não remova o lock sem verificar que não há geração ativa.",
    );
  }
  return dono;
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
  const operacao = typeof opcoes.operacao === "string"
    && /^db:[a-z0-9:-]{1,64}$/.test(opcoes.operacao)
    ? opcoes.operacao
    : "db:generate";
  const arquivoDono = path.join(diretorio, "owner.json");
  fs.mkdirSync(path.dirname(diretorio), { recursive: true });

  try {
    fs.mkdirSync(diretorio);
  } catch (erro) {
    if (erro?.code !== "EEXIST") throw erro;

    const dono = lerProprietario(arquivoDono);
    const operacaoDona = typeof dono.operacao === "string" ? dono.operacao : "db:generate";
    if (verificarProcessoAtivo(dono.pid)) {
      throw new Error(
        operacaoDona === operacao
          ? `${operacao} já está em execução (PID ${dono.pid}); nenhuma migration foi alterada.`
          : `${operacao} bloqueado: ${operacaoDona} já está em execução (PID ${dono.pid}); nenhuma migration foi alterada.`,
      );
    }
    throw new Error(
      `Bloqueio órfão de ${operacaoDona} (PID ${dono.pid}). Confirme que o processo terminou `
      + `e remova manualmente "${diretorio}" antes de executar a recuperação.`,
    );
  }

  const dono = {
    version: VERSAO_BLOQUEIO,
    pid: process.pid,
    token: randomUUID(),
    operacao,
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
      if (atual.token === dono.token && atual.pid === dono.pid
        && (atual.operacao ?? "db:generate") === operacao) {
        fs.rmSync(diretorio, { recursive: true, force: false });
      }
    } catch (erro) {
      // Não esconder a falha nem deixar o comando terminar verde: o lock
      // permanece para impedir concorrência e exige reconciliação operacional.
      process.exitCode = 1;
      console.error("Não foi possível liberar o bloqueio de db:generate:", erro?.message ?? erro);
    }
  };
}
