import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "./titularidade.js";
import {
  characters,experimentalInstallationAccess,experimentalInstallationAssets,
  experimentalInstallationStaff,experimentalInstallationSubjects,
  experimentalInstallationTasks,experimentalInstallations,memberships,properties,
} from "../db/schema.js";

export interface ReferenciaMembershipInstalacao {
  campaignId:string;
  membershipId:string;
  userId:string;
}

/** Revalida a filiação e o papel no snapshot da operação protegida. */
export function membershipAtivaInstalacaoNaTx(tx:Tx,ref:ReferenciaMembershipInstalacao) {
  const [membership]=tx.select({id:memberships.id,role:memberships.role,status:memberships.status})
    .from(memberships).where(and(
      eq(memberships.id,ref.membershipId),
      eq(memberships.campaignId,ref.campaignId),
      eq(memberships.userId,ref.userId),
      eq(memberships.status,"ativo"),
    )).limit(1).all();
  return membership??null;
}

export function mestreAtivoInstalacaoNaTx(tx:Tx,ref:ReferenciaMembershipInstalacao):boolean {
  return membershipAtivaInstalacaoNaTx(tx,ref)?.role==="mestre";
}

/** Escritas de jogador só ocorrem enquanto a instalação está ativa. */
export function instalacaoAtivaNaTx(tx:Tx,campaignId:string,installationId:string):boolean {
  const [installation]=tx.select({status:experimentalInstallations.status}).from(experimentalInstallations).where(and(
    eq(experimentalInstallations.id,installationId),eq(experimentalInstallations.campaignId,campaignId),
  )).limit(1).all();
  return installation?.status==="ativa";
}

/** Somente personagens aprovados/reabertos e não-NPCs podem agir pela conta de jogador. */
export function personagemJogavelNaTx(
  tx:Tx,campaignId:string,membershipId:string,characterId:string,
):boolean {
  return !!tx.select({id:characters.id}).from(characters).where(and(
    eq(characters.id,characterId),eq(characters.campaignId,campaignId),
    eq(characters.membershipId,membershipId),eq(characters.isNpc,false),
    inArray(characters.status,["aprovada","reaberta"]),
  )).limit(1).all()[0];
}

const EXISTENCIA="__existencia__";
const TODAS="__all__";
/** Executar tarefa exige existência autorizada E concessão da tarefa. */
export function staffPodeExecutarTarefaNaTx(
  tx:Tx,campaignId:string,installationId:string,staffId:string,taskId:string,
):boolean {
  const grants=tx.select({scope:experimentalInstallationAccess.scope,targetId:experimentalInstallationAccess.targetId})
    .from(experimentalInstallationAccess).where(and(
      eq(experimentalInstallationAccess.campaignId,campaignId),
      eq(experimentalInstallationAccess.installationId,installationId),
      eq(experimentalInstallationAccess.staffId,staffId),
      eq(experimentalInstallationAccess.status,"ativa"),
    )).all();
  const existencia=grants.some(g=>g.scope==="existencia"&&g.targetId===EXISTENCIA);
  const tarefa=grants.some(g=>g.scope==="tarefa"&&(g.targetId===TODAS||g.targetId===taskId));
  return existencia&&tarefa;
}


export interface ContextoVisaoInstalacao {
  campaignId:string;installationId:string;membershipId:string;
  role:"mestre"|"jogador"|"espectador";characterId?:string|null;
}

