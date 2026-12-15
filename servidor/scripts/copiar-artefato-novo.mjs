import fs from "node:fs";
import path from "node:path";

/**
 * Copia um artefato novo e registra seu destino ANTES de iniciar a cópia.
 * Se o sistema falhar depois de criar um arquivo parcial, o rollback do
 * chamador já conhece o caminho e pode removê-lo. COPYFILE_EXCL fecha a
 * corrida entre a verificação e a criação: nunca sobrescreve artefato alheio.
 */
export function copiarArtefatoNovo(origem, destino, registrados, copiar = fs.copyFileSync) {
  if (fs.existsSync(destino)) {
    throw new Error(`Recusando sobrescrever artefato existente: ${destino}`);
  }
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  registrados.push(destino);
  copiar(origem, destino, fs.constants.COPYFILE_EXCL);
}
