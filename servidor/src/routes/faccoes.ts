import { randomUUID, createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, factionAccessGrants, factionDossiers, factionDossierEvents,
  factionEvidence, factionKnowledge, factionMembers, factions, internetPublicacoes, npcMemoria, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { registrarEventoDossieNaTx, reavaliarDossieNaTx } from "../lib/exp2-dossies.js";
import { requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import type { Tx } from "../lib/titularidade.js";
import { CHAVE_CONHECIMENTO_EXISTENCIA, idsFaccoesVisiveisParaPersonagemNaTx, mestreAtivoNaTx, membershipAtivaNaTx, projetarFaccaoNaTx } from "../lib/faccoes.js";

const db = getDb();
export const faccoesRouter = Router({ mergeParams: true });
faccoesRouter.use(requireAuth);
const cid = (req: Request) => req.params.campaignId as string;
const atual = (req: Request) => req.membership as MembershipInfo;
const actorId = (req: Request) => req.usuario!.id;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function membershipAtualNaTx(tx: Tx, req: Request) {
  const snapshot = atual(req);
  return membershipAtivaNaTx(tx,{
    membershipId:snapshot.id,
    campaignId:cid(req),
    userId:actorId(req),
  });
}
function mestreAtualNaTx(tx: Tx, req: Request): boolean {
  const snapshot=atual(req);
  return mestreAtivoNaTx(tx,{
    membershipId:snapshot.id,
    campaignId:cid(req),
    userId:actorId(req),
  });
}
function erro(res: Response, status: number, codigo: string) { return res.status(status).json({ erro: codigo }); }
function auditar(tx: Tx, req: Request, action: string, detail: Record<string,unknown>) {
  tx.insert(auditLogs).values({
    id:randomUUID(), actorId:actorId(req), campaignId:cid(req), guildId:null,
    action, detail, createdAt:new Date(),
  }).run();
}

const pagina = z.object({
  limite:z.coerce.number().int().min(1).max(100).default(30),
  cursor:z.string().min(1).max(100).optional(),
  characterId:z.string().min(1).max(128).optional(),
});
faccoesRouter.get("/", requirePapel("mestre","jogador"), (req,res) => {
  const parsed=pagina.safeParse({
    limite:req.query.limite,cursor:req.query.cursor,characterId:req.query.characterId,
  });
  if(!parsed.success) return erro(res,400,"paginacao_invalida");
  const saida=db.transaction(tx => {
    const m=membershipAtualNaTx(tx,req);
    if(!m || (m.role!=="mestre" && m.role!=="jogador")) {
      return {ok:false as const,status:403,erro:"Sem acesso"};
    }
    const filtros=[eq(factions.campaignId,cid(req))];
    if(m.role!=="mestre") {
      if(!parsed.data.characterId) {
        return {ok:false as const,status:400,erro:"personagem_obrigatorio"};
      }
      const visiveis=idsFaccoesVisiveisParaPersonagemNaTx(tx,{
        campaignId:cid(req),membershipId:m.id,characterId:parsed.data.characterId,
      });
      if(!visiveis) {
        return {ok:false as const,status:404,erro:"personagem_nao_elegivel"};
      }
      if(visiveis.length===0) return {ok:true as const,role:m.role,rows:[]};
      filtros.push(inArray(factions.id,visiveis));
    }
    if(parsed.data.cursor) filtros.push(gt(factions.id,parsed.data.cursor));
    const rows=tx.select().from(factions).where(and(...filtros))
      .orderBy(asc(factions.id)).limit(parsed.data.limite+1).all();
    return {ok:true as const,role:m.role,rows};
  });
  if(!saida.ok) return erro(res,saida.status,saida.erro);
  const mais=saida.rows.length>parsed.data.limite;
  const itens=saida.rows.slice(0,parsed.data.limite);
  res.json({
    faccoes:itens.map(f=>saida.role==="mestre"?f:{
      id:f.id,name:f.name,category:f.category,discoveryScope:f.discoveryScope,status:f.status,
    }),
    proximoCursor:mais?itens.at(-1)?.id??null:null,
  });
});
faccoesRouter.get("/:factionId/visao",requirePapel("mestre","jogador"),(req,res)=>{
  const characterId=typeof req.query.characterId==="string"?req.query.characterId:null;
  const saida=db.transaction(tx=>{
    const m=membershipAtualNaTx(tx,req);
    if(!m || (m.role!=="mestre" && m.role!=="jogador")) {
      return {ok:false as const,status:403,erro:"Sem acesso"};
    }
    if(m.role!=="mestre"&&!characterId) {
      return {ok:false as const,status:400,erro:"personagem_obrigatorio"};
    }
    const visao=projetarFaccaoNaTx(tx,{
      campaignId:cid(req),factionId:req.params.factionId,membershipId:m.id,
      role:m.role as "mestre"|"jogador",characterId,
    });
    return visao ? {ok:true as const,visao}
      : {ok:false as const,status:404,erro:"faccao_nao_encontrada"};
  });
  if(!saida.ok) return erro(res,saida.status,saida.erro);
  res.json(saida.visao);
});

const criarFaccao=z.object({
  name:z.string().trim().min(1).max(160),
  category:z.string().trim().max(80).nullable().optional(),
  description:z.string().max(4000).nullable().optional(),
  discoveryScope:z.enum(["campanha","concedida"]).default("concedida"),
  companyId:z.string().min(1).nullable().optional(),
  requestId:z.string().trim().min(1).max(100).optional(),
}).strict();
faccoesRouter.post("/",requirePapel("mestre"),(req,res)=>{
  const parsed=criarFaccao.safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),data=parsed.data,payloadHash=hash({actor:m.id,...parsed.data});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    if(data.requestId) {
      const [old]=tx.select().from(factions).where(and(eq(factions.campaignId,cid(req)),eq(factions.requestId,data.requestId))).limit(1).all();
      if(old) return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    if(data.companyId) {
      const [company]=tx.select({id:companies.id}).from(companies).where(and(
        eq(companies.id,data.companyId),eq(companies.campaignId,cid(req)),eq(companies.status,"ativo"),
      )).limit(1).all();
      if(!company) return {status:400,codigo:"empresa_inexistente_na_campanha"};
    }
    const id=randomUUID(),now=new Date();
    tx.insert(factions).values({
      id,campaignId:cid(req),name:data.name,category:data.category??null,description:data.description??null,
      discoveryScope:data.discoveryScope,status:"ativa",companyId:data.companyId??null,
      createdByMembershipId:m.id,requestId:data.requestId??null,payloadHash:data.requestId?payloadHash:null,
      createdAt:now,updatedAt:now,
    }).run();
    auditar(tx,req,"faccao.criada",{factionId:id,discoveryScope:data.discoveryScope});
    return {status:201,id,replay:false};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

faccoesRouter.patch("/:factionId",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    name:z.string().trim().min(1).max(160).optional(),
    category:z.string().trim().max(80).nullable().optional(),
    description:z.string().max(4000).nullable().optional(),
    discoveryScope:z.enum(["campanha","concedida"]).optional(),
    status:z.enum(["ativa","arquivada"]).optional(),
  }).strict().refine(v=>Object.keys(v).length>0).safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req);
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [f]=tx.select().from(factions).where(and(eq(factions.id,req.params.factionId),eq(factions.campaignId,cid(req)))).limit(1).all();
    if(!f) return {status:404,codigo:"faccao_nao_encontrada"};
    tx.update(factions).set({...parsed.data,updatedAt:new Date()}).where(eq(factions.id,f.id)).run();
    if(parsed.data.status==="arquivada") tx.update(factionAccessGrants).set({
      status:"revogada",revokedByMembershipId:m.id,revokedAt:new Date(),revokedReason:"faccao_arquivada",
    }).where(and(eq(factionAccessGrants.factionId,f.id),eq(factionAccessGrants.status,"ativa"))).run();
    auditar(tx,req,"faccao.atualizada",{factionId:f.id,fields:Object.keys(parsed.data)});
    return {status:200};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.json({ok:true});
});

