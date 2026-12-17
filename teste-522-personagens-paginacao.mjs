// Regressão de performance — diretório de Personagens usa paginação keyset
// e busca no servidor, sem transferir toda a população NPC na primeira carga.
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("522-personagens-paginacao");
const BANCO = `${DIR}/banco/mestre-rpg.db`;
const ARQ = `${DIR}/arquivos/campanhas`;
const BKS = `${DIR}/backups`;
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let pass = 0;
let fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};
const corridasUi = readFileSync("site/src/paginas/Corridas.tsx", "utf8");
const trabalhoUi = readFileSync("site/src/paginas/Trabalho.tsx", "utf8");
const orgaosUi = readFileSync("site/src/paginas/Orgaos.tsx", "utf8");
t("Corridas usa paginação de personagens com cursor e guarda de geração",
  /const \[buscaPersonagens, setBuscaPersonagens\] = useState\(""\);/.test(corridasUi)
    && /const \[cursorPersonagens, setCursorPersonagens\] = useState<string \| null>\(null\);/.test(corridasUi)
    && /const geracaoPersonagens = useRef\(0\);/.test(corridasUi)
    && /const carregarPersonagens = useCallback\(async \(termo = \"\"\) => \{/.test(corridasUi)
    && /const geracao = geracaoPersonagens\.current;/.test(corridasUi)
    && /if \(geracao !== geracaoPersonagens\.current\) return;/.test(corridasUi)
    && /setPersonagens\(\(atuais\) => \{[\s\S]*const porId = new Map\(atuais\.map\(\(p\) => \[p\.id, p\] as const\)\);[\s\S]*for \(const personagem of pagina\.personagens\) porId\.set\(personagem\.id, personagem\);\s*return \[\.\.\.porId\.values\(\)\];/.test(corridasUi));
t("Corridas descarta resposta de carregamento antiga ao trocar offset/campanha",
  /const minhaGeracao = \+\+geracaoCarregamento\.current;/.test(corridasUi)
    && /const vigente = \(\) => montado\.current && geracaoCarregamento\.current === minhaGeracao;/.test(corridasUi)
    && /if \(!vigente\(\)\) return;?[\s\S]{0,180}setLugares\(l\.lugares\);[\s\S]{0,250}setCorridas\(r\.corridas\);/.test(corridasUi)
    && /if \(vigente\(\)\) setCarregando\(false\);/.test(corridasUi));
t("fila de chamadas descarta resposta antiga após recarga ou troca de campanha",
  /const minhaGeracaoOfertas = \+\+geracaoOfertas\.current;/.test(corridasUi)
    && /if \(!vigente\(\)\) return;[\s\S]{0,180}setAbertas\(fila\.corridas\);/.test(corridasUi)
    && /if \(vigente\(\)\) setCarregandoMaisAbertas\(false\);/.test(corridasUi));
t("Órgãos reativa a guarda de montagem no setup do StrictMode",
  orgaosUi.includes("montado.current = true;")
    && orgaosUi.includes("return () => { montado.current = false; };"));

const guardasMontagemTrabalho = trabalhoUi.match(
  /useEffect\(\(\) => \{(?:(?!useEffect\(|}, \[\]\);)[\s\S])*?montado\.current = true;(?:(?!useEffect\(|}, \[\]\);)[\s\S])*?return \(\) => \{ montado\.current = false; \};(?:(?!useEffect\(|}, \[\]\);)[\s\S])*?\}, \[\]\);/g,
) ?? [];
t("Trabalho reativa as duas guards de montagem no setup do StrictMode",
  guardasMontagemTrabalho.length === 2);


try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    ficha: false,
    jogadores: { leitor: "jogador_lista" },
    personagemMestre: false,
  });
  const nomes = ["NPC Alpha", "NPC Beta", "NPC Gamma"];
  const banco = abrirDb(BANCO);
  const ids = [];
  try {
    const agora = Date.now();
    for (const nome of nomes) {
      const id = crypto.randomUUID();
      banco.prepare(`insert into characters
        (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, c.campId, c.membMestre, null, nome,
        JSON.stringify({ __npcVisivel: { visivel: true } }), JSON.stringify({}),
        "aprovada", 1, agora, agora,
      );
      ids.push(id);
    }
  } finally {
    banco.close();
  }
  const idJogador = c.novoPersonagem(c.jogadores.leitor.membershipId, "Personagem do Jogador");
  const listar = (query = "") => req(
    BASE, "GET", `/campaigns/${c.campId}/characters${query}`, { cookie: c.cookieMestre },
  );

  const limiteFracionado = await listar("?limite=1.5");
  t("limite fracionário é rejeitado como 400 sem erro interno",
    limiteFracionado.status === 400 && limiteFracionado.json?.erro === "limite_invalido",
    JSON.stringify(limiteFracionado.json));

  const limiteTexto = await listar("?limite=abc");
  t("limite não numérico é rejeitado como 400 em vez de abrir lista legada",
    limiteTexto.status === 400 && limiteTexto.json?.erro === "limite_invalido",
    JSON.stringify(limiteTexto.json));
  const limiteRepetido = await listar("?limite=2&limite=3");
  t("parâmetros limite repetidos são rejeitados como 400",
    limiteRepetido.status === 400 && limiteRepetido.json?.erro === "limite_invalido",
    JSON.stringify(limiteRepetido.json));
  const cursorVazio = await listar("?cursor=");
  t("cursor vazio é rejeitado como 400 sem devolver lista integral",
    cursorVazio.status === 400 && cursorVazio.json?.erro === "cursor_invalido",
    JSON.stringify(cursorVazio.json));
  const cursorRepetido = await listar("?cursor=abc&cursor=def");
  t("parâmetros cursor repetidos são rejeitados como 400",
    cursorRepetido.status === 400 && cursorRepetido.json?.erro === "cursor_invalido",
    JSON.stringify(cursorRepetido.json));
  const cursorLongo = await listar(`?cursor=${"A".repeat(257)}`);
  t("cursor acima de 256 caracteres é rejeitado como 400",
    cursorLongo.status === 400 && cursorLongo.json?.erro === "cursor_invalido",
    JSON.stringify(cursorLongo.json));
  const cursorMalformado = await listar(`?cursor=${encodeURIComponent(Buffer.from("cursor-adulterado").toString("base64"))}`);
  t("cursor base64 sem payload válido é rejeitado como 400",
    cursorMalformado.status === 400 && cursorMalformado.json?.erro === "cursor_invalido",
    JSON.stringify(cursorMalformado.json));

  const primeira = await listar("?limite=2");
  t("primeira página respeita limite 2", primeira.status === 200 && primeira.json?.personagens?.length === 2,
    JSON.stringify(primeira.json));
  t("primeira página entrega cursor quando existem mais registros",
    typeof primeira.json?.nextCursor === "string" && primeira.json.nextCursor.length > 0);

  const cursor = encodeURIComponent(primeira.json?.nextCursor ?? "");
  const segunda = await listar(`?limite=2&cursor=${cursor}`);
  const idsPrimeira = new Set((primeira.json?.personagens ?? []).map((p) => p.id));
  const idsSegunda = (segunda.json?.personagens ?? []).map((p) => p.id);
  t("segunda página não repete personagens da primeira",
    segunda.status === 200 && idsSegunda.length === 2
      && idsSegunda.every((id) => !idsPrimeira.has(id)),
    JSON.stringify(idsSegunda));
  t("cursor termina ao alcançar o fim do conjunto",
    segunda.json?.nextCursor === null);

  const buscaNome = await listar("?limite=100&q=NPC%20Beta");
  t("busca server-side encontra nome sem carregar a população inteira",
    buscaNome.status === 200 && buscaNome.json?.personagens?.length === 1
      && buscaNome.json.personagens[0].id === ids[1],
    JSON.stringify(buscaNome.json?.personagens?.map((p) => p.name)));

  const buscaTitular = await listar("?limite=100&q=jogador_lista");
  t("busca server-side também encontra o titular pelo username",
    buscaTitular.status === 200 && buscaTitular.json?.personagens?.some((p) => p.id === idJogador),
    JSON.stringify(buscaTitular.json?.personagens?.map((p) => p.name)));

  const buscaNpcPublico = await req(
    BASE, "GET", `/campaigns/${c.campId}/characters?limite=100&q=NPC%20Beta`,
    { cookie: c.jogadores.leitor.cookie },
  );
  t("jogador encontra NPC público pelo nome", buscaNpcPublico.status === 200
    && buscaNpcPublico.json?.personagens?.length === 1
    && buscaNpcPublico.json.personagens[0].id === ids[1]);

  const buscaContaMestreEmNpc = await req(
    BASE, "GET", `/campaigns/${c.campId}/characters?limite=100&q=mestre_teste`,
    { cookie: c.jogadores.leitor.cookie },
  );
  t("busca de jogador não revela NPCs pela identidade mascarada do Mestre",
    buscaContaMestreEmNpc.status === 200 && buscaContaMestreEmNpc.json?.personagens?.length === 0,
    JSON.stringify(buscaContaMestreEmNpc.json?.personagens?.map((p) => p.name)));

  const filtroJogador = await listar("?limite=100&tipo=jogador");
  t("filtro por jogador não mistura NPCs",
    filtroJogador.status === 200
      && filtroJogador.json?.personagens?.some((p) => p.id === idJogador)
      && filtroJogador.json.personagens.every((p) => !p.isNpc));
  const filtroNpc = await listar("?limite=100&tipo=npc");
  t("filtro por NPC retorna somente habitantes NPC",
    filtroNpc.status === 200
      && filtroNpc.json?.personagens?.length === 3
      && filtroNpc.json.personagens.every((p) => p.isNpc));

  console.log(`Personagens paginados: ${pass} aprovadas; ${fail} falhas.`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
if (fail) process.exitCode = 1;
