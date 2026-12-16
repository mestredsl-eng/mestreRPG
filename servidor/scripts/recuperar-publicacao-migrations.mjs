import fs from "node:fs";
import path from "node:path";
import { substituirArquivoAtomico } from "./arquivo-atomico.mjs";

const NOME_MARCADOR = ".generate-pending.json";
const VERSAO_MARCADOR = 1;

function marcadorPath(migrationsDir) {
  return path.join(migrationsDir, "meta", NOME_MARCADOR);
}

function validarTags(tags) {
  if (!Array.isArray(tags) || tags.length !== 1) {
    throw new Error("Publicação pendente inválida: era esperada exatamente uma tag Drizzle nova.");
  }
  const tag = tags[0];
  if (typeof tag !== "string" || !/^\d{4}_[a-zA-Z0-9_-]+$/.test(tag)) {
    throw new Error("Publicação pendente inválida: tag Drizzle fora do formato permitido.");
  }
  return tag;
}

function arquivosDaTag(tag) {
  const prefixo = tag.slice(0, 4);
  return [tag + ".sql", "meta/" + prefixo + "_snapshot.json"];
}

/** Grava o manifesto ANTES de copiar SQL/snapshot para a pasta autoritativa. */
export function marcarPublicacaoPendente(migrationsDir, tags) {
  const tag = validarTags(tags);
  const destino = marcadorPath(migrationsDir);
  if (fs.existsSync(destino)) {
    throw new Error("Já existe uma publicação de migrations pendente; execute a recuperação antes de gerar novamente.");
  }
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const manifesto = { version: VERSAO_MARCADOR, tags: [tag] };
  substituirArquivoAtomico(destino, Buffer.from(JSON.stringify(manifesto) + "\n", "utf8"));
  return destino;
}

/** Remove o manifesto depois de confirmar commit ou rollback completo. */
export function limparPublicacaoPendente(migrationsDir) {
  fs.rmSync(marcadorPath(migrationsDir), { force: true });
}

/**
 * Recupera queda abrupta entre a publicação dos artefatos e a troca do journal.
 * - Tag ausente no journal: os SQL/snapshots são órfãos desta tentativa e removidos.
 * - Tag presente no journal: o rename atômico já confirmou a publicação; preserva os artefatos.
 * Caminhos nunca são aceitos do manifesto — são derivados da tag validada.
 */
export function recuperarPublicacaoPendente(migrationsDir) {
  const arquivo = marcadorPath(migrationsDir);
  if (!fs.existsSync(arquivo)) return { encontrada: false, recuperada: false, confirmada: false };

  let manifesto;
  try {
    manifesto = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch (erro) {
    throw new Error("Manifesto de publicação pendente ilegível; intervenção manual necessária: " + erro.message);
  }
  if (manifesto?.version !== VERSAO_MARCADOR) {
    throw new Error("Manifesto de publicação pendente usa versão desconhecida; intervenção manual necessária.");
  }
  const tag = validarTags(manifesto.tags);
  const journalPath = path.join(migrationsDir, "meta", "_journal.json");
  let journal;
  try {
    journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  } catch (erro) {
    throw new Error("Journal ilegível durante recuperação de publicação pendente: " + erro.message);
  }
  if (!Array.isArray(journal?.entries)) {
    throw new Error("Journal sem entries durante recuperação de publicação pendente.");
  }

  const confirmada = journal.entries.some((entry) => entry?.tag === tag);
  if (confirmada) {
    // O journal só pode ser tratado como commit se ambos os artefatos ainda
    // estiverem presentes. Se o sistema de arquivos perdeu uma entrada após
    // queda de energia, preserve o manifesto para intervenção explícita.
    for (const relativo of arquivosDaTag(tag)) {
      const caminho = path.join(migrationsDir, relativo);
      let stat;
      try {
        stat = fs.statSync(caminho);
      } catch (erro) {
        if (erro?.code === "ENOENT") {
          throw new Error(
            `Journal confirma ${tag}, mas o artefato ${relativo} está ausente; `
            + "manifesto preservado para intervenção manual.",
          );
        }
        throw erro;
      }
      if (!stat.isFile() || stat.size === 0) {
        throw new Error(
          `Journal confirma ${tag}, mas o artefato ${relativo} está inválido; `
          + "manifesto preservado para intervenção manual.",
        );
      }
    }
  } else {
    for (const relativo of arquivosDaTag(tag)) {
      fs.rmSync(path.join(migrationsDir, relativo), { force: true });
    }
  }
  fs.rmSync(arquivo, { force: true });
  return { encontrada: true, recuperada: !confirmada, confirmada };
}