faccoesRouter.post("/:factionId/membros",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    characterId:z.string().min(1),affiliation:z.string().trim().min(1).max(80).default("membro"),
    functionKey:z.string().trim().min(1).max(80).nullable().optional(),
    authorityKey:z.string().trim().min(1).max(80).nullable().optional(),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,factionId:req.params.factionId,...d});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [f]=tx.select({id:factions.id}).from(factions).where(and(
      eq(factions.id,req.params.factionId),eq(factions.campaignId,cid(req)),eq(factions.status,"ativa"),
    )).limit(1).all();
    if(!f) return {status:404,codigo:"faccao_nao_encontrada"};
    const [pc]=tx.select({id:characters.id}).from(characters).where(and(
      eq(characters.id,d.characterId),eq(characters.campaignId,cid(req)),
    )).limit(1).all();
    if(!pc) return {status:400,codigo:"personagem_inexistente_na_campanha"};
    if(d.requestId) {
      const [old]=tx.select().from(factionMembers).where(and(
        eq(factionMembers.campaignId,cid(req)),eq(factionMembers.requestId,d.requestId),
      )).limit(1).all();
      if(old) return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    const [active]=tx.select().from(factionMembers).where(and(
      eq(factionMembers.campaignId,cid(req)),eq(factionMembers.factionId,req.params.factionId),
      eq(factionMembers.characterId,d.characterId),eq(factionMembers.status,"ativo"),
    )).limit(1).all();
    if(active) {
      const same=active.affiliation===d.affiliation&&active.functionKey===(d.functionKey??null)&&active.authorityKey===(d.authorityKey??null);
      return same?{status:200,id:active.id,replay:true}:{status:409,codigo:"filiacao_ativa_divergente"};
    }
    const id=randomUUID(),now=new Date();
    tx.insert(factionMembers).values({
      id,campaignId:cid(req),factionId:req.params.factionId,characterId:d.characterId,
      affiliation:d.affiliation,functionKey:d.functionKey??null,authorityKey:d.authorityKey??null,
      status:"ativo",createdByMembershipId:m.id,requestId:d.requestId??null,
      payloadHash:d.requestId?payloadHash:null,createdAt:now,updatedAt:now,
    }).run();
    auditar(tx,req,"faccao.filiacao.criada",{factionId:req.params.factionId,factionMemberId:id,characterId:d.characterId});
    return {status:201,id,replay:false};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

faccoesRouter.patch("/:factionId/membros/:memberId",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    affiliation:z.string().trim().min(1).max(80).optional(),
    functionKey:z.string().trim().min(1).max(80).nullable().optional(),
    authorityKey:z.string().trim().min(1).max(80).nullable().optional(),
    status:z.enum(["ativo","suspenso","encerrado"]).optional(),
  }).strict().refine(v=>Object.keys(v).length>0).safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req);
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [member]=tx.select().from(factionMembers).where(and(
      eq(factionMembers.id,req.params.memberId),eq(factionMembers.factionId,req.params.factionId),
      eq(factionMembers.campaignId,cid(req)),
    )).limit(1).all();
    if(!member) return {status:404,codigo:"filiacao_nao_encontrada"};
    if(member.status==="encerrado"&&parsed.data.status==="ativo") return {status:409,codigo:"filiacao_encerrada_e_terminal"};
    if(parsed.data.status==="ativo") {
      const [other]=tx.select({id:factionMembers.id}).from(factionMembers).where(and(
        eq(factionMembers.factionId,req.params.factionId),eq(factionMembers.characterId,member.characterId),
        eq(factionMembers.status,"ativo"),
      )).limit(1).all();
      if(other&&other.id!==member.id) return {status:409,codigo:"filiacao_ativa_duplicada"};
    }
    tx.update(factionMembers).set({...parsed.data,updatedAt:new Date()}).where(eq(factionMembers.id,member.id)).run();
    if(parsed.data.status&&parsed.data.status!=="ativo") tx.update(factionAccessGrants).set({
      status:"revogada",revokedByMembershipId:m.id,revokedAt:new Date(),revokedReason:"filiacao_suspensa_ou_encerrada",
    }).where(and(eq(factionAccessGrants.factionMemberId,member.id),eq(factionAccessGrants.status,"ativa"))).run();
    auditar(tx,req,"faccao.filiacao.atualizada",{factionId:req.params.factionId,memberId:member.id,fields:Object.keys(parsed.data)});
    return {status:200};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.json({ok:true});
});

