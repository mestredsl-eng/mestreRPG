import fs from "node:fs";
import path from "node:path";

const ZERO_ID = "00000000-0000-0000-0000-000000000000";
const MAPAS_SCHEMA = new Set([
  "tables", "columns", "indexes", "foreignKeys", "compositePrimaryKeys",
  "uniqueConstraints", "checkConstraints", "views", "enums", "schemas",
]);

function lerJson(arquivo, rotulo) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch (erro) {
    throw new Error(`${rotulo} inválido em ${arquivo}: ${erro.message}`);
  }
}

function escreverJson(arquivo, valor) {
  fs.writeFileSync(arquivo, `${JSON.stringify(valor, null, 2)}\n`, "utf8");
}

/** Assinatura estrutural do formato Drizzle; chaves de tabelas/colunas/
 *  índices variam entre migrations, então os mapas são comparados como
 *  coleções e cada descriptor é percorrido (não só o primeiro). */
function assinaturaDeFormato(valor, caminho = "$", saida = new Set()) {
  if (Array.isArray(valor)) {
    saida.add(`${caminho}[]`);
    for (const item of valor) assinaturaDeFormato(item, `${caminho}[]`, saida);
    return saida;
  }
  if (valor === null) {
    saida.add(`${caminho}:null`);
    return saida;
  }
  if (typeof valor !== "object") {
    saida.add(`${caminho}:${typeof valor}`);
    return saida;
  }

  for (const [chave, filho] of Object.entries(valor)) {
    const proximo = `${caminho}.${chave}`;
    if (MAPAS_SCHEMA.has(chave) && filho && typeof filho === "object" && !Array.isArray(filho)) {
      saida.add(`${proximo}{map}`);
      for (const valorMapa of Object.values(filho)) {
        assinaturaDeFormato(valorMapa, `${proximo}.*`, saida);
      }
    } else {
      saida.add(proximo);
      assinaturaDeFormato(filho, proximo, saida);
    }
  }
  return saida;
}

function validarCompatibilidadeDeFormato(snapshot, referencia, nome) {
  const formaBase = assinaturaDeFormato(referencia);
  const formaAtual = assinaturaDeFormato(snapshot);
  const extras = [...formaAtual].filter((item) => !formaBase.has(item));
  const ausentes = [...formaBase].filter((item) => !formaAtual.has(item));
  if (extras.length || ausentes.length) {
    throw new Error(
      `Snapshot v7 ${nome} não é estruturalmente compatível com o formato SQLite v6 do Kit 0.31.x; `
      + `extras=[${extras.slice(0, 16).join(", ")}], `
      + `ausentes=[${ausentes.slice(0, 16).join(", ")}].`,
    );
  }
}

/**
 * Drizzle Kit 0.31.x só entende snapshot SQLite v6. O repositório usa
 * v7, cujo payload SQLite foi comparado estruturalmente com v6. Esta
 * ponte altera temporariamente APENAS o campo version numa cópia
 * descartável. Bytes originais dos snapshots v7 são restaurados depois.
 */
