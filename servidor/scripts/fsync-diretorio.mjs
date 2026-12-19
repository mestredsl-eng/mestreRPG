import fs from "node:fs";

const CODIGOS_SEM_FSYNC_DIRETORIO = new Set(["EINVAL", "ENOTSUP", "EISDIR"]);

/**
 * Sincroniza a entrada de um diretório quando o SO/sistema de arquivos oferece
 * suporte. Erros de permissão nunca são tratados como falta de suporte.
 *
 * No Windows, abrir um diretório ou sincronizar seu handle pode retornar
 * EPERM porque fsync de diretório não é suportado uniformemente. Só EPERM
 * nesses dois pontos é tratado como limitação da plataforma; EACCES/EIO e
 * demais falhas reais continuam sendo propagadas.
 */
export function fsyncDiretorio(diretorio, io = fs, plataforma = process.platform) {
  let fd;
  try {
    fd = io.openSync(diretorio, "r");
  } catch (erro) {
    const codigo = erro?.code;
    if (CODIGOS_SEM_FSYNC_DIRETORIO.has(codigo)
      || (plataforma === "win32" && codigo === "EPERM")) return false;
    throw erro;
  }

  try {
    io.fsyncSync(fd);
    return true;
  } catch (erro) {
    const codigo = erro?.code;
    if (CODIGOS_SEM_FSYNC_DIRETORIO.has(codigo)
      || (plataforma === "win32" && codigo === "EPERM")) return false;
    throw erro;
  } finally {
    io.closeSync(fd);
  }
}