faccoesRouter.post("/:factionId/conhecimentos",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    key:z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/),
    label:z.string().trim().min(1).max(160),content:z.string().min(1).max(12000),
    accessScope:z.enum(["campanha","concedida"]).default("concedida"),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,factionId:req.params.factionId,...d});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [f]=tx.select({id:factions.id}).from(factions).where(and(
      eq(factions.id,req.params.factionId),eq(factions.campaignId,cid(req)),eq(factions.status,"ativa"),
    )).limit(1).all();
    if(!f) return {status:404,codigo:"faccao_nao_encontrada"};
    if(d.requestId) {
      const [old]=tx.select().from(factionKnowledge).where(and(
        eq(factionKnowledge.campaignId,cid(req)),eq(factionKnowledge.requestId,d.requestId),
      )).limit(1).all();
      if(old) return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    const [sameKey]=tx.select().from(factionKnowledge).where(and(
      eq(factionKnowledge.campaignId,cid(req)),eq(factionKnowledge.factionId,req.params.factionId),
      eq(factionKnowledge.key,d.key),
    )).limit(1).all();
    if(sameKey) {
      const same=sameKey.label===d.label&&sameKey.content===d.content&&sameKey.accessScope===d.accessScope;
      return same?{status:200,id:sameKey.id,replay:true}:{status:409,codigo:"chave_conhecimento_ja_utilizada"};
    }
    const id=randomUUID(),now=new Date();
    tx.insert(factionKnowledge).values({
      id,campaignId:cid(req),factionId:req.params.factionId,key:d.key,label:d.label,content:d.content,
      accessScope:d.accessScope,status:"ativo",createdByMembershipId:m.id,requestId:d.requestId??null,
      payloadHash:d.requestId?payloadHash:null,createdAt:now,updatedAt:now,
    }).run();
    auditar(tx,req,"faccao.conhecimento.criado",{factionId:req.params.factionId,knowledgeId:id,accessScope:d.accessScope});
    return {status:201,id,replay:false};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

faccoesRouter.post("/:factionId/acessos",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    factionMemberId:z.string().min(1),targetType:z.enum(["existencia","conhecimento"]),
    knowledgeId:z.string().min(1).optional(),reason:z.string().max(500).nullable().optional(),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().superRefine((v,ctx)=>{
    if(v.targetType==="conhecimento"&&!v.knowledgeId) ctx.addIssue({code:"custom",message:"knowledgeId obrigatório",path:["knowledgeId"]});
    if(v.targetType==="existencia"&&v.knowledgeId) ctx.addIssue({code:"custom",message:"knowledgeId não se aplica",path:["knowledgeId"]});
  }).safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,targetId=d.targetType==="existencia"?CHAVE_CONHECIMENTO_EXISTENCIA:d.knowledgeId!;
  const payloadHash=hash({actor:m.id,factionId:req.params.factionId,...d,targetId});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [faccao]=tx.select({id:factions.id}).from(factions).where(and(
      eq(factions.id,req.params.factionId),eq(factions.campaignId,cid(req)),eq(factions.status,"ativa"),
    )).limit(1).all();
    if(!faccao) return {status:404,codigo:"faccao_nao_encontrada"};
    const [member]=tx.select().from(factionMembers).where(and(
      eq(factionMembers.id,d.factionMemberId),eq(factionMembers.campaignId,cid(req)),
      eq(factionMembers.factionId,req.params.factionId),eq(factionMembers.status,"ativo"),
    )).limit(1).all();
    if(!member) return {status:404,codigo:"filiacao_nao_encontrada"};
    if(d.targetType==="conhecimento") {
      const [knowledge]=tx.select({id:factionKnowledge.id}).from(factionKnowledge).where(and(
        eq(factionKnowledge.id,targetId),eq(factionKnowledge.campaignId,cid(req)),
        eq(factionKnowledge.factionId,req.params.factionId),eq(factionKnowledge.status,"ativo"),
      )).limit(1).all();
      if(!knowledge) return {status:404,codigo:"conhecimento_nao_encontrado"};
    }
    if(d.requestId) {
      const [old]=tx.select().from(factionAccessGrants).where(and(
        eq(factionAccessGrants.campaignId,cid(req)),eq(factionAccessGrants.requestId,d.requestId),
      )).limit(1).all();
      if(old) return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    const [active]=tx.select().from(factionAccessGrants).where(and(
      eq(factionAccessGrants.factionMemberId,member.id),eq(factionAccessGrants.targetType,d.targetType),
      eq(factionAccessGrants.targetId,targetId),eq(factionAccessGrants.status,"ativa"),
    )).limit(1).all();
    if(active) return {status:200,id:active.id,replay:true};
    const id=randomUUID(),now=new Date();
    tx.insert(factionAccessGrants).values({
      id,campaignId:cid(req),factionId:req.params.factionId,factionMemberId:member.id,
      targetType:d.targetType,targetId,status:"ativa",reason:d.reason??null,revokedReason:null,
      grantedByMembershipId:m.id,revokedByMembershipId:null,grantedAt:now,revokedAt:null,
      requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,createdAt:now,
    }).run();
    auditar(tx,req,"faccao.acesso.concedido",{factionId:req.params.factionId,memberId:member.id,targetType:d.targetType,targetId});
    return {status:201,id,replay:false};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

faccoesRouter.post("/:factionId/acessos/:grantId/revogar",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({reason:z.string().max(500).nullable().optional()}).strict().safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req);
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [grant]=tx.select().from(factionAccessGrants).where(and(
      eq(factionAccessGrants.id,req.params.grantId),eq(factionAccessGrants.campaignId,cid(req)),
      eq(factionAccessGrants.factionId,req.params.factionId),
    )).limit(1).all();
    if(!grant) return {status:404,codigo:"concessao_nao_encontrada"};
    if(grant.status==="revogada") return {status:200,replay:true};
    tx.update(factionAccessGrants).set({
      status:"revogada",revokedByMembershipId:m.id,revokedAt:new Date(),revokedReason:parsed.data.reason??null,
    }).where(eq(factionAccessGrants.id,grant.id)).run();
    auditar(tx,req,"faccao.acesso.revogado",{factionId:req.params.factionId,grantId:grant.id});
    return {status:200,replay:false};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.json({ok:true,replay:r.replay??false});
});

faccoesRouter.post("/:factionId/dossies",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    targetCharacterId:z.string().trim().min(1).max(128),
    knowledgeId:z.string().trim().min(1).max(128),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,factionId:req.params.factionId,...d});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    if(d.requestId) {
      const [old]=tx.select().from(factionDossiers).where(and(
        eq(factionDossiers.campaignId,cid(req)),eq(factionDossiers.requestId,d.requestId),
      )).limit(1).all();
      if(old) return old.payloadHash===payloadHash
        ? {status:200,id:old.id,replay:true,statusDossie:old.status}
        : {status:409,codigo:"requestid_divergente"};
    }
    const [faccao]=tx.select({id:factions.id}).from(factions).where(and(
      eq(factions.id,req.params.factionId),eq(factions.campaignId,cid(req)),eq(factions.status,"ativa"),
    )).limit(1).all();
    if(!faccao) return {status:404,codigo:"faccao_nao_encontrada"};
    const [alvo]=tx.select({id:characters.id}).from(characters).where(and(
      eq(characters.id,d.targetCharacterId),eq(characters.campaignId,cid(req)),
    )).limit(1).all();
    if(!alvo) return {status:400,codigo:"alvo_inexistente_na_campanha"};
    const [knowledge]=tx.select({id:factionKnowledge.id}).from(factionKnowledge).where(and(
      eq(factionKnowledge.id,d.knowledgeId),eq(factionKnowledge.campaignId,cid(req)),
      eq(factionKnowledge.factionId,req.params.factionId),eq(factionKnowledge.status,"ativo"),
    )).limit(1).all();
    if(!knowledge) return {status:404,codigo:"conhecimento_nao_encontrado"};
    const [existente]=tx.select().from(factionDossiers).where(and(
      eq(factionDossiers.campaignId,cid(req)),eq(factionDossiers.factionId,req.params.factionId),
      eq(factionDossiers.targetCharacterId,d.targetCharacterId),
    )).limit(1).all();
    if(existente) return existente.knowledgeId===d.knowledgeId
      ? {status:200,id:existente.id,replay:true,statusDossie:existente.status}
      : {status:409,codigo:"dossie_existente_com_conhecimento_divergente"};
    const id=randomUUID(),now=new Date();
    tx.insert(factionDossiers).values({
      id,campaignId:cid(req),factionId:req.params.factionId,
      targetCharacterId:d.targetCharacterId,knowledgeId:d.knowledgeId,status:"pista",
      statusBeforeConfirmation:null,confirmationBasis:null,confirmedByMembershipId:null,
      confirmationReason:null,requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,
      createdAt:now,updatedAt:now,
    }).run();
    registrarEventoDossieNaTx(tx,{
      campaignId:cid(req),factionId:req.params.factionId,dossierId:id,actorMembershipId:m.id,
    },{
      eventType:"dossie_criado",nextStatus:"pista",
      reason:"Dossiê criado para alvo canônico da campanha.",
    });
    auditar(tx,req,"faccao.dossie.criado",{
      factionId:req.params.factionId,dossierId:id,targetCharacterId:d.targetCharacterId,
    });
    return {status:201,id,replay:false,statusDossie:"pista"};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay,status:r.statusDossie});
});