export function prepararSnapshotsV7ParaKitLegado(migrationsDir) {
  const meta = path.join(migrationsDir, "meta");
  const journalPath = path.join(meta, "_journal.json");
  const journalBytes = fs.readFileSync(journalPath);
  const journal = lerJson(journalPath, "Journal");
  if (!Array.isArray(journal?.entries)) throw new Error("Journal sem entries.");

  const v6Entry = journal.entries.find((entry) => String(entry.version) === "6");
  if (!v6Entry) throw new Error("Não há snapshot SQLite v6 de referência para validar a ponte.");
  const v6Nome = `${String(v6Entry.idx).padStart(4, "0")}_snapshot.json`;
  const v6 = lerJson(path.join(meta, v6Nome), "Snapshot de referência v6");
  if (String(v6.version) !== "6" || v6.dialect !== "sqlite") {
    throw new Error("Snapshot de referência não é SQLite v6.");
  }

  const versoesOriginais = new Map();
  const bytesSnapshotsV7 = new Map();
  const snapshotsV7 = [];

  for (const entry of journal.entries) {
    const idx = Number(entry.idx);
    if (!Number.isSafeInteger(idx) || idx < 0) throw new Error("Journal contém idx inválido durante a ponte.");
    const versao = String(entry.version);
    versoesOriginais.set(idx, versao);
    if (versao === "6") continue;
    if (versao !== "7") throw new Error(`Versão de journal não suportada pela ponte: ${versao} (idx ${idx}).`);

    const nome = `${String(idx).padStart(4, "0")}_snapshot.json`;
    const arquivo = path.join(meta, nome);
    const bytesOriginais = fs.readFileSync(arquivo);
    const snapshot = lerJson(arquivo, "Snapshot v7");
    if (String(snapshot.version) !== "7" || snapshot.dialect !== "sqlite") {
      throw new Error(`Snapshot/journal v7 divergentes em ${nome}.`);
    }
    validarCompatibilidadeDeFormato(snapshot, v6, nome);

    bytesSnapshotsV7.set(idx, bytesOriginais);
    snapshot.version = "6";
    escreverJson(arquivo, snapshot);
    entry.version = "6";
    snapshotsV7.push(idx);
  }

  escreverJson(journalPath, journal);
  return {
    journalEntriesAntes: journal.entries.length,
    journalBytes,
    versoesOriginais,
    bytesSnapshotsV7,
    snapshotsV7,
    v6Referencia: v6,
  };
}

/** Restaura byte a byte todos os snapshots históricos v7. Snapshots
 *  recém-gerados pelo Kit 0.31.x são promovidos a v7 após validação de
 *  formato; snapshots históricos v6 permanecem intocados. */
export function restaurarSnapshotsV7AposKitLegado(migrationsDir, ponte) {
  const meta = path.join(migrationsDir, "meta");
  const journalPath = path.join(meta, "_journal.json");
  const journal = lerJson(journalPath, "Journal após geração");
  if (!Array.isArray(journal?.entries)) throw new Error("Journal gerado sem entries.");

  const novas = journal.entries.length - ponte.journalEntriesAntes;
  if (novas < 0 || novas > 1) {
    throw new Error(`O Kit legado alterou a quantidade de entradas inesperadamente: ${novas}.`);
  }

  for (const entry of journal.entries) {
    const idx = Number(entry.idx);
    const original = ponte.versoesOriginais.get(idx);
    const nome = `${String(idx).padStart(4, "0")}_snapshot.json`;
    const arquivo = path.join(meta, nome);

    if (original === "7") {
      const originalBytes = ponte.bytesSnapshotsV7.get(idx);
      if (!originalBytes) throw new Error(`Snapshot v7 original não preservado: ${nome}.`);
      fs.writeFileSync(arquivo, originalBytes);
      entry.version = "7";
      continue;
    }

    const snapshot = lerJson(arquivo, "Snapshot após geração");
    if (original === "6") {
      if (String(snapshot.version) !== "6" || String(entry.version) !== "6") {
        throw new Error(`Snapshot histórico v6 foi alterado inesperadamente: ${nome}.`);
      }
      continue;
    }

    // Entrada nova: o Kit 0.31.11 deve gerar em v6. Só elevamos para
    // v7 depois de validar que o payload usa o mesmo formato estrutural.
    if (original === undefined) {
      if (String(snapshot.version) !== "6" || String(entry.version) !== "6") {
        throw new Error(`O Kit não produziu snapshot/journal v6 compatível para ${nome}.`);
      }
      validarCompatibilidadeDeFormato(snapshot, ponte.v6Referencia, nome);
      snapshot.version = "7";
      entry.version = "7";
      escreverJson(arquivo, snapshot);
      continue;
    }

    throw new Error(`Versão histórica inesperada em idx ${idx}: ${original}.`);
  }

  if (novas === 0) {
    // Sem mudança: preserva até os bytes do journal original.
    fs.writeFileSync(journalPath, ponte.journalBytes);
  } else {
    escreverJson(journalPath, journal);
  }
  return { novas, journal };
}