/** A função/emprego não substitui a concessão de acesso por seção. */
export function projetarInstalacaoNaTx(tx:Tx,ctx:ContextoVisaoInstalacao) {
  const mestre=ctx.role==="mestre";
  const [installation]=tx.select().from(experimentalInstallations).where(and(
    eq(experimentalInstallations.id,ctx.installationId),
    eq(experimentalInstallations.campaignId,ctx.campaignId),
  )).limit(1).all();
  if(!installation||(!mestre&&installation.status!=="ativa"))return null;

  let staffId:string|null=null;
  const scopes=new Set<string>(),taskGrants=new Set<string>();
  if(!mestre){
    if(!ctx.characterId)return null;
    if(!personagemJogavelNaTx(tx,ctx.campaignId,ctx.membershipId,ctx.characterId))return null;
    const [staff]=tx.select().from(experimentalInstallationStaff).where(and(
      eq(experimentalInstallationStaff.campaignId,ctx.campaignId),
      eq(experimentalInstallationStaff.installationId,ctx.installationId),
      eq(experimentalInstallationStaff.characterId,ctx.characterId),
      eq(experimentalInstallationStaff.status,"ativo"),
    )).limit(1).all();
    if(!staff)return null;
    staffId=staff.id;
    const grants=tx.select().from(experimentalInstallationAccess).where(and(
      eq(experimentalInstallationAccess.campaignId,ctx.campaignId),
      eq(experimentalInstallationAccess.installationId,ctx.installationId),
      eq(experimentalInstallationAccess.staffId,staff.id),
      eq(experimentalInstallationAccess.status,"ativa"),
    )).all();
    if(!grants.some(g=>g.scope==="existencia"&&g.targetId===EXISTENCIA))return null;
    for(const grant of grants){
      if(grant.scope==="tarefa")taskGrants.add(grant.targetId);
      else scopes.add(grant.scope);
    }
  }

  const view:Record<string,unknown>={
    instalacao:mestre?{...installation}:{id:installation.id,codename:installation.codename,
      category:installation.category,status:installation.status,secrecy:installation.secrecy},
    minhaDesignacao:staffId?tx.select({
      id:experimentalInstallationStaff.id,functionKey:experimentalInstallationStaff.functionKey,
      status:experimentalInstallationStaff.status,
    }).from(experimentalInstallationStaff).where(eq(experimentalInstallationStaff.id,staffId)).limit(1).all()[0]??null:null,
  };
  if(mestre||scopes.has("localizacao")){
    const [property]=tx.select({
      id:properties.id,tipo:properties.tipo,descricao:properties.descricao,
      enderecoLivre:properties.enderecoLivre,worldPlaceId:properties.worldPlaceId,territoryId:properties.territoryId,
    }).from(properties).where(and(
      eq(properties.id,installation.propertyId),eq(properties.campaignId,ctx.campaignId),
    )).limit(1).all();
    // IDs cartográficos permanecem internos. A integração com mapa deve
    // resolver visibilidade pelo serviço canônico de percepção, não pelo grant
    // textual de localização desta instalação.
    view.localizacao=mestre
      ? property??null
      : property?{
          tipo:property.tipo,
          // Grant de localização não libera a descrição privada do imóvel.
          // O endpoint da instalação não replica endereço bruto; o endereço autorizado
           // é entregue somente pela projeção imobiliária canônica.
           enderecoLivre:null,
        }:null;
  }
  if(mestre||scopes.has("finalidade"))view.finalidade=installation.purpose;
  if(mestre||scopes.has("equipe")){
    view.equipe=tx.select({
      id:experimentalInstallationStaff.id,characterId:experimentalInstallationStaff.characterId,
      characterName:characters.name,functionKey:experimentalInstallationStaff.functionKey,
      status:experimentalInstallationStaff.status,
    }).from(experimentalInstallationStaff).innerJoin(characters,eq(characters.id,experimentalInstallationStaff.characterId))
      .where(and(eq(experimentalInstallationStaff.campaignId,ctx.campaignId),
        eq(experimentalInstallationStaff.installationId,ctx.installationId),
        ...(mestre?[]:[eq(experimentalInstallationStaff.status,"ativo")]))).all();
  }
  if(mestre){
    view.tarefas=tx.select().from(experimentalInstallationTasks).where(and(
      eq(experimentalInstallationTasks.campaignId,ctx.campaignId),
      eq(experimentalInstallationTasks.installationId,ctx.installationId),
    )).all();
    view.recursos=tx.select().from(experimentalInstallationAssets).where(and(
      eq(experimentalInstallationAssets.campaignId,ctx.campaignId),
      eq(experimentalInstallationAssets.installationId,ctx.installationId),
    )).all();
    view.sujeitos=tx.select({
      id:experimentalInstallationSubjects.id,characterId:experimentalInstallationSubjects.characterId,
      characterName:characters.name,relation:experimentalInstallationSubjects.relation,
      status:experimentalInstallationSubjects.status,notes:experimentalInstallationSubjects.notes,
    }).from(experimentalInstallationSubjects).innerJoin(characters,eq(characters.id,experimentalInstallationSubjects.characterId))
      .where(and(eq(experimentalInstallationSubjects.campaignId,ctx.campaignId),
        eq(experimentalInstallationSubjects.installationId,ctx.installationId))).all();
    view.acessos=tx.select().from(experimentalInstallationAccess).where(and(
      eq(experimentalInstallationAccess.campaignId,ctx.campaignId),
      eq(experimentalInstallationAccess.installationId,ctx.installationId),
    )).all();
  }else{
    if(taskGrants.size){
      const allTasks=tx.select().from(experimentalInstallationTasks).where(and(
        eq(experimentalInstallationTasks.campaignId,ctx.campaignId),
        eq(experimentalInstallationTasks.installationId,ctx.installationId),
      )).all();
      view.tarefas=allTasks.filter(t=>taskGrants.has(TODAS)||taskGrants.has(t.id)).map(t=>({
        id:t.id,title:t.title,instructions:t.instructions,status:t.status,
        priority:t.priority,assignedStaffId:t.assignedStaffId,
        createdAt:t.createdAt,updatedAt:t.updatedAt,
      }));
    }
    if(scopes.has("recursos"))view.recursos=tx.select({
      id:experimentalInstallationAssets.id,resourceType:experimentalInstallationAssets.resourceType,
      resourceId:experimentalInstallationAssets.resourceId,status:experimentalInstallationAssets.status,
    }).from(experimentalInstallationAssets).where(and(
      eq(experimentalInstallationAssets.campaignId,ctx.campaignId),
      eq(experimentalInstallationAssets.installationId,ctx.installationId),
      eq(experimentalInstallationAssets.status,"vinculado"),
    )).all();
    if(scopes.has("sujeitos"))view.sujeitos=tx.select({
      id:experimentalInstallationSubjects.id,characterId:experimentalInstallationSubjects.characterId,
      characterName:characters.name,relation:experimentalInstallationSubjects.relation,
      status:experimentalInstallationSubjects.status,
    }).from(experimentalInstallationSubjects).innerJoin(characters,eq(characters.id,experimentalInstallationSubjects.characterId))
      .where(and(eq(experimentalInstallationSubjects.campaignId,ctx.campaignId),
        eq(experimentalInstallationSubjects.installationId,ctx.installationId),
        eq(experimentalInstallationSubjects.status,"ativo"))).all();
  }
  return view;
}