faccoesRouter.get("/:factionId/dossies",requirePapel("mestre","jogador"),(req,res)=>{
  const characterId=typeof req.query.characterId==="string"?req.query.characterId:null;
  const saida=db.transaction(tx=>{
    const m=membershipAtualNaTx(tx,req);
    if(!m||(m.role!=="mestre"&&m.role!=="jogador")) return {ok:false as const,status:403,erro:"Sem acesso"};
    if(m.role!=="mestre"&&!characterId) return {ok:false as const,status:400,erro:"personagem_obrigatorio"};
    const visao=projetarFaccaoNaTx(tx,{
      campaignId:cid(req),factionId:req.params.factionId,membershipId:m.id,
      role:m.role as "mestre"|"jogador",characterId,
    });
    if(!visao) return {ok:false as const,status:404,erro:"faccao_nao_encontrada"};
    const rows=tx.select().from(factionDossiers).where(and(
      eq(factionDossiers.campaignId,cid(req)),eq(factionDossiers.factionId,req.params.factionId),
    )).orderBy(asc(factionDossiers.updatedAt),asc(factionDossiers.id)).all();
    if(m.role==="mestre") return {ok:true as const,dossies:rows.map((d)=>({
      ...d,
      evidencias:tx.select().from(factionEvidence).where(and(
        eq(factionEvidence.campaignId,cid(req)),eq(factionEvidence.factionId,req.params.factionId),
        eq(factionEvidence.dossierId,d.id),
      )).orderBy(asc(factionEvidence.recordedAt),asc(factionEvidence.id)).all(),
      eventos:tx.select().from(factionDossierEvents).where(and(
        eq(factionDossierEvents.campaignId,cid(req)),eq(factionDossierEvents.factionId,req.params.factionId),
        eq(factionDossierEvents.dossierId,d.id),
      )).orderBy(asc(factionDossierEvents.createdAt),asc(factionDossierEvents.id)).all(),
    }))};
    const conhecimentos=(visao as {conhecimentos?:Array<{id:string}>}).conhecimentos??[];
    const permitidos=new Set(conhecimentos.map((k)=>k.id));
    return {ok:true as const,dossies:rows.filter((d)=>permitidos.has(d.knowledgeId)).map((d)=>({
      id:d.id,targetCharacterId:d.targetCharacterId,knowledgeId:d.knowledgeId,
      status:d.status,createdAt:d.createdAt,updatedAt:d.updatedAt,
    }))};
  });
  if(!saida.ok) return erro(res,saida.status,saida.erro);
  res.json({dossies:saida.dossies});
});

