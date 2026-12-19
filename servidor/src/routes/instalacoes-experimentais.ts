import { createHash,randomUUID } from "node:crypto";
import { Router,type Request,type Response } from "express";
import { and,eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  auditLogs,characters,companies,employments,equipmentEntries,
  experimentalInstallationAccess,experimentalInstallationAssets,
  experimentalInstallationStaff,experimentalInstallationSubjects,
  experimentalInstallationTasks,experimentalInstallations,factionMembers,
  factions,inventoryEntries,moneyTransactions,properties,territories,vehicles,worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import type { Tx } from "../lib/titularidade.js";
import {
  mestreAtivoInstalacaoNaTx,membershipAtivaInstalacaoNaTx,projetarInstalacaoNaTx,
} from "../lib/instalacoes-experimentais.js";

const db=getDb();
export const instalacoesExperimentaisRouter=Router({mergeParams:true});
instalacoesExperimentaisRouter.use(requireAuth);
const cid=(req:Request)=>req.params.campaignId as string;
const iid=(req:Request)=>req.params.installationId as string;
const actorId=(req:Request)=>req.usuario!.id;
const referenciaMembership=(req:Request)=>({
  campaignId:cid(req),membershipId:req.membership!.id,userId:actorId(req),
});
const membroAtivoNaTx=(tx:Tx,req:Request)=>membershipAtivaInstalacaoNaTx(tx,referenciaMembership(req));
const mestreAtualNaTx=(tx:Tx,req:Request)=>mestreAtivoInstalacaoNaTx(tx,referenciaMembership(req));
const semMestre=()=>({status:403,codigo:"mestre_nao_ativo"} as const);
const semMembro=()=>({status:403,codigo:"membership_inativa"} as const);
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
function erro(res:Response,status:number,codigo:string){return res.status(status).json({erro:codigo});}
function audit(tx:Tx,req:Request,action:string,detail:Record<string,unknown>){
  tx.insert(auditLogs).values({id:randomUUID(),actorId:actorId(req),campaignId:cid(req),guildId:null,action,detail,createdAt:new Date()}).run();
}

instalacoesExperimentaisRouter.post("/",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    factionId:z.string().min(1),propertyId:z.string().min(1),companyId:z.string().min(1).nullable().optional(),
    codename:z.string().trim().min(1).max(160),purpose:z.string().trim().min(1).max(5000),
    category:z.string().trim().max(80).nullable().optional(),
    secrecy:z.enum(["restrita","sigilosa","compartimentada"]).default("restrita"),
    notes:z.string().max(4000).nullable().optional(),requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const payloadHash=hash({actor:m.id,...d});
    if(d.requestId){
      const [old]=tx.select().from(experimentalInstallations).where(and(
        eq(experimentalInstallations.campaignId,cid(req)),eq(experimentalInstallations.requestId,d.requestId),
      )).limit(1).all();
      if(old)return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    const [faction]=tx.select().from(factions).where(and(
      eq(factions.id,d.factionId),eq(factions.campaignId,cid(req)),eq(factions.status,"ativa"),
    )).limit(1).all();
    if(!faction)return {status:404,codigo:"faccao_nao_encontrada"};
    const [property]=tx.select().from(properties).where(and(
      eq(properties.id,d.propertyId),eq(properties.campaignId,cid(req)),
    )).limit(1).all();
    if(!property)return {status:404,codigo:"imovel_nao_encontrado_na_campanha"};
    if(property.worldPlaceId){
      const [place]=tx.select({id:worldPlaces.id,arquivado:worldPlaces.arquivado}).from(worldPlaces).where(and(
        eq(worldPlaces.id,property.worldPlaceId),eq(worldPlaces.campaignId,cid(req)),
      )).limit(1).all();
      if(!place)return {status:409,codigo:"lugar_do_imovel_inexistente"};
      if(place.arquivado)return {status:409,codigo:"lugar_do_imovel_arquivado"};
    }
    if(property.territoryId){
      const [territory]=tx.select({id:territories.id}).from(territories).where(and(
        eq(territories.id,property.territoryId),eq(territories.campaignId,cid(req)),
      )).limit(1).all();
      if(!territory)return {status:409,codigo:"territorio_do_imovel_inexistente"};
    }
    const [company]=d.companyId?tx.select().from(companies).where(and(
      eq(companies.id,d.companyId),eq(companies.campaignId,cid(req)),eq(companies.status,"ativo"),
    )).limit(1).all():[undefined];
    if(d.companyId&&!company)return {status:404,codigo:"empresa_nao_encontrada_na_campanha"};
    const linked=[faction.companyId,property.companyId,d.companyId].filter((v):v is string=>!!v);
    if(new Set(linked).size>1)return {status:409,codigo:"fachada_nao_corresponde_ao_imovel_ou_faccao"};
    const companyId=d.companyId??faction.companyId??property.companyId??null;
    if(companyId){
      const [activeCompany]=tx.select({id:companies.id}).from(companies).where(and(
        eq(companies.id,companyId),eq(companies.campaignId,cid(req)),eq(companies.status,"ativo"),
      )).limit(1).all();
      if(!activeCompany)return {status:409,codigo:"fachada_empresarial_inativa"};
    }
    const id=randomUUID(),now=new Date();
    tx.insert(experimentalInstallations).values({
      id,campaignId:cid(req),factionId:d.factionId,propertyId:d.propertyId,companyId,
      codename:d.codename,purpose:d.purpose,category:d.category??null,status:"configurada",secrecy:d.secrecy,
      notes:d.notes??null,requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,
      createdByMembershipId:m.id,createdAt:now,updatedAt:now,
    }).run();
    audit(tx,req,"instalacao_experimental.criada",{installationId:id,factionId:d.factionId,propertyId:d.propertyId,companyId});
    return {status:201,id,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

instalacoesExperimentaisRouter.get("/",requirePapel("mestre"),(req,res)=>{
  const resultado=db.transaction(tx=>{
    if(!mestreAtualNaTx(tx,req))return null;
    return tx.select().from(experimentalInstallations)
      .where(eq(experimentalInstallations.campaignId,cid(req))).orderBy(experimentalInstallations.codename).all();
  });
  if(!resultado)return erro(res,403,"mestre_nao_ativo");
  res.json({instalacoes:resultado});
});
instalacoesExperimentaisRouter.get("/:installationId/visao",requirePapel("mestre","jogador"),(req,res)=>{
  const characterId=typeof req.query.characterId==="string"?req.query.characterId:null;
  const resultado=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m)return {status:403 as const,codigo:"membership_inativa"};
    if(m.role!=="mestre"&&m.role!=="jogador")return {status:403 as const,codigo:"papel_sem_acesso"};
    if(m.role!=="mestre"&&!characterId)return {status:400 as const,codigo:"personagem_obrigatorio"};
    const view=projetarInstalacaoNaTx(tx,{
      campaignId:cid(req),installationId:iid(req),membershipId:m.id,role:m.role,characterId,
    });
    return view?{status:200 as const,view}:{status:404 as const,codigo:"instalacao_nao_encontrada"};
  });
  if(resultado.status!==200)return erro(res,resultado.status,"codigo" in resultado?resultado.codigo:"erro");
  res.json(resultado.view);
});

instalacoesExperimentaisRouter.post("/:installationId/ativar",requirePapel("mestre"),(req,res)=>{
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [installation]=tx.select().from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(!installation)return {status:404,codigo:"instalacao_nao_encontrada"};
    if(installation.status==="encerrada")return {status:409,codigo:"instalacao_encerrada"};
    if(installation.status==="ativa")return {status:200,replay:true};
    tx.update(experimentalInstallations).set({status:"ativa",updatedAt:new Date()}).where(eq(experimentalInstallations.id,installation.id)).run();
    audit(tx,req,"instalacao_experimental.ativada",{installationId:installation.id,actorMembershipId:m.id});
    return {status:200,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.json({ok:true,replay:r.replay??false});
});

instalacoesExperimentaisRouter.patch("/:installationId/status",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({status:z.enum(["ativa","suspensa","encerrada"])}).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"status_invalido");
  const status=parsed.data.status;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [installation]=tx.select().from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(!installation)return {status:404,codigo:"instalacao_nao_encontrada"};
    if(installation.status==="encerrada"&&status!=="encerrada")return {status:409,codigo:"instalacao_encerrada_terminal"};
    if(installation.status===status)return {status:200,replay:true};
    tx.update(experimentalInstallations).set({status,updatedAt:new Date()})
      .where(eq(experimentalInstallations.id,installation.id)).run();
    if(status!=="ativa"){
      tx.update(experimentalInstallationAccess).set({
        status:"revogada",revokedByMembershipId:m.id,revokedAt:new Date(),
        reason:"instalacao_"+status,
      }).where(and(
        eq(experimentalInstallationAccess.installationId,installation.id),
        eq(experimentalInstallationAccess.status,"ativa"),
      )).run();
    }
    audit(tx,req,"instalacao_experimental.status.alterado",{installationId:installation.id,status});
    return {status:200,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.json({ok:true,replay:r.replay??false});
});

instalacoesExperimentaisRouter.patch("/:installationId/equipe/:staffId",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({status:z.enum(["ativo","suspenso","encerrado"])}).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"status_invalido");
  const status=parsed.data.status;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [staff]=tx.select().from(experimentalInstallationStaff).where(and(
      eq(experimentalInstallationStaff.id,req.params.staffId as string),
      eq(experimentalInstallationStaff.campaignId,cid(req)),
      eq(experimentalInstallationStaff.installationId,iid(req)),
    )).limit(1).all();
    if(!staff)return {status:404,codigo:"membro_equipe_nao_encontrado"};
    if(staff.status==="encerrado"&&status!=="encerrado")return {status:409,codigo:"vinculo_equipe_encerrado_terminal"};
    if(staff.status===status)return {status:200,replay:true};
    tx.update(experimentalInstallationStaff).set({status,updatedAt:new Date()})
      .where(eq(experimentalInstallationStaff.id,staff.id)).run();
    if(status!=="ativo"){
      tx.update(experimentalInstallationAccess).set({
        status:"revogada",revokedByMembershipId:m.id,revokedAt:new Date(),
        reason:"funcionario_"+status,
      }).where(and(
        eq(experimentalInstallationAccess.staffId,staff.id),
        eq(experimentalInstallationAccess.status,"ativa"),
      )).run();
    }
    audit(tx,req,"instalacao_experimental.equipe.status_alterado",{
      installationId:iid(req),staffId:staff.id,status,
    });
    return {status:200,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.json({ok:true,replay:r.replay??false});
});

