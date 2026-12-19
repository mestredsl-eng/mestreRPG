import { randomUUID, createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, factionAccessGrants, factionEvidence,
  factionKnowledge, factionMembers, factions, internetPublicacoes, memberships, npcMemoria, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import type { Tx } from "../lib/titularidade.js";
import { CHAVE_CONHECIMENTO_EXISTENCIA, projetarFaccaoNaTx } from "../lib/faccoes.js";

const db = getDb();
export const faccoesRouter = Router({ mergeParams: true });
faccoesRouter.use(requireAuth);
const cid = (req: Request) => req.params.campaignId as string;
const atual = (req: Request) => req.membership as MembershipInfo;
const actorId = (req: Request) => req.usuario!.id;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function membershipAtualNaTx(tx: Tx, req: Request) {
  const snapshot = atual(req);
  const [membership] = tx.select({
    id: memberships.id,
    role: memberships.role,
    status: memberships.status,
  }).from(memberships).where(and(
    eq(memberships.id, snapshot.id),
    eq(memberships.campaignId, cid(req)),
    eq(memberships.userId, actorId(req)),
  )).limit(1).all();
  if (!membership || membership.status !== "ativo") return null;
  return membership;
}
function mestreAtualNaTx(tx: Tx, req: Request): boolean {
  return membershipAtualNaTx(tx, req)?.role === "mestre";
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
});
faccoesRouter.get("/", requirePapel("mestre","jogador"), (req,res) => {
  const parsed=pagina.safeParse({limite:req.query.limite,cursor:req.query.cursor});
  if(!parsed.success) return erro(res,400,"paginacao_invalida");
  const saida=db.transaction(tx => {
    const m=membershipAtualNaTx(tx,req);
    if(!m || (m.role!=="mestre" && m.role!=="jogador")) {
      return {ok:false as const,status:403,erro:"Sem acesso"};
    }
    const filtros=[eq(factions.campaignId,cid(req))];
    if(m.role!=="mestre") {
      filtros.push(eq(factions.status,"ativa"));
      const pcs=tx.select({id:characters.id}).from(characters).where(and(
        eq(characters.campaignId,cid(req)),eq(characters.membershipId,m.id),
        inArray(characters.status,["aprovada","reaberta"]),eq(characters.isNpc,false),
      )).all().map(x=>x.id);
      const memberIds=pcs.length ? tx.select({id:factionMembers.id}).from(factionMembers).where(and(
        eq(factionMembers.campaignId,cid(req)),eq(factionMembers.status,"ativo"),inArray(factionMembers.characterId,pcs),
      )).all().map(x=>x.id) : [];
      const grantedIds=memberIds.length ? tx.select({factionId:factionAccessGrants.factionId})
        .from(factionAccessGrants).where(and(
          eq(factionAccessGrants.campaignId,cid(req)),eq(factionAccessGrants.targetType,"existencia"),
          eq(factionAccessGrants.targetId,CHAVE_CONHECIMENTO_EXISTENCIA),
          eq(factionAccessGrants.status,"ativa"),inArray(factionAccessGrants.factionMemberId,memberIds),
        )).all().map(x=>x.factionId) : [];
      filtros.push(grantedIds.length
        ? or(eq(factions.discoveryScope,"campanha"),inArray(factions.id,grantedIds))!
        : eq(factions.discoveryScope,"campanha"));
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
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,...d});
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
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,...d});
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
  const payloadHash=hash({actor:m.id,...d,targetId});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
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

faccoesRouter.post("/:factionId/evidencias",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    knowledgeId:z.string().min(1),
    sourceType:z.enum(["manual","npc_memoria","publicacao","audit_log","world_place","character","external_url"]),
    sourceId:z.string().max(2000).nullable().optional(),summary:z.string().trim().min(1).max(3000),
    confidence:z.enum(["certeza","provavel","duvidosa"]).default("duvidosa"),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success) return erro(res,400,"dados_invalidos");
  const m=atual(req),d=parsed.data,payloadHash=hash({actor:m.id,...d});
  const r=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req)) return {status:403,codigo:"sem_permissao"};
    const [knowledge]=tx.select({id:factionKnowledge.id}).from(factionKnowledge).where(and(
      eq(factionKnowledge.id,d.knowledgeId),eq(factionKnowledge.campaignId,cid(req)),
      eq(factionKnowledge.factionId,req.params.factionId),
    )).limit(1).all();
    if(!knowledge) return {status:404,codigo:"conhecimento_nao_encontrado"};
    let sourceValid=false;
    if(d.sourceType==="manual") sourceValid=!d.sourceId;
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
    if(d.requestId) {
      const [old]=tx.select().from(factionEvidence).where(and(
        eq(factionEvidence.campaignId,cid(req)),eq(factionEvidence.requestId,d.requestId),
      )).limit(1).all();
      if(old) return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    const id=randomUUID();
    tx.insert(factionEvidence).values({
      id,campaignId:cid(req),factionId:req.params.factionId,knowledgeId:d.knowledgeId,
      sourceType:d.sourceType,sourceId:d.sourceId??null,summary:d.summary,confidence:d.confidence,
      recordedByMembershipId:m.id,requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,
      recordedAt:new Date(),
    }).run();
    auditar(tx,req,"faccao.evidencia.registrada",{factionId:req.params.factionId,knowledgeId:d.knowledgeId,evidenceId:id,sourceType:d.sourceType});
    return {status:201,id,replay:false};
  });
  if("codigo" in r) return erro(res,r.status,r.codigo ?? "erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});
