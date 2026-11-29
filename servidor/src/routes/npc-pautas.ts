// Rotas das pautas editoriais NPC (#411 — contrato TG 7259342819):
//   POST   /npc/pautas              cria pauta {eventoRef, personagemId}
//   GET    /npc/pautas?status=      lista pautas da campanha
//   POST   /npc/pautas/:id/avancar  {para} com CAS de status
//   POST   /npc/pautas/:id/publicar {titulo?, corpo?, natureza?, orgaoId?}
// Mestre-only em todos os métodos — NPC nunca se auto-atribui pauta.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requirePapel } from "../lib/permissoes.js";
import {
  avancarPauta, criarPauta, listarPautas, obterPauta, publicarPauta, type PautaRow,
} from "../lib/npc-pautas.js";

export const npcPautasRouter = Router({ mergeParams: true });

const campanhaId = (req: Request) => req.params.campaignId as string;
const usuarioId = (req: Request) => req.usuario!.id;

function erroHttp(res: Response, status: number, erro: string) {
  res.status(status).json({ erro });
}

const criarSchema = z.object({
  eventoRef: z.string().trim().min(1).max(120),
  personagemId: z.string().trim().min(1).max(80),
}).strict();

const avancarSchema = z.object({
  para: z.enum(["em_apuracao", "pronta", "descartada"]),
}).strict();

const publicarSchema = z.object({
  titulo: z.string().trim().min(1).max(200).optional(),
  corpo: z.string().min(1).max(50_000).optional(),
  natureza: z.enum(["reportagem", "comunicado"]).optional(),
  orgaoId: z.string().trim().min(1).max(80).optional(),
}).strict();

function pautaJson(p: PautaRow) {
  return {
    id: p.id, eventoRef: p.eventoRef, personagemId: p.personagemId,
    status: p.status, publicacaoId: p.publicacaoId,
    criadoPor: p.criadoPor, publicadaEm: p.publicadaEm,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

/** Mapeamento código de domínio → HTTP (4xx sempre; nunca 500 para
 *  rejeição de regra). */
function statusDe(codigo: string): number {
  if (codigo === "pauta_inexistente" || codigo === "fonte_inexistente"
    || codigo === "correcao_alvo_inexistente") return 404;
  if (codigo === "evento_ref_invalido" || codigo === "natureza_invalida"
    || codigo === "texto_incompleto" || codigo === "titulo_invalido"
    || codigo === "corpo_invalido" || codigo === "fonte_ref_obrigatoria"
    || codigo === "html_nao_permitido" || codigo === "esquema_nao_permitido"
    || codigo === "heading_fora_do_subconjunto" || codigo === "personagem_invalido") return 400;
  return 409; // conflitos de estado/gate/fonte/teto/ciclo
}

npcPautasRouter.post("/pautas", requirePapel("mestre"), (req, res) => {
  const body = criarSchema.safeParse(req.body);
  if (!body.success) { erroHttp(res, 400, "dados_invalidos"); return; }
  const r = criarPauta(campanhaId(req), usuarioId(req), body.data);
  if (!r.ok) { erroHttp(res, statusDe(r.codigo), r.codigo); return; }
  res.status(r.replay ? 200 : 201).json({ pauta: pautaJson(r.valor), replay: !!r.replay });
});

npcPautasRouter.get("/pautas", requirePapel("mestre"), (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  res.json({ pautas: listarPautas(campanhaId(req), status).map(pautaJson) });
});

npcPautasRouter.get("/pautas/:id", requirePapel("mestre"), (req, res) => {
  const pauta = obterPauta(campanhaId(req), req.params.id);
  if (!pauta) { erroHttp(res, 404, "pauta_inexistente"); return; }
  res.json({ pauta: pautaJson(pauta) });
});

npcPautasRouter.post("/pautas/:id/avancar", requirePapel("mestre"), (req, res) => {
  const body = avancarSchema.safeParse(req.body);
  if (!body.success) { erroHttp(res, 400, "dados_invalidos"); return; }
  const r = avancarPauta(campanhaId(req), req.params.id, body.data.para, usuarioId(req));
  if (!r.ok) { erroHttp(res, statusDe(r.codigo), r.codigo); return; }
  res.json({ pauta: pautaJson(r.valor) });
});

npcPautasRouter.post("/pautas/:id/publicar", requirePapel("mestre"), (req, res) => {
  const body = publicarSchema.safeParse(req.body ?? {});
  if (!body.success) { erroHttp(res, 400, "dados_invalidos"); return; }
  const r = publicarPauta(campanhaId(req), req.params.id, usuarioId(req), body.data);
  if (!r.ok) { erroHttp(res, statusDe(r.codigo), r.codigo); return; }
  res.status(r.replay ? 200 : 201).json({ pauta: pautaJson(r.valor), replay: !!r.replay });
});