/** Hash de idempotência isolado por instalação, ator e payload. */
export function hashPayloadInstalacao(installationId:string,actorId:string,payload:unknown):string {
  return createHash("sha256").update(JSON.stringify({installationId,actorId,payload})).digest("hex");
}

/**
 * Localizações de imóveis vinculados a instalações não são públicas por
 * padrão. A propriedade só pode ser projetada com localização quando o
 * observador tem existência + grant de localização em ao menos uma
 * instalação ativa naquele imóvel.
 */
export function calcularVisibilidadeLocalizacoesInstalacaoNaTx(
  tx:Tx,
  ctx:{campaignId:string;membershipId:string;role:ContextoVisaoInstalacao["role"]},
):{protectedPropertyIds:Set<string>;visiblePropertyIds:Set<string>} {
  const installations=tx.select({
    id:experimentalInstallations.id,
    propertyId:experimentalInstallations.propertyId,
  }).from(experimentalInstallations).where(
    eq(experimentalInstallations.campaignId,ctx.campaignId),
  ).all();
  const protectedPropertyIds=new Set(installations.map((i)=>i.propertyId));
  if(ctx.role==="mestre")return {protectedPropertyIds,visiblePropertyIds:new Set(protectedPropertyIds)};
  const visiblePropertyIds=new Set<string>();
  const ownCharacters=tx.select({id:characters.id}).from(characters).where(and(
    eq(characters.campaignId,ctx.campaignId),
    eq(characters.membershipId,ctx.membershipId),
    eq(characters.isNpc,false),
    inArray(characters.status,["aprovada","reaberta"]),
  )).all();
  for(const installation of installations){
    for(const character of ownCharacters){
      const view=projetarInstalacaoNaTx(tx,{
        campaignId:ctx.campaignId,
        installationId:installation.id,
        membershipId:ctx.membershipId,
        role:ctx.role,
        characterId:character.id,
      });
      if(view&&Object.prototype.hasOwnProperty.call(view,"localizacao")){
        visiblePropertyIds.add(installation.propertyId);
        break;
      }
    }
  }
  return {protectedPropertyIds,visiblePropertyIds};
}
