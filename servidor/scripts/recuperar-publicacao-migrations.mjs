import fs from "node:fs";
import path from "node:path";
import { substituirArquivoAtomico } from "./arquivo-atomico.mjs";
import { fsyncDiretorio } from "./fsync-diretorio.mjs";
import { validarPastaMigracoes } from "./validar-migrations.mjs";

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

/**
 * Comandos de verificação são somente leitura: não devem declarar a pasta
 * íntegra quando há uma publicação interrompida. A recuperação mutável fica
 * reservada ao db:generate, que já serializa o lock e reconcilia o manifesto.
 */
export function exigirSemPublicacaoPendente(migrationsDir) {
  const arquivo = marcadorPath(migrationsDir);
  try {
    fs.lstatSync(arquivo);
  } catch (erro) {
    if (erro?.code === "ENOENT") return;
    throw erro;
  }
  throw new Error(
    "Existe manifesto de publicação Drizzle pendente. Este comando é somente leitura; "
    + "execute `npm run db:generate --workspace servidor` para recuperar/publicar a cadeia antes de validar.",
  );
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

/**
 * Remove o manifesto somente depois de sincronizar a decisão. Se a
 * sincronização da remoção falhar, tenta restaurar atomicamente os bytes
 * originais: a próxima execução ainda terá a pista de recuperação.
 */
export function limparPublicacaoPendente(migrationsDir, sincronizarDiretorio = fsyncDiretorio) {
  const destino = marcadorPath(migrationsDir);
  if (!fs.existsSync(destino)) return;
  const manifestoAnterior = fs.readFileSync(destino);
  fs.rmSync(destino, { force: true });
  try {
    sincronizarDiretorio(path.dirname(destino));
  } catch (erro) {
    try {
      substituirArquivoAtomico(destino, manifestoAnterior);
    } catch (erroRestauracao) {
      // substituirArquivoAtomico renomeia antes do fsync. Mesmo quando o
      // fsync falha, confira se o manifesto voltou a existir no namespace.
      if (!fs.existsSync(destino)) {
        throw new Error(
          "Falha ao sincronizar a remoção e não foi possível restaurar o manifesto de publicação pendente.",
          { cause: new AggregateError([erro, erroRestauracao]) },
        );
      }
    }
    throw new Error(
      "Falha ao sincronizar a remoção do manifesto; manifesto preservado para recuperação.",
      { cause: erro },
    );
  }
}

/**
 * Recupera queda abrupta entre a publicação dos artefatos e a troca do journal.
 * - Tag ausente no journal: os SQL/snapshots são órfãos desta tentativa e removidos.
 * - Tag presente no journal: o rename atômico já confirmou a publicação; preserva os artefatos.
 * Caminhos nunca são aceitos do manifesto — são derivados da tag validada.
 */
export function recuperarPublicacaoPendente(migrationsDir, sincronizarDiretorio = fsyncDiretorio) {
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

  // Antes de qualquer rollback por nome de snapshot, prove que cada
  // identidade do journal está íntegra. O nome do snapshot deriva do idx,
  // mas o SQL/tag também carrega o prefixo; journal corrompido não pode
  // autorizar apagar o snapshot histórico de uma tag com idx inválido.
  const idxsJournal = new Set();
  const tagsJournal = new Set();
  for (const [index, entry] of journal.entries.entries()) {
    const local = `journal.entries[${index}]`;
    const idx = entry?.idx;
    const prefixo = Number.isSafeInteger(idx) && idx >= 0 && idx <= 9999
      ? String(idx).padStart(4, "0")
      : null;
    if (prefixo === null) {
      throw new Error(
        `Journal contém idx inválido em ${local}; nenhum artefato foi removido e o manifesto foi preservado.`,
      );
    }
    if (typeof entry?.tag !== "string"
      || !new RegExp(`^${prefixo}_[a-zA-Z0-9_-]+import fs from "node:fs";
import path from "node:path";
import { substituirArquivoAtomico } from "./arquivo-atomico.mjs";
import { fsyncDiretorio } from "./fsync-diretorio.mjs";
import { validarPastaMigracoes } from "./validar-migrations.mjs";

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

/**
 * Comandos de verificação são somente leitura: não devem declarar a pasta
 * íntegra quando há uma publicação interrompida. A recuperação mutável fica
 * reservada ao db:generate, que já serializa o lock e reconcilia o manifesto.
 */
export function exigirSemPublicacaoPendente(migrationsDir) {
  const arquivo = marcadorPath(migrationsDir);
  try {
    fs.lstatSync(arquivo);
  } catch (erro) {
    if (erro?.code === "ENOENT") return;
    throw erro;
  }
  throw new Error(
    "Existe manifesto de publicação Drizzle pendente. Este comando é somente leitura; "
    + "execute `npm run db:generate --workspace servidor` para recuperar/publicar a cadeia antes de validar.",
  );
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

/**
 * Remove o manifesto somente depois de sincronizar a decisão. Se a
 * sincronização da remoção falhar, tenta restaurar atomicamente os bytes
 * originais: a próxima execução ainda terá a pista de recuperação.
 */
export function limparPublicacaoPendente(migrationsDir, sincronizarDiretorio = fsyncDiretorio) {
  const destino = marcadorPath(migrationsDir);
  if (!fs.existsSync(destino)) return;
  const manifestoAnterior = fs.readFileSync(destino);
  fs.rmSync(destino, { force: true });
  try {
    sincronizarDiretorio(path.dirname(destino));
  } catch (erro) {
    try {
      substituirArquivoAtomico(destino, manifestoAnterior);
    } catch (erroRestauracao) {
      // substituirArquivoAtomico renomeia antes do fsync. Mesmo quando o
      // fsync falha, confira se o manifesto voltou a existir no namespace.
      if (!fs.existsSync(destino)) {
        throw new Error(
          "Falha ao sincronizar a remoção e não foi possível restaurar o manifesto de publicação pendente.",
          { cause: new AggregateError([erro, erroRestauracao]) },
        );
      }
    }
    throw new Error(
      "Falha ao sincronizar a remoção do manifesto; manifesto preservado para recuperação.",
      { cause: erro },
    );
  }
}

/**
 * Recupera queda abrupta entre a publicação dos artefatos e a troca do journal.
 * - Tag ausente no journal: os SQL/snapshots são órfãos desta tentativa e removidos.
 * - Tag presente no journal: o rename atômico já confirmou a publicação; preserva os artefatos.
 * Caminhos nunca são aceitos do manifesto — são derivados da tag validada.
 */
export function recuperarPublicacaoPendente(migrationsDir, sincronizarDiretorio = fsyncDiretorio) {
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

).test(entry.tag)) {
      throw new Error(
        `Journal contém tag incompatível com idx em ${local}; nenhum artefato foi removido e o manifesto foi preservado.`,
      );
    }
    if (idxsJournal.has(idx) || tagsJournal.has(entry.tag)) {
      throw new Error(
        `Journal contém idx/tag duplicado em ${local}; nenhum artefato foi removido e o manifesto foi preservado.`,
      );
    }
    idxsJournal.add(idx);
    tagsJournal.add(entry.tag);
  }

  const posicoesTag = journal.entries
    .map((entry, index) => entry?.tag === tag ? index : -1)
    .filter((index) => index >= 0);
  if (posicoesTag.length > 0
    && (posicoesTag.length !== 1 || posicoesTag[0] !== journal.entries.length - 1)) {
    throw new Error(
      `Manifesto pendente aponta para ${tag}, mas a tag não é única e última no journal; `
      + "manifesto preservado para intervenção manual.",
    );
  }
  const confirmada = posicoesTag.length === 1;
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
    // O snapshot é nomeado só pelo idx, não pela tag completa. Um manifesto
    // que aponta para uma tag ausente mas reutiliza o idx de uma migration
    // histórica apagaria o snapshot legítimo dessa migration. Falhar fechado
    // antes de remover qualquer artefato; manifesto pode estar corrompido.
    const idxDaTag = Number(tag.slice(0, 4));
    const ocupante = journal.entries.find((entry) =>
      Number.isSafeInteger(Number(entry?.idx)) && Number(entry.idx) === idxDaTag,
    );
    if (ocupante) {
      throw new Error(
        `Manifesto pendente aponta para ${tag}, mas o idx ${idxDaTag} já pertence à tag ${String(ocupante.tag)}; `
        + "nenhum artefato foi removido e o manifesto foi preservado para intervenção manual.",
      );
    }
    const diretoriosAlterados = new Set();
    for (const relativo of arquivosDaTag(tag)) {
      const caminho = path.join(migrationsDir, relativo);
      fs.rmSync(caminho, { force: true });
      diretoriosAlterados.add(path.dirname(caminho));
    }
    // O SQL fica na raiz e o snapshot em meta/: ambas as remoções precisam
    // estar duráveis antes de retirar o manifesto que permite repeti-las.
    for (const diretorio of diretoriosAlterados) sincronizarDiretorio(diretorio);
  }
  // A mera presença da tag não prova que o journal/SQL/snapshot formam
  // uma cadeia coerente. Só remova a única instrução de recuperação depois
  // que o validador integral confirmar o estado final, tanto após rollback
  // de órfãos quanto após uma publicação cujo rename do journal ocorreu.
  const integridade = validarPastaMigracoes(migrationsDir);
  if (!integridade.ok) {
    throw new Error(
      "Publicação pendente não foi reconciliada: a cadeia de migrations continua inválida; "
      + "manifesto preservado para nova tentativa/intervenção: "
      + integridade.erros.join("; "),
    );
  }

  limparPublicacaoPendente(migrationsDir, sincronizarDiretorio);
  return { encontrada: true, recuperada: !confirmada, confirmada };
}