faccoesRouter.post("/:factionId/evidencias",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    knowledgeId:z.string().min(1),
    dossierId:z.string().min(1).optional(),
    sourceType:z.enum(["manual","npc_memoria","publicacao","audit_log","world_place","character","external_url"]),
    sourceId:z.string().trim().min(1).max(2000).nullable().optional(),
    originId:z.string().trim().min(1).max(240).optional(),
    classification:z.enum(["direta","indireta","testemunhal","documental","derivada"]).default("indireta"),
    nature:z.enum(["direta","indireta"]).optional(),
    parentEvidenceId:z.string().min(1).optional(),
    observedAtWorldMs:z.number().int().nonnegative().optional(),
    locationId:z.string().min(1).optional(),
    method:z.string().trim().min(1).max(120).optional(),
    context:z.string().trim().min(1).max(1200).optional(),
    adjudicationReason:z.string().trim().min(1).max(1000).optional(),
    summary:z.string().trim().min(1).max(3000),
    confidence:z.enum(["certeza","provavel","duvidosa"]).default("duvidosa"),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().superRefine((v,ctx)=>{
    const natureza=v.nature??(v.classification==="direta"?"direta":"indireta");
    if(v.classification==="direta"&&natureza!=="direta") ctx.addIssue({code:"custom",message:"evidência direta exige natureza direta",path:["nature"]});
    if((v.classification==="indireta"||v.classification==="derivada")&&natureza!=="indireta") ctx.addIssue({code:"custom",message:"evidência indireta/derivada não pode ser direta",path:["nature"]});
    if(v.classification==="derivada"&&!v.parentEvidenceId) ctx.addIssue({code:"custom",message:"evidência derivada exige parentEvidenceId",path:["parentEvidenceId"]});
    if(v.classification!=="derivada"&&v.parentEvidenceId) ctx.addIssue({code:"custom",message:"parentEvidenceId só se aplica a evidência derivada",path:["parentEvidenceId"]});
    if(v.dossierId&&(v.observedAtWorldMs===undefined||!v.method||!v.context)) ctx.addIssue({code:"custom",message:"dossiê exige instante do mundo, método e contexto",path:["dossierId"]});
    if(v.adjudicationReason&&(natureza!=="direta"||!v.dossierId)) ctx.addIssue({code:"custom",message:"adjudicação exige evidência direta vinculada a dossiê",path:["adjudicationReason"]});
    if(v.sourceType==="manual"&&v.sourceId) ctx.addIssue({code:"custom",message:"fonte manual não aceita sourceId",path:["sourceId"]});
    if(v.dossierId&&v.classification!=="derivada"&&v.sourceType==="manual"&&!v.originId) ctx.addIssue({code:"custom",message:"origem manual obrigatória",path:["originId"]});
    if(v.classification==="derivada"&&v.originId) ctx.addIssue({code:"custom",message:"evidência derivada herda a origem do registro pai",path:["originId"]});
    if(!v.dossierId&&v.originId) ctx.addIssue({code:"custom",message:"originId só é aceito em evidência vinculada a dossiê",path:["originId"]});
  }).safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,factionId:req.params.factionId,...d});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [faccao]=tx.select({status:factions.status}).from(factions).where(and(
      eq(factions.id,req.params.factionId),eq(factions.campaignId,cid(req)),
    )).limit(1).all();
    if(!faccao||faccao.status!=="ativa") return {status:404,codigo:"faccao_nao_encontrada"};
    const [knowledge]=tx.select({id:factionKnowledge.id}).from(factionKnowledge).where(and(
      eq(factionKnowledge.id,d.knowledgeId),eq(factionKnowledge.campaignId,cid(req)),
      eq(factionKnowledge.factionId,req.params.factionId),eq(factionKnowledge.status,"ativo"),
    )).limit(1).all();
    if(!knowledge) return {status:404,codigo:"conhecimento_nao_encontrado"};
    let dossie: typeof factionDossiers.$inferSelect | null = null;
    if(d.dossierId) {
      const [achado]=tx.select().from(factionDossiers).where(and(
        eq(factionDossiers.id,d.dossierId),eq(factionDossiers.campaignId,cid(req)),
        eq(factionDossiers.factionId,req.params.factionId),eq(factionDossiers.knowledgeId,d.knowledgeId),
      )).limit(1).all();
      dossie=achado??null;
      if(!dossie) return {status:404,codigo:"dossie_nao_encontrado"};
    }
    if(d.requestId) {
      const [old]=tx.select().from(factionEvidence).where(and(
        eq(factionEvidence.campaignId,cid(req)),eq(factionEvidence.requestId,d.requestId),
      )).limit(1).all();
      if(old) return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true,statusDossie:dossie?.status??null}:{status:409,codigo:"requestid_divergente"};
    }

    let pai: typeof factionEvidence.$inferSelect | null = null;
    if(d.classification==="derivada") {
      if(!d.dossierId) return {status:400,codigo:"evidencia_derivada_exige_dossie"};
      const [parent]=tx.select().from(factionEvidence).where(and(
        eq(factionEvidence.id,d.parentEvidenceId!),
        eq(factionEvidence.campaignId,cid(req)),
        eq(factionEvidence.factionId,req.params.factionId),
        eq(factionEvidence.knowledgeId,d.knowledgeId),
        eq(factionEvidence.dossierId,d.dossierId),
      )).limit(1).all();
      pai=parent??null;
      if(!pai||!pai.originId) return {status:400,codigo:"origem_pai_indisponivel"};
      if(pai.integrityStatus!=="integra") return {status:409,codigo:"cadeia_pai_nao_integra"};
      if(d.sourceType!==pai.sourceType||(d.sourceId??null)!==pai.sourceId) return {status:400,codigo:"fonte_derivada_divergente"};
    }

    let sourceValid=false;
    if(pai) sourceValid=true;
    else if(d.sourceType==="manual") sourceValid=!d.sourceId;
    else if(d.sourceId&&d.sourceType==="external_url") {
      try { sourceValid=new URL(d.sourceId).protocol==="https:"; } catch { sourceValid=false; }
    } else if(d.sourceId&&d.sourceType==="npc_memoria") {
      sourceValid=!!tx.select({id:npcMemoria.id}).from(npcMemoria).where(and(eq(npcMemoria.id,d.sourceId),eq(npcMemoria.campaignId,cid(req)))).limit(1).all()[0];
    } else if(d.sourceId&&d.sourceType==="publicacao") {
      sourceValid=!!tx.select({id:internetPublicacoes.id}).from(internetPublicacoes).where(and(eq(internetPublicacoes.id,d.sourceId),eq(internetPublicacoes.campaignId,cid(req)))).limit(1).all()[0];
    } else if(d.sourceId&&d.sourceType==="audit_log") {
      sourceValid=!!tx.select({id:auditLogs.id}).from(auditLogs).where(and(eq(auditLogs.id,d.sourceId),eq(auditLogs.campaignId,cid(req)))).limit(1).all()[0];
    } else if(d.sourceId&&d.sourceType==="world_place") {
      sourceValid=!!tx.select({id:worldPlaces.id}).from(worldPlaces).where(and(eq(worldPlaces.id,d.sourceId),eq(worldPlaces.campaignId,cid(req)))).limit(1).all()[0];
    } else if(d.sourceId&&d.sourceType==="character") {
      sourceValid=!!tx.select({id:characters.id}).from(characters).where(and(eq(characters.id,d.sourceId),eq(characters.campaignId,cid(req)))).limit(1).all()[0];
    }
    if(!sourceValid) return {status:400,codigo:"fonte_invalida_ou_de_outra_campanha"};
    if(d.locationId) {
      const [local]=tx.select({id:worldPlaces.id}).from(worldPlaces).where(and(
        eq(worldPlaces.id,d.locationId),eq(worldPlaces.campaignId,cid(req)),
      )).limit(1).all();
      if(!local) return {status:400,codigo:"local_invalido_ou_de_outra_campanha"};
    }

    const id=randomUUID();
    const natureza=d.nature??(d.classification==="direta"?"direta":"indireta");
    const originId=d.dossierId
      ? (pai?.originId??d.originId?.trim()??(d.sourceType==="manual"?d.originId!.trim():d.sourceType+":"+d.sourceId!.trim()))
      : null;
    tx.insert(factionEvidence).values({
      id,campaignId:cid(req),factionId:req.params.factionId,knowledgeId:d.knowledgeId,
      sourceType:d.sourceType,sourceId:pai?.sourceId??d.sourceId??null,
      originId,classification:d.classification,nature:natureza,dossierId:d.dossierId??null,
      parentEvidenceId:pai?.id??null,observedAtWorldMs:d.observedAtWorldMs??null,
      locationId:d.locationId??null,method:d.method??null,context:d.context??null,
      integrityStatus:"integra",adjudicatedByMembershipId:d.adjudicationReason?m.id:null,
      adjudicationReason:d.adjudicationReason??null,summary:d.summary,confidence:d.confidence,
      recordedByMembershipId:m.id,requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,
      recordedAt:new Date(),
    }).run();
    if(d.dossierId) {
      registrarEventoDossieNaTx(tx,{
        campaignId:cid(req),factionId:req.params.factionId,dossierId:d.dossierId,actorMembershipId:m.id,
      },{
        eventType:"evidencia_registrada",evidenceId:id,reason:d.summary,
      });
      reavaliarDossieNaTx(tx,{
        campaignId:cid(req),factionId:req.params.factionId,dossierId:d.dossierId,actorMembershipId:m.id,
      },"Nova evidência registrada.");
    }
    auditar(tx,req,"faccao.evidencia.registrada",{
      factionId:req.params.factionId,knowledgeId:d.knowledgeId,evidenceId:id,
      dossierId:d.dossierId??null,sourceType:d.sourceType,classification:d.classification,
    });
    const [atualizado]=d.dossierId?tx.select({status:factionDossiers.status}).from(factionDossiers)
      .where(eq(factionDossiers.id,d.dossierId)).limit(1).all():[];
    return {status:201,id,replay:false,statusDossie:atualizado?.status??null};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay,statusDossie:r.statusDossie});
});