instalacoesExperimentaisRouter.patch("/:installationId/tarefas/:taskId",requirePapel("mestre","jogador"),(req,res)=>{
  const parsed=z.object({
    status:z.enum(["em_andamento","concluida","bloqueada","cancelada"]),
    characterId:z.string().min(1).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m)return semMembro();
    if(m.role!=="mestre"&&m.role!=="jogador")return {status:403,codigo:"papel_sem_acesso"};
    const [task]=tx.select().from(experimentalInstallationTasks).where(and(
      eq(experimentalInstallationTasks.id,req.params.taskId as string),
      eq(experimentalInstallationTasks.campaignId,cid(req)),
      eq(experimentalInstallationTasks.installationId,iid(req)),
    )).limit(1).all();
    if(!task)return {status:404,codigo:"tarefa_nao_encontrada"};
    if(task.status==="concluida"||task.status==="cancelada")return {status:409,codigo:"tarefa_encerrada_terminal"};
    if(m.role!=="mestre"){
      if(d.status==="cancelada")return {status:403,codigo:"somente_mestre_cancela_tarefa"};
      if(!d.characterId)return {status:400,codigo:"personagem_obrigatorio"};
      const [person]=tx.select({id:characters.id}).from(characters).where(and(
        eq(characters.id,d.characterId),eq(characters.campaignId,cid(req)),
        eq(characters.membershipId,m.id),eq(characters.isNpc,false),
      )).limit(1).all();
      if(!person)return {status:404,codigo:"personagem_nao_encontrado"};
      if(!task.assignedStaffId)return {status:403,codigo:"tarefa_nao_atribuida"};
      const [staff]=tx.select({id:experimentalInstallationStaff.id}).from(experimentalInstallationStaff).where(and(
        eq(experimentalInstallationStaff.id,task.assignedStaffId),
        eq(experimentalInstallationStaff.installationId,iid(req)),
        eq(experimentalInstallationStaff.characterId,d.characterId),
        eq(experimentalInstallationStaff.status,"ativo"),
      )).limit(1).all();
      if(!staff)return {status:403,codigo:"tarefa_nao_atribuida_a_personagem"};
      const taskGrants=tx.select({targetId:experimentalInstallationAccess.targetId})
        .from(experimentalInstallationAccess).where(and(
          eq(experimentalInstallationAccess.staffId,staff.id),
          eq(experimentalInstallationAccess.scope,"tarefa"),
          eq(experimentalInstallationAccess.status,"ativa"),
        )).all();
      if(!taskGrants.some(g=>g.targetId==="__all__"||g.targetId===task.id))return {status:403,codigo:"tarefa_sem_permissao"};
    }
    if(task.status===d.status)return {status:200,replay:true};
    tx.update(experimentalInstallationTasks).set({status:d.status,updatedAt:new Date()})
      .where(eq(experimentalInstallationTasks.id,task.id)).run();
    audit(tx,req,"instalacao_experimental.tarefa.status_alterado",{
      installationId:iid(req),taskId:task.id,status:d.status,actorMembershipId:m.id,
    });
    return {status:200,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.json({ok:true,replay:r.replay??false});
});

instalacoesExperimentaisRouter.post("/:installationId/equipe",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    characterId:z.string().min(1),employmentId:z.string().min(1).nullable().optional(),
    factionMemberId:z.string().min(1).nullable().optional(),functionKey:z.string().trim().min(1).max(80).nullable().optional(),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const payloadHash=hash({actor:m.id,...d});
    const [installation]=tx.select().from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(!installation)return {status:404,codigo:"instalacao_nao_encontrada"};
    if(d.requestId){
      const [old]=tx.select().from(experimentalInstallationStaff).where(and(
        eq(experimentalInstallationStaff.campaignId,cid(req)),eq(experimentalInstallationStaff.requestId,d.requestId),
      )).limit(1).all();
      if(old)return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    if(installation.status==="encerrada")return {status:409,codigo:"instalacao_encerrada"};
    const [person]=tx.select({id:characters.id}).from(characters).where(and(
      eq(characters.id,d.characterId),eq(characters.campaignId,cid(req)),
    )).limit(1).all();
    if(!person)return {status:404,codigo:"personagem_nao_encontrado_na_campanha"};
    if(d.employmentId){
      const [employment]=tx.select().from(employments).where(and(
        eq(employments.id,d.employmentId),eq(employments.campaignId,cid(req)),
        eq(employments.characterId,d.characterId),eq(employments.status,"ativo"),
      )).limit(1).all();
      if(!employment||(installation.companyId&&employment.companyId!==installation.companyId))
        return {status:409,codigo:"vinculo_empregaticio_incompativel"};
    }
    if(d.factionMemberId){
      const [fm]=tx.select({id:factionMembers.id}).from(factionMembers).where(and(
        eq(factionMembers.id,d.factionMemberId),eq(factionMembers.campaignId,cid(req)),
        eq(factionMembers.factionId,installation.factionId),eq(factionMembers.characterId,d.characterId),
        eq(factionMembers.status,"ativo"),
      )).limit(1).all();
      if(!fm)return {status:409,codigo:"filiacao_nao_corresponde_ao_personagem"};
    }
    const [active]=tx.select().from(experimentalInstallationStaff).where(and(
      eq(experimentalInstallationStaff.installationId,installation.id),eq(experimentalInstallationStaff.characterId,d.characterId),
      eq(experimentalInstallationStaff.status,"ativo"),
    )).limit(1).all();
    if(active)return {status:409,codigo:"personagem_ja_esta_na_equipe"};
    const id=randomUUID(),now=new Date();
    tx.insert(experimentalInstallationStaff).values({
      id,campaignId:cid(req),installationId:installation.id,characterId:d.characterId,
      employmentId:d.employmentId??null,factionMemberId:d.factionMemberId??null,
      functionKey:d.functionKey??null,status:"ativo",requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,
      addedByMembershipId:m.id,createdAt:now,updatedAt:now,
    }).run();
    audit(tx,req,"instalacao_experimental.equipe.adicionada",{installationId:installation.id,staffId:id,characterId:d.characterId});
    return {status:201,id,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

instalacoesExperimentaisRouter.post("/:installationId/acessos",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    staffId:z.string().min(1),scope:z.enum(["existencia","localizacao","tarefa","equipe","recursos","finalidade","sujeitos"]),
    targetId:z.string().min(1).max(100).optional(),reason:z.string().max(500).nullable().optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data,targetId=d.targetId??(d.scope==="existencia"?"__existencia__":"__all__");
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [staff]=tx.select().from(experimentalInstallationStaff).where(and(
      eq(experimentalInstallationStaff.id,d.staffId),eq(experimentalInstallationStaff.campaignId,cid(req)),
      eq(experimentalInstallationStaff.installationId,iid(req)),eq(experimentalInstallationStaff.status,"ativo"),
    )).limit(1).all();
    if(!staff)return {status:404,codigo:"membro_equipe_nao_encontrado"};
    const [installation]=tx.select({status:experimentalInstallations.status}).from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(installation?.status==="encerrada")return {status:409,codigo:"instalacao_encerrada"};
    if(d.scope==="existencia"&&targetId!=="__existencia__")return {status:400,codigo:"alvo_existencia_invalido"};
    if(d.scope!=="existencia"&&d.scope!=="tarefa"&&targetId!=="__all__")return {status:400,codigo:"alvo_escopo_invalido"};
    if(d.scope==="tarefa"&&targetId!=="__all__"){
      const [task]=tx.select({id:experimentalInstallationTasks.id}).from(experimentalInstallationTasks).where(and(
        eq(experimentalInstallationTasks.id,targetId),eq(experimentalInstallationTasks.campaignId,cid(req)),
        eq(experimentalInstallationTasks.installationId,iid(req)),
      )).limit(1).all();
      if(!task)return {status:404,codigo:"tarefa_nao_encontrada"};
    }
    const [active]=tx.select().from(experimentalInstallationAccess).where(and(
      eq(experimentalInstallationAccess.staffId,staff.id),eq(experimentalInstallationAccess.scope,d.scope),
      eq(experimentalInstallationAccess.targetId,targetId),eq(experimentalInstallationAccess.status,"ativa"),
    )).limit(1).all();
    if(active)return {status:200,id:active.id,replay:true};
    const id=randomUUID(),now=new Date();
    tx.insert(experimentalInstallationAccess).values({
      id,campaignId:cid(req),installationId:iid(req),staffId:staff.id,scope:d.scope,targetId,
      status:"ativa",reason:d.reason??null,grantedByMembershipId:m.id,grantedAt:now,createdAt:now,
    }).run();
    audit(tx,req,"instalacao_experimental.acesso.concedido",{installationId:iid(req),staffId:staff.id,scope:d.scope,targetId});
    return {status:201,id,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

instalacoesExperimentaisRouter.post("/:installationId/acessos/:grantId/revogar",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({reason:z.string().max(500).nullable().optional()}).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [grant]=tx.select().from(experimentalInstallationAccess).where(and(
      eq(experimentalInstallationAccess.id,req.params.grantId as string),
      eq(experimentalInstallationAccess.campaignId,cid(req)),eq(experimentalInstallationAccess.installationId,iid(req)),
    )).limit(1).all();
    if(!grant)return {status:404,codigo:"concessao_nao_encontrada"};
    if(grant.status==="revogada")return {status:200,replay:true};
    tx.update(experimentalInstallationAccess).set({
      status:"revogada",revokedByMembershipId:m.id,revokedAt:new Date(),
      reason:parsed.data.reason??grant.reason,
    }).where(eq(experimentalInstallationAccess.id,grant.id)).run();
    audit(tx,req,"instalacao_experimental.acesso.revogado",{installationId:iid(req),grantId:grant.id});
    return {status:200,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.json({ok:true,replay:r.replay??false});
});

instalacoesExperimentaisRouter.post("/:installationId/tarefas",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    assignedStaffId:z.string().min(1).nullable().optional(),title:z.string().trim().min(1).max(160),
    instructions:z.string().trim().min(1).max(4000),priority:z.number().int().min(-100).max(100).default(0),
    requestId:z.string().trim().min(1).max(100).optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const payloadHash=hash({actor:m.id,...d});
    const [installation]=tx.select({id:experimentalInstallations.id,status:experimentalInstallations.status}).from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(!installation)return {status:404,codigo:"instalacao_nao_encontrada"};
    if(d.requestId){
      const [old]=tx.select().from(experimentalInstallationTasks).where(and(
        eq(experimentalInstallationTasks.campaignId,cid(req)),eq(experimentalInstallationTasks.requestId,d.requestId),
      )).limit(1).all();
      if(old)return old.payloadHash===payloadHash?{status:200,id:old.id,replay:true}:{status:409,codigo:"requestid_divergente"};
    }
    if(d.assignedStaffId){
      const [staff]=tx.select({id:experimentalInstallationStaff.id}).from(experimentalInstallationStaff).where(and(
        eq(experimentalInstallationStaff.id,d.assignedStaffId),eq(experimentalInstallationStaff.installationId,installation.id),
        eq(experimentalInstallationStaff.campaignId,cid(req)),eq(experimentalInstallationStaff.status,"ativo"),
      )).limit(1).all();
      if(!staff)return {status:404,codigo:"funcionario_nao_encontrado"};
    }
    const [currentInstallation]=tx.select({status:experimentalInstallations.status}).from(experimentalInstallations).where(and(eq(experimentalInstallations.id,installation.id),eq(experimentalInstallations.campaignId,cid(req)))).limit(1).all();
    if(currentInstallation?.status==="encerrada")return {status:409,codigo:"instalacao_encerrada"};
    const id=randomUUID(),now=new Date();
    tx.insert(experimentalInstallationTasks).values({
      id,campaignId:cid(req),installationId:installation.id,assignedStaffId:d.assignedStaffId??null,
      title:d.title,instructions:d.instructions,status:"pendente",priority:d.priority,
      requestId:d.requestId??null,payloadHash:d.requestId?payloadHash:null,createdByMembershipId:m.id,
      createdAt:now,updatedAt:now,
    }).run();
    if(d.assignedStaffId)tx.insert(experimentalInstallationAccess).values({
      id:randomUUID(),campaignId:cid(req),installationId:installation.id,staffId:d.assignedStaffId,
      scope:"tarefa",targetId:id,status:"ativa",reason:"tarefa explicitamente atribuída",
      grantedByMembershipId:m.id,grantedAt:now,createdAt:now,
    }).run();
    audit(tx,req,"instalacao_experimental.tarefa.criada",{installationId:installation.id,taskId:id,assignedStaffId:d.assignedStaffId??null});
    return {status:201,id,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});

function recursoExisteNaTx(tx:Tx,campaignId:string,installationId:string,companyId:string|null,type:string,resourceId:string):boolean{
  if(type==="vehicle"){
    const [row]=tx.select().from(vehicles).where(and(eq(vehicles.id,resourceId),eq(vehicles.campaignId,campaignId))).limit(1).all();
    if(!row)return false;
    if(row.ownerType==="empresa")return !!companyId&&row.ownerId===companyId;
    if(row.characterId)return !!tx.select({id:experimentalInstallationStaff.id}).from(experimentalInstallationStaff).where(and(
      eq(experimentalInstallationStaff.installationId,installationId),eq(experimentalInstallationStaff.campaignId,campaignId),
      eq(experimentalInstallationStaff.characterId,row.characterId),eq(experimentalInstallationStaff.status,"ativo"),
    )).limit(1).all()[0];
    return false;
  }
  if(type==="inventory"||type==="equipment"){
    const characterId=type==="inventory"
      ?tx.select({characterId:inventoryEntries.characterId}).from(inventoryEntries).where(eq(inventoryEntries.id,resourceId)).limit(1).all()[0]?.characterId
      :tx.select({characterId:equipmentEntries.characterId}).from(equipmentEntries).where(eq(equipmentEntries.id,resourceId)).limit(1).all()[0]?.characterId;
    if(!characterId)return false;
    const [person]=tx.select({id:characters.id}).from(characters).where(and(
      eq(characters.id,characterId),eq(characters.campaignId,campaignId),
    )).limit(1).all();
    if(!person)return false;
    return !!tx.select({id:experimentalInstallationStaff.id}).from(experimentalInstallationStaff).where(and(
      eq(experimentalInstallationStaff.installationId,installationId),eq(experimentalInstallationStaff.campaignId,campaignId),
      eq(experimentalInstallationStaff.characterId,characterId),eq(experimentalInstallationStaff.status,"ativo"),
    )).limit(1).all()[0];
  }
  if(type==="money_transaction"){
    const [row]=tx.select().from(moneyTransactions).where(and(
      eq(moneyTransactions.id,resourceId),eq(moneyTransactions.campaignId,campaignId),
    )).limit(1).all();
    return !!row&&!!companyId&&row.companyId===companyId;
  }
  return false;
}
instalacoesExperimentaisRouter.post("/:installationId/recursos",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    resourceType:z.enum(["vehicle","inventory","equipment","money_transaction"]),
    resourceId:z.string().min(1),notes:z.string().max(1000).nullable().optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [installation]=tx.select().from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(!installation)return {status:404,codigo:"instalacao_nao_encontrada"};
    if(installation.status==="encerrada")return {status:409,codigo:"instalacao_encerrada"};
    if(!recursoExisteNaTx(tx,cid(req),installation.id,installation.companyId,d.resourceType,d.resourceId))
      return {status:400,codigo:"recurso_inexistente_na_campanha_ou_sem_vinculo"};
    const [old]=tx.select().from(experimentalInstallationAssets).where(and(
      eq(experimentalInstallationAssets.installationId,installation.id),
      eq(experimentalInstallationAssets.resourceType,d.resourceType),
      eq(experimentalInstallationAssets.resourceId,d.resourceId),
    )).limit(1).all();
    if(old)return {status:200,id:old.id,replay:true};
    const id=randomUUID();
    tx.insert(experimentalInstallationAssets).values({
      id,campaignId:cid(req),installationId:installation.id,resourceType:d.resourceType,resourceId:d.resourceId,
      status:"vinculado",notes:d.notes??null,linkedByMembershipId:m.id,createdAt:new Date(),
    }).run();
    audit(tx,req,"instalacao_experimental.recurso.vinculado",{installationId:installation.id,assetId:id,resourceType:d.resourceType,resourceId:d.resourceId});
    return {status:201,id,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});
instalacoesExperimentaisRouter.post("/:installationId/sujeitos",requirePapel("mestre"),(req,res)=>{
  const parsed=z.object({
    characterId:z.string().min(1),relation:z.enum(["observado","retido","em_estudo","liberado","transferido"]),
    notes:z.string().max(2000).nullable().optional(),
  }).strict().safeParse(req.body??{});
  if(!parsed.success)return erro(res,400,"dados_invalidos");
  const d=parsed.data;
  const r=db.transaction(tx=>{
    const m=membroAtivoNaTx(tx,req);
    if(!m||m.role!=="mestre")return semMestre();
    const [installation]=tx.select({id:experimentalInstallations.id,status:experimentalInstallations.status}).from(experimentalInstallations).where(and(
      eq(experimentalInstallations.id,iid(req)),eq(experimentalInstallations.campaignId,cid(req)),
    )).limit(1).all();
    if(!installation)return {status:404,codigo:"instalacao_nao_encontrada"};
    if(installation.status==="encerrada")return {status:409,codigo:"instalacao_encerrada"};
    const [person]=tx.select({id:characters.id}).from(characters).where(and(
      eq(characters.id,d.characterId),eq(characters.campaignId,cid(req)),
    )).limit(1).all();
    if(!person)return {status:404,codigo:"pessoa_nao_encontrada_na_campanha"};
    const [active]=tx.select().from(experimentalInstallationSubjects).where(and(
      eq(experimentalInstallationSubjects.installationId,installation.id),
      eq(experimentalInstallationSubjects.characterId,d.characterId),
      eq(experimentalInstallationSubjects.status,"ativo"),
    )).limit(1).all();
    if(active)return {status:409,codigo:"pessoa_ja_vinculada"};
    const id=randomUUID(),now=new Date();
    tx.insert(experimentalInstallationSubjects).values({
      id,campaignId:cid(req),installationId:installation.id,characterId:d.characterId,
      relation:d.relation,status:"ativo",notes:d.notes??null,recordedByMembershipId:m.id,
      createdAt:now,updatedAt:now,
    }).run();
    audit(tx,req,"instalacao_experimental.sujeito.vinculado",{installationId:installation.id,subjectId:id,characterId:d.characterId,relation:d.relation});
    return {status:201,id,replay:false};
  });
  if("codigo"in r)return erro(res,r.status,r.codigo??"erro");
  res.status(r.status).json({id:r.id,replay:r.replay});
});
