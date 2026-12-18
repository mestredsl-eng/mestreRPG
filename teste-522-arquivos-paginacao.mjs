// Regressão de escala e sigilo da Biblioteca de Arquivos.
// A paginação keyset precisa filtrar permissões no SQL antes do LIMIT.
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("522-arquivos-paginacao");
const BANCO = `${DIR}/mestre-rpg.db`;
const PORTA = await portaLivre();
const BASE = `http://127.0.0.1:${PORTA}`;
let proc;
let pass = 0;
let fail = 0;
const arquivosRouteSrc = readFileSync("servidor/src/routes/arquivos.ts", "utf8");
const blocoMapas = (() => {
  const i = arquivosRouteSrc.indexOf('arquivosRouter.get("/mapas"');
  const j = arquivosRouteSrc.indexOf('arquivosRouter.get("/:fileId"', i);
  return i >= 0 && j > i ? arquivosRouteSrc.slice(i, j) : "";
})();
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

  t("busca textual da Biblioteca mantém equivalência Unicode para maiúsculas acentuadas",
    (() => {
      const hi = arquivosRouteSrc.indexOf("function textoArquivoParaBuscaSql(");
      const he = arquivosRouteSrc.indexOf('arquivosRouter.get("/", requirePapel', hi);
      const helper = hi >= 0 && he > hi ? arquivosRouteSrc.slice(hi, he) : "";
      const i = arquivosRouteSrc.indexOf('arquivosRouter.get("/", requirePapel');
      const j = arquivosRouteSrc.indexOf('/** POST /api/campaigns/:cid/arquivos/upload', i);
      const bloco = i >= 0 && j > i ? arquivosRouteSrc.slice(i, j) : "";
      return helper.includes('["Á", "á"]') && helper.includes('["Ã", "ã"]') && helper.includes('["Ç", "ç"]')
        && bloco.includes("busca.toLowerCase().replace(")
        && bloco.includes("textoArquivoParaBuscaSql(files.displayName)")
        && bloco.includes("textoArquivoParaBuscaSql(files.fileName)")
        && bloco.includes("textoArquivoParaBuscaSql(files.description)");
    })(),
    arquivosRouteSrc.slice(0, 500));

  t("busca textual da Biblioteca usa ESCAPE SQL de um único caractere em todos os campos",
    (() => {
      const i = arquivosRouteSrc.indexOf('arquivosRouter.get("/", requirePapel');
      const j = arquivosRouteSrc.indexOf("/** POST /api/campaigns/:cid/arquivos/upload", i);
      const bloco = i >= 0 && j > i ? arquivosRouteSrc.slice(i, j) : "";
      const escape = "ESCAPE '" + "\\\\" + "'";
      const duplo = "ESCAPE '" + "\\\\\\\\" + "'";
      return (bloco.match(/ESCAPE/g) ?? []).length === 3
        && bloco.split(escape).length - 1 === 3
        && !bloco.includes(duplo);
    })(),
    arquivosRouteSrc.slice(0, 500));

  t("busca do catálogo de mapas preserva % e _ como caracteres literais",
    blocoMapas.includes("busca.toLowerCase().replace(/[\\\\%_]/g")
      && blocoMapas.includes(String.raw`ESCAPE '\\'`)
      && blocoMapas.includes(String.raw`ESCAPE '\\'`)
      && !blocoMapas.includes(String.raw`ESCAPE '\\\\'`),
    blocoMapas.slice(0, 700));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: `${DIR}/arquivos`, backups: `${DIR}/backups` });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Arquivos Paginados",
    ficha: false,
    jogadores: { um: "arquivos_jogador_um", dois: "arquivos_jogador_dois" },
    personagemMestre: false,
  });
  const db = abrirDb(BANCO);
  const ids = { publicos: [], privados: [], pendentes: [], rejeitados: [], buscaLiteral: [] };
  try {
    const agora = Date.now();
    const insert = db.prepare(`insert into files
      (id,campaign_id,folder_path,folder_id,display_name,description,category,status,
       storage_name,file_name,mime_type,size_bytes,uploaded_by,visibility,recipients,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const inserir = (data) => {
      const id = crypto.randomUUID();
      insert.run(
        id, c.campId, "/", data.folderId ?? null, data.displayName, data.description ?? null,
        data.category ?? "paginacao", data.status ?? "aprovado", null, data.fileName ?? `${id}.txt`,
        "text/plain", 1, data.uploadedBy, data.visibility ?? "publica",
        data.rawRecipients !== undefined
          ? data.rawRecipients
          : data.recipients == null ? null : JSON.stringify(data.recipients),
        data.createdAt ?? agora, data.createdAt ?? agora,
      );
      return id;
    };
    const transacao = db.transaction(() => {
      for (let i = 1; i <= 105; i += 1) {
        ids.publicos.push(inserir({
          displayName: `Arquivo público ${String(i).padStart(3, "0")}`,
          fileName: `publico-${String(i).padStart(3, "0")}.txt`,
          uploadedBy: c.adminId, category: "paginacao", createdAt: agora + i,
        }));
      }
      ids.buscaLiteral.push(
        inserir({ displayName: "Percentual 100% literal", uploadedBy: c.adminId, category: "busca-literal" }),
        inserir({ displayName: "Percentual 100X literal", uploadedBy: c.adminId, category: "busca-literal" }),
        inserir({ displayName: "Sublinhado_item literal", uploadedBy: c.adminId, category: "busca-literal" }),
        inserir({ displayName: "SublinhadoXitem literal", uploadedBy: c.adminId, category: "busca-literal" }),
      );
      ids.privados.push(
        inserir({ displayName: "Privado do Mestre", uploadedBy: c.adminId, visibility: "mestre", category: "sigilo" }),
        inserir({ displayName: "Selecionado jogador um por user", uploadedBy: c.adminId, visibility: "selecionada", recipients: [c.jogadores.um.id], category: "sigilo" }),
        inserir({ displayName: "Selecionado jogador um por membership", uploadedBy: c.adminId, visibility: "selecionada", recipients: [c.jogadores.um.membershipId], category: "sigilo" }),
        inserir({ displayName: "Selecionado jogador dois", uploadedBy: c.adminId, visibility: "selecionada", recipients: [c.jogadores.dois.id], category: "sigilo" }),
        inserir({ displayName: "Selecionado com JSON inválido", uploadedBy: c.adminId, visibility: "selecionada", rawRecipients: "{json-invalido", category: "sigilo" }),
        inserir({ displayName: "Selecionado com JSON escalar", uploadedBy: c.adminId, visibility: "selecionada", rawRecipients: JSON.stringify(c.jogadores.um.id), category: "sigilo" }),
        inserir({ displayName: "Selecionado com JSON objeto", uploadedBy: c.adminId, visibility: "selecionada", rawRecipients: JSON.stringify({ destinatario: c.jogadores.um.id }), category: "sigilo" }),
      );
      ids.pendentes.push(
        inserir({ displayName: "Pendente jogador um", uploadedBy: c.jogadores.um.id, status: "pendente", visibility: "publica", category: "pendente" }),
        inserir({ displayName: "Pendente jogador dois", uploadedBy: c.jogadores.dois.id, status: "pendente", visibility: "publica", category: "pendente" }),
      );
      ids.rejeitados.push(
        inserir({ displayName: "Rejeitado jogador um", uploadedBy: c.jogadores.um.id, status: "rejeitado", visibility: "publica", category: "rejeitado" }),
        inserir({ displayName: "Rejeitado jogador dois", uploadedBy: c.jogadores.dois.id, status: "rejeitado", visibility: "publica", category: "rejeitado" }),
      );
    });
    transacao();
  } finally {
    db.close();
  }

  const R = (cookie, query = "") => req(BASE, "GET", `/campaigns/${c.campId}/arquivos${query}`, { cookie });
  const legado = await R(c.cookieMestre);
  t("sem limite explícito preserva contrato legado com biblioteca completa",
    legado.status === 200 && legado.json?.arquivos?.length > 50 && legado.json?.nextCursor === null,
    `status=${legado.status}; arquivos=${legado.json?.arquivos?.length}; cursor=${legado.json?.nextCursor}`);
  const limiteFracionado = await R(c.cookieMestre, "?limite=1.5");
  t("limite fracionário é rejeitado como 400 sem erro interno",
    limiteFracionado.status === 400 && limiteFracionado.json?.erro === "limite_invalido",
    JSON.stringify(limiteFracionado.json));

  const limiteVazio = await R(c.cookieMestre, "?limite=");
  t("limite vazio é rejeitado como 400 em vez de virar página implícita", limiteVazio.status === 400 && limiteVazio.json?.erro === "limite_invalido");
  const limiteZero = await R(c.cookieMestre, "?limite=0");
  t("limite zero é rejeitado como 400", limiteZero.status === 400 && limiteZero.json?.erro === "limite_invalido");
  const limiteAcimaMaximo = await R(c.cookieMestre, "?limite=201");
  t("limite acima do máximo é rejeitado como 400", limiteAcimaMaximo.status === 400 && limiteAcimaMaximo.json?.erro === "limite_invalido");
  const buscaRepetida = await R(c.cookieMestre, "?q=um&q=dois&limite=10");
  t("parâmetros de busca repetidos são rejeitados como 400", buscaRepetida.status === 400 && buscaRepetida.json?.erro === "filtro_invalido");
  const buscaLonga = await R(c.cookieMestre, `?q=${"a".repeat(121)}&limite=10`);
  t("busca acima de 120 caracteres é rejeitada como 400", buscaLonga.status === 400 && buscaLonga.json?.erro === "filtro_invalido");
  const categoriaRepetida = await R(c.cookieMestre, "?categoria=a&categoria=b&limite=10");
  t("categoria repetida é rejeitada como 400 em vez de ignorar o filtro", categoriaRepetida.status === 400 && categoriaRepetida.json?.erro === "filtro_invalido");
  const statusInvalido = await R(c.cookieMestre, "?status=qualquer&limite=10");
  t("status inválido é rejeitado como 400", statusInvalido.status === 400 && statusInvalido.json?.erro === "filtro_invalido");

  const buscaPercentualLiteral = await R(c.cookieMestre, "?q=100%25&limite=10");
  t("percentual na busca é literal e não funciona como curinga LIKE",
    buscaPercentualLiteral.status === 200
      && buscaPercentualLiteral.json?.arquivos?.length === 1
      && buscaPercentualLiteral.json.arquivos[0].displayName === "Percentual 100% literal",
    JSON.stringify(buscaPercentualLiteral.json?.arquivos?.map((a) => a.displayName)));
  const buscaSublinhadoLiteral = await R(c.cookieMestre, "?q=%5Fitem&limite=10");
  t("sublinhado na busca é literal e não funciona como curinga LIKE",
    buscaSublinhadoLiteral.status === 200
      && buscaSublinhadoLiteral.json?.arquivos?.length === 1
      && buscaSublinhadoLiteral.json.arquivos[0].displayName === "Sublinhado_item literal",
    JSON.stringify(buscaSublinhadoLiteral.json?.arquivos?.map((a) => a.displayName)));

  const primeira = await R(c.cookieMestre, "?categoria=paginacao&limite=20&pasta=raiz");
  t("primeira página limita arquivos sem varrer a biblioteca inteira", primeira.status === 200 && primeira.json?.arquivos?.length === 20,
    JSON.stringify(primeira.json?.arquivos?.length));
  t("primeira página traz cursor", typeof primeira.json?.nextCursor === "string" && primeira.json.nextCursor.length > 0);

  const todos = [...(primeira.json?.arquivos ?? [])];
  let cursor = primeira.json?.nextCursor ?? null;
  const vistos = new Set(todos.map((x) => x.id));
  let paginaCount = 1;
  while (cursor && paginaCount < 20) {
    const pagina = await R(c.cookieMestre, `?categoria=paginacao&limite=20&pasta=raiz&cursor=${encodeURIComponent(cursor)}`);
    if (pagina.status !== 200) throw new Error(`página ${paginaCount + 1} falhou: ${JSON.stringify(pagina.json)}`);
    for (const item of pagina.json.arquivos) {
      if (vistos.has(item.id)) throw new Error(`arquivo duplicado entre páginas: ${item.id}`);
      vistos.add(item.id); todos.push(item);
    }
    cursor = pagina.json.nextCursor;
    paginaCount += 1;
  }
  t("cursor percorre todos os 105 arquivos públicos sem repetição", todos.length === 105 && cursor === null,
    `total=${todos.length}; páginas=${paginaCount}`);

  const cursorComDataForaDoIntervalo = Buffer.from(JSON.stringify({
    // Inteiro seguro, porém fora do intervalo temporal de Date.
    ms: Number.MAX_SAFE_INTEGER, id: "cursor-forjado",
  })).toString("base64url");
  const cursorInvalido = await R(c.cookieMestre, `?cursor=${encodeURIComponent(cursorComDataForaDoIntervalo)}`);
  t("cursor com timestamp fora do intervalo é rejeitado como 400, sem erro interno",
    cursorInvalido.status === 400 && cursorInvalido.json?.erro === "cursor_invalido",
    JSON.stringify(cursorInvalido.json));

  const cursorVazio = await R(c.cookieMestre, "?cursor=");
  t("cursor vazio é rejeitado como 400 sem reiniciar a primeira página",
    cursorVazio.status === 400 && cursorVazio.json?.erro === "cursor_invalido",
    JSON.stringify(cursorVazio.json));
  const cursorDuplicado = await R(c.cookieMestre, "?cursor=abc&cursor=def");
  t("parâmetros cursor repetidos são rejeitados como 400",
    cursorDuplicado.status === 400 && cursorDuplicado.json?.erro === "cursor_invalido",
    JSON.stringify(cursorDuplicado.json));
  const cursorExcessivo = await R(c.cookieMestre, `?cursor=${"a".repeat(301)}`);
  t("cursor acima de 300 caracteres é rejeitado como 400",
    cursorExcessivo.status === 400 && cursorExcessivo.json?.erro === "cursor_invalido",
    JSON.stringify(cursorExcessivo.json));

  const busca = await R(c.cookieMestre, "?q=Arquivo%20público%20042&limite=50");
  t("busca no servidor encontra arquivo fora da primeira página", busca.status === 200
    && busca.json?.arquivos?.length === 1
    && busca.json.arquivos[0].id === ids.publicos[41]);

  const jogadorUm = await R(c.jogadores.um.cookie, "?categoria=sigilo&limite=50&pasta=raiz");
  const nomesUm = new Set((jogadorUm.json?.arquivos ?? []).map((x) => x.displayName));
  t("jogador vê arquivo selecionado para userId ou membershipId",
    nomesUm.has("Selecionado jogador um por user") && nomesUm.has("Selecionado jogador um por membership"));
  t("JSON inválido, escalar ou objeto não concede visibilidade selecionada",
    !nomesUm.has("Selecionado com JSON inválido")
      && !nomesUm.has("Selecionado com JSON escalar")
      && !nomesUm.has("Selecionado com JSON objeto"));
  t("recipients inválidos não derrubam a listagem nem revelam arquivos",
    jogadorUm.status === 200
      && !nomesUm.has("Selecionado com JSON inválido")
      && !nomesUm.has("Selecionado com JSON escalar")
      && !nomesUm.has("Selecionado com JSON objeto"));
  t("jogador não recebe arquivo privado do Mestre nem seleção alheia",
    !nomesUm.has("Privado do Mestre") && !nomesUm.has("Selecionado jogador dois"));

  const jogadorDois = await R(c.jogadores.dois.cookie, "?q=Selecionado%20jogador%20um&limite=50");
  t("busca não revela título de arquivo selecionado para outro jogador",
    jogadorDois.status === 200 && jogadorDois.json?.arquivos?.length === 0);

  const filaUm = await R(c.jogadores.um.cookie, "?status=pendente&limite=50");
  t("jogador só vê próprio envio pendente",
    filaUm.status === 200 && filaUm.json?.arquivos?.length === 1
      && filaUm.json.arquivos[0].id === ids.pendentes[0]);
  const filaMestre = await R(c.cookieMestre, "?status=pendente&limite=1");
  t("Mestre vê pendentes de todos os remetentes e recebe cursor",
    filaMestre.status === 200 && filaMestre.json?.arquivos?.length === 1
      && typeof filaMestre.json?.nextCursor === "string");

  const rejeitadosUm = await R(c.jogadores.um.cookie, "?status=rejeitado&limite=50");
  const rejeitadosDois = await R(c.jogadores.dois.cookie, "?status=rejeitado&limite=50");
  const rejeitadosMestre = await R(c.cookieMestre, "?status=rejeitado&limite=50");
  t("rejeitados permanecem privados para o remetente e Mestre",
    rejeitadosUm.status === 200 && rejeitadosUm.json?.arquivos?.length === 1
      && rejeitadosUm.json.arquivos[0].id === ids.rejeitados[0]
      && rejeitadosDois.status === 200 && rejeitadosDois.json?.arquivos?.length === 1
      && rejeitadosDois.json.arquivos[0].id === ids.rejeitados[1]
      && rejeitadosMestre.status === 200 && rejeitadosMestre.json?.arquivos?.length === 2);

  const downloadAlheio = await req(BASE, "GET",
    `/campaigns/${c.campId}/arquivos/${ids.privados[3]}`,
    { cookie: c.jogadores.um.cookie });
  t("download continua negado mesmo fora da listagem paginada",
    downloadAlheio.status === 403);

  console.log(`Arquivos paginados: ${pass} aprovadas; ${fail} falhas.`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
if (fail) process.exitCode = 1;