faccoesRouter.patch("/:factionId/evidencias/:evidenceId/integridade",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    integrityStatus:z.enum(["integra","contestada","cadeia_comprometida"]),
    reason:z.string().trim().min(1).max(1000),
    requestId:z.string().trim().min(1).max(100),
  }).strict().safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,factionId:req.params.factionId,evidenceId:req.params.evidenceId,...d});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [oldEvent]=tx.select().from(factionDossierEvents).where(and(
      eq(factionDossierEvents.campaignId,cid(req)),eq(factionDossierEvents.requestId,d.requestId),
    )).limit(1).all();
    if(oldEvent) return oldEvent.payloadHash===payloadHash
      ? {status:200,replay:true,statusDossie:null}
      : {status:409,codigo:"requestid_divergente"};
    const [evidencia]=tx.select().from(factionEvidence).where(and(
      eq(factionEvidence.id,req.params.evidenceId),
      eq(factionEvidence.campaignId,cid(req)),eq(factionEvidence.factionId,req.params.factionId),
    )).limit(1).all();
    if(!evidencia) return {status:404,codigo:"evidencia_nao_encontrada"};
    if(!evidencia.dossierId) return {status:409,codigo:"evidencia_sem_dossie_exp2"};
    const [dossie]=tx.select().from(factionDossiers).where(and(
      eq(factionDossiers.id,evidencia.dossierId),eq(factionDossiers.campaignId,cid(req)),
      eq(factionDossiers.factionId,req.params.factionId),
    )).limit(1).all();
    if(!dossie) return {status:404,codigo:"dossie_nao_encontrado"};
    if(evidencia.integrityStatus===d.integrityStatus) return {status:200,replay:true,statusDossie:dossie.status};
    tx.update(factionEvidence).set({integrityStatus:d.integrityStatus})
      .where(eq(factionEvidence.id,evidencia.id)).run();
    const eventType=d.integrityStatus==="contestada"?"evidencia_contestada"
      :d.integrityStatus==="cadeia_comprometida"?"cadeia_comprometida":"cadeia_revalidada";
    registrarEventoDossieNaTx(tx,{
      campaignId:cid(req),factionId:req.params.factionId,dossierId:dossie.id,actorMembershipId:m.id,
    },{
      eventType,evidenceId:evidencia.id,previousStatus:evidencia.integrityStatus,
      nextStatus:d.integrityStatus,reason:d.reason,requestId:d.requestId,payloadHash,
    });
    reavaliarDossieNaTx(tx,{
      campaignId:cid(req),factionId:req.params.factionId,dossierId:dossie.id,actorMembershipId:m.id,
    },d.reason);
    auditar(tx,req,"faccao.evidencia."+eventType,{
      factionId:req.params.factionId,dossierId:dossie.id,evidenceId:evidencia.id,reason:d.reason,
    });
    const [atualizado]=tx.select({status:factionDossiers.status}).from(factionDossiers)
      .where(eq(factionDossiers.id,dossie.id)).limit(1).all();
    return {status:200,replay:false,statusDossie:atualizado?.status??dossie.status};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({ok:true,replay:r.replay,statusDossie:r.statusDossie});
});
