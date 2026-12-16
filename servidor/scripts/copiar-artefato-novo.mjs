import fs from "node:fs";
import path from "node:path";

const ERROS_FSYNC_DIRETORIO_NAO_SUPORTADO = new Set(["EINVAL", "ENOTSUP", "EISDIR", "EPERM", "EACCES"]);

/**
 * Persiste a entrada criada no diretório quando o sistema de arquivos oferece
 * fsync de diretório. Mantém a mesma política multiplataforma de arquivo-atomico.
 */
function sincronizarDiretorio(diretorio) {
  let fd;
  try {
    fd = fs.openSync(diretorio, "r");
    fs.fsyncSync(fd);
  } catch (erro) {
    if (!ERROS_FSYNC_DIRETORIO_NAO_SUPORTADO.has(erro?.code)) throw erro;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Cria um artefato novo sem sobrescrever arquivos concorrentes/históricos.
 * A abertura "wx" adquire a posse do destino atomicamente; só depois o
 * caminho é registrado para rollback. Se a gravação falhar parcialmente,
 * o chamador sabe que esse arquivo foi criado por esta execução.
 */
export function copiarArtefatoNovo(origem, destino, registrados, escrever = fs.writeFileSync, sincronizar = sincronizarDiretorio) {
  if (fs.existsSync(destino)) {
    throw new Error(`Recusando sobrescrever artefato existente: ${destino}`);
  }
  fs.mkdirSync(path.dirname(destino), { recursive: true });

  let fd;
  try {
    // O_EXCL via "wx" fecha a janela TOCTOU da verificação existsSync.
    fd = fs.openSync(destino, "wx");
  } catch (erro) {
    if (erro && typeof erro === "object" && "code" in erro && erro.code === "EEXIST") {
      throw new Error(`Recusando sobrescrever artefato existente: ${destino}`);
    }
    throw erro;
  }

  // O arquivo agora pertence inequivocamente a esta execução.
  registrados.push(destino);
  try {
    const conteudo = fs.readFileSync(origem);
    escrever(fd, conteudo);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  // O conteúdo do arquivo e sua entrada de diretório precisam estar duráveis
  // antes que db-generate publique o journal (o commit lógico da migration).
  sincronizar(path.dirname(destino));
}
