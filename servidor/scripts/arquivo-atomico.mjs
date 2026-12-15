import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Substitui um arquivo usando temp sibling + fsync + rename.
 * A gravação nunca escreve parcialmente sobre o destino existente:
 * até o rename, leitores continuam vendo o arquivo anterior completo.
 */
export function substituirArquivoAtomico(destino, conteudo) {
  const diretorio = path.dirname(destino);
  fs.mkdirSync(diretorio, { recursive: true });
  const modo = fs.existsSync(destino) ? (fs.statSync(destino).mode & 0o777) : 0o666;
  const temporario = path.join(
    diretorio,
    `.${path.basename(destino)}.${process.pid}.${randomUUID()}.tmp`,
  );
  let fd;

  try {
    fd = fs.openSync(temporario, "wx", modo);
    fs.writeFileSync(fd, conteudo);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    // O temp está no mesmo diretório/volume; rename publica o arquivo
    // completo em uma única operação de namespace.
    fs.renameSync(temporario, destino);

    // Persiste a entrada do diretório quando o SO oferece fsync de diretório.
    let dirFd;
    try {
      dirFd = fs.openSync(diretorio, "r");
      fs.fsyncSync(dirFd);
    } catch (erro) {
      if (!["EINVAL", "ENOTSUP", "EISDIR", "EPERM", "EACCES"].includes(erro?.code)) throw erro;
    } finally {
      if (dirFd !== undefined) fs.closeSync(dirFd);
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temporario, { force: true });
  }
}
