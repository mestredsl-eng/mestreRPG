import assert from "node:assert/strict";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { hashPayloadInstalacao,instalacaoAtivaNaTx,mestreAtivoInstalacaoNaTx,membershipAtivaInstalacaoNaTx } from "../src/lib/instalacoes-experimentais.js";

test("EXP-1 isola idempotência de equipe e tarefa por instalação",()=>{
 const payload={requestId:"repetido",title:"Inspecionar",instructions:"Conferir material"};
 const primeira=hashPayloadInstalacao("instalacao-a","mestre",payload);
 const repeticao=hashPayloadInstalacao("instalacao-a","mestre",payload);
 const outraInstalacao=hashPayloadInstalacao("instalacao-b","mestre",payload);
 assert.equal(primeira,repeticao,"mesma instalação, ator e payload preservam replay idempotente");
 assert.notEqual(primeira,outraInstalacao,"o mesmo requestId/payload em outra instalação não pode ser replay da primeira");
});

test("EXP-1 compartimenta instalação, tarefa, finalidade, local e recursos",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"mestre-exp1-"));
 const env={banco:process.env.MESTRE_BANCO,arquivos:process.env.MESTRE_ARQUIVOS,backups:process.env.MESTRE_BACKUPS,state:process.env.MESTRE_STATE_DIR};
 process.env.MESTRE_BANCO=join(dir,"teste.db");process.env.MESTRE_ARQUIVOS=join(dir,"arquivos");
 process.env.MESTRE_BACKUPS=join(dir,"backups");process.env.MESTRE_STATE_DIR=join(dir,"state");
 const {getDb,fecharBanco}=await import("../src/db/index.js");
 try{
  const db=getDb();migrate(db,{migrationsFolder:fileURLToPath(new URL("../migrations",import.meta.url))});
  const now=new Date("2026-12-19T12:00:00.000Z");
  db.insert(schema.users).values([
   {id:"um",username:"mestre",passwordHash:"x",createdAt:now,updatedAt:now},
   {id:"up",username:"jogador",passwordHash:"x",createdAt:now,updatedAt:now},
  ]).run();
  db.insert(schema.campaigns).values({id:"c1",name:"Campanha",ownerId:"um",createdAt:now,updatedAt:now}).run();
  db.insert(schema.memberships).values([
   {id:"mm",campaignId:"c1",userId:"um",role:"mestre",status:"ativo",createdAt:now,updatedAt:now},
   {id:"mp",campaignId:"c1",userId:"up",role:"jogador",status:"ativo",createdAt:now,updatedAt:now},
  ]).run();
  db.insert(schema.characters).values([
   {id:"pc",campaignId:"c1",membershipId:"mp",name:"Jogador",data:{},overrides:{},status:"aprovada",isNpc:false,createdAt:now,updatedAt:now},
   {id:"pcdraft",campaignId:"c1",membershipId:"mp",name:"Jogador em rascunho",data:{},overrides:{},status:"rascunho",isNpc:false,createdAt:now,updatedAt:now},
   {id:"pcreaberta",campaignId:"c1",membershipId:"mp",name:"Jogador reaberto",data:{},overrides:{},status:"reaberta",isNpc:false,createdAt:now,updatedAt:now},
   {id:"npc",campaignId:"c1",membershipId:"mm",name:"Funcionário",data:{},overrides:{},status:"aprovada",isNpc:true,createdAt:now,updatedAt:now},
   {id:"subject",campaignId:"c1",membershipId:"mm",name:"Observado",data:{},overrides:{},status:"aprovada",isNpc:true,createdAt:now,updatedAt:now},
  ]).run();
  db.insert(schema.companies).values({id:"co",campaignId:"c1",name:"Instituto",status:"ativo",data:{},createdAt:now,updatedAt:now}).run();
  db.insert(schema.factions).values({id:"f",campaignId:"c1",name:"Célula",discoveryScope:"concedida",status:"ativa",companyId:"co",createdAt:now,updatedAt:now}).run();
  db.insert(schema.factionMembers).values({id:"fm",campaignId:"c1",factionId:"f",characterId:"npc",affiliation:"membro",status:"ativo",createdAt:now,updatedAt:now}).run();
  db.insert(schema.factionKnowledge).values({id:"fk",campaignId:"c1",factionId:"f",key:"protocolo",label:"Protocolo",content:"Conteúdo restrito",accessScope:"concedida",status:"ativo",createdAt:now,updatedAt:now}).run();
  db.insert(schema.factionAccessGrants).values({id:"fag",campaignId:"c1",factionId:"f",factionMemberId:"fm",targetType:"existencia",targetId:"__existencia__",status:"ativa",grantedAt:now,createdAt:now}).run();
  db.insert(schema.factionEvidence).values({id:"fe",campaignId:"c1",factionId:"f",knowledgeId:"fk",sourceType:"manual",summary:"Registro de evidência",confidence:"certeza",recordedAt:now}).run();
  db.insert(schema.properties).values({id:"prop",campaignId:"c1",tipo:"comercial",descricao:"Prédio",companyId:"co",status:"disponivel",createdAt:now,updatedAt:now}).run();
  db.insert(schema.vehicles).values({id:"v",campaignId:"c1",name:"Van existente",kind:"carro",ownerType:"empresa",ownerId:"co",ownership:"propriedade",data:{},createdAt:now,updatedAt:now}).run();
  db.insert(schema.inventoryEntries).values({id:"inv",characterId:"npc",name:"Maleta",quantity:1,data:{},createdAt:now,updatedAt:now}).run();
  db.insert(schema.experimentalInstallations).values({
   id:"lab",campaignId:"c1",factionId:"f",propertyId:"prop",companyId:"co",codename:"Unidade Norte",
   purpose:"Investigar fenômenos sobrenaturais.",status:"ativa",secrecy:"compartimentada",
   createdByMembershipId:"mm",createdAt:now,updatedAt:now,
  }).run();
  db.insert(schema.experimentalInstallationStaff).values([
   {id:"sp",campaignId:"c1",installationId:"lab",characterId:"pc",functionKey:"analista",status:"ativo",addedByMembershipId:"mm",createdAt:now,updatedAt:now},
   {id:"spdraft",campaignId:"c1",installationId:"lab",characterId:"pcdraft",functionKey:"analista",status:"ativo",addedByMembershipId:"mm",createdAt:now,updatedAt:now},
   {id:"sn",campaignId:"c1",installationId:"lab",characterId:"npc",factionMemberId:"fm",functionKey:"logística",status:"ativo",addedByMembershipId:"mm",createdAt:now,updatedAt:now},
  ]).run();
  db.insert(schema.experimentalInstallationTasks).values({
   id:"task",campaignId:"c1",installationId:"lab",assignedStaffId:"sp",title:"Conferir entrega",
   instructions:"Conferir pacote descrito na ordem.",status:"pendente",priority:5,createdByMembershipId:"mm",createdAt:now,updatedAt:now,
  }).run();
  assert.throws(()=>db.insert(schema.experimentalInstallationAccess).values({
   id:"invalid-scope-target",campaignId:"c1",installationId:"lab",staffId:"sp",
   scope:"finalidade",targetId:"apenas-parte",status:"ativa",
   grantedByMembershipId:"mm",grantedAt:now,createdAt:now,
  }).run(),"SQLite rejeita alvo parcial em escopo global");
  db.insert(schema.experimentalInstallationAccess).values({
   id:"task-grant",campaignId:"c1",installationId:"lab",staffId:"sp",scope:"tarefa",targetId:"task",
   status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now,
  }).run();
  db.insert(schema.experimentalInstallationAssets).values({
   id:"asset",campaignId:"c1",installationId:"lab",resourceType:"vehicle",resourceId:"v",
   status:"vinculado",linkedByMembershipId:"mm",createdAt:now,
  }).run();
  db.insert(schema.experimentalInstallationSubjects).values({
   id:"subject-link",campaignId:"c1",installationId:"lab",characterId:"subject",relation:"observado",
   status:"ativo",recordedByMembershipId:"mm",createdAt:now,updatedAt:now,
  }).run();
  const {exportarCampanha}=await import("../src/lib/estado.js");
  const pacoteEstado=await exportarCampanha("c1");
  assert.deepEqual(pacoteEstado.properties?.map(x=>x.id),["prop"]);
  assert.deepEqual(pacoteEstado.factions?.map(x=>x.id),["f"]);
  assert.deepEqual(pacoteEstado.factionMembers?.map(x=>x.id),["fm"]);
  assert.deepEqual(pacoteEstado.factionKnowledge?.map(x=>x.id),["fk"]);
  assert.deepEqual(pacoteEstado.factionAccessGrants?.map(x=>x.id),["fag"]);
  assert.deepEqual(pacoteEstado.factionEvidence?.map(x=>x.id),["fe"]);
  assert.deepEqual(pacoteEstado.experimentalInstallations?.map(x=>x.id),["lab"]);
  assert.deepEqual(pacoteEstado.experimentalInstallationStaff?.map(x=>x.id).sort(),["sn","sp","spdraft"]);
  assert.deepEqual(pacoteEstado.experimentalInstallationTasks?.map(x=>x.id),["task"]);
  assert.deepEqual(pacoteEstado.experimentalInstallationAccess?.map(x=>x.id).sort(),["task-grant"]);
  assert.deepEqual(pacoteEstado.experimentalInstallationAssets?.map(x=>x.id),["asset"]);
  assert.deepEqual(pacoteEstado.experimentalInstallationSubjects?.map(x=>x.id),["subject-link"]);
  const {restaurarEstado}=await import("../src/lib/restaurar.js");
  await restaurarEstado("c1",pacoteEstado,{origem:"interna"});
  assert.equal(db.select().from(schema.experimentalInstallations).where(eq(schema.experimentalInstallations.id,"lab")).all().length,1,
    "restore preserva a instalação e suas dependências");
  assert.equal(db.select().from(schema.experimentalInstallationStaff).where(eq(schema.experimentalInstallationStaff.id,"sn")).all().length,1,
    "restore preserva equipe e vínculo SOC-1");
  assert.equal(db.select().from(schema.experimentalInstallationAccess).where(eq(schema.experimentalInstallationAccess.id,"task-grant")).all().length,1,
    "restore preserva concessões específicas");
  assert.equal(db.select().from(schema.factionEvidence).where(eq(schema.factionEvidence.id,"fe")).all().length,1,
    "restore preserva evidências SOC-1");
  const {projetarInstalacaoNaTx,calcularVisibilidadeLocalizacoesInstalacaoNaTx}=await import("../src/lib/instalacoes-experimentais.js");
  const visibilidadeSemLocalizacao=db.transaction(tx=>calcularVisibilidadeLocalizacoesInstalacaoNaTx(tx,{
    campaignId:"c1",membershipId:"mp",role:"jogador",
  }));
  assert.equal(visibilidadeSemLocalizacao.protectedPropertyIds.has("prop"),true,
    "imóvel ligado a instalação entra no conjunto protegido");
  assert.equal(visibilidadeSemLocalizacao.visiblePropertyIds.has("prop"),false,
    "titular sem grant de localização não descobre imóvel compartimentado");
  // Campos de projeção cartográfica são adicionados após o round-trip:
  // os IDs são referências fracas e a fixture não precisa criar o mapa.
  db.update(schema.properties).set({
    worldPlaceId:"place-1",territoryId:"territory-1",enderecoLivre:"Rua Secreta",occupantCharacterId:"npc",
  }).where(eq(schema.properties.id,"prop")).run();
  const {projetarPropriedade}=await import("../src/routes/properties.js");
  const propriedadeFixture=db.select().from(schema.properties).where(eq(schema.properties.id,"prop")).get()!;
  const projecaoOculta=projetarPropriedade(propriedadeFixture,true,true,true);
  assert.equal(projecaoOculta.enderecoLivre,null,"sem grant, o endereço não aparece");
  assert.equal(projecaoOculta.worldPlaceId,null,"IDs cartográficos não aparecem na projeção compartimentada");
  assert.equal(projecaoOculta.territoryId,null);
  assert.equal(projecaoOculta.occupantCharacterId,null,"ocupantes não são liberados pelo grant de localização");
  const projecaoMestre=projetarPropriedade(propriedadeFixture,true,false,false);
  assert.equal(projecaoMestre.worldPlaceId,"place-1","Mestre mantém acesso administrativo completo");
  const view=(role:"mestre"|"jogador",membershipId:string,characterId?:string)=>
   db.transaction(tx=>projetarInstalacaoNaTx(tx,{campaignId:"c1",installationId:"lab",membershipId,role,characterId}));
  assert.equal(view("jogador","mp","pc"),null,"sem grant de existência não há descoberta");
  assert.equal(view("jogador","mp","pcdraft"),null,
    "personagem em rascunho não consulta instalação mesmo com equipe e grant ativos");

  const {personagemJogavelNaTx}=await import("../src/lib/instalacoes-experimentais.js");
  assert.equal(db.transaction(tx=>personagemJogavelNaTx(tx,"c1","mp","pcdraft")),false,
    "rascunho não passa pelo helper compartilhado de elegibilidade");
  assert.equal(db.transaction(tx=>personagemJogavelNaTx(tx,"c1","mp","pcreaberta")),true,
    "personagem reaberto continua elegível para acesso de jogador");
  db.insert(schema.experimentalInstallationAccess).values([
   {id:"exist-grant",campaignId:"c1",installationId:"lab",staffId:"sp",scope:"existencia",targetId:"__existencia__",
    status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
   {id:"exist-draft",campaignId:"c1",installationId:"lab",staffId:"spdraft",scope:"existencia",targetId:"__existencia__",
    status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
  ]).run();
  assert.equal(db.transaction(tx=>instalacaoAtivaNaTx(tx,"c1","lab")),true,
    "instalação ativa permite operação de jogador");
  db.update(schema.experimentalInstallations).set({status:"configurada"}).where(eq(schema.experimentalInstallations.id,"lab")).run();
  assert.equal(db.transaction(tx=>instalacaoAtivaNaTx(tx,"c1","lab")),false,
    "instalação configurada não permite operação de jogador");
  db.update(schema.experimentalInstallations).set({status:"ativa"}).where(eq(schema.experimentalInstallations.id,"lab")).run();
  db.update(schema.experimentalInstallations).set({status:"suspensa"}).where(eq(schema.experimentalInstallations.id,"lab")).run();
  assert.equal(db.transaction(tx=>instalacaoAtivaNaTx(tx,"c1","lab")),false,
    "instalação suspensa não permite operação de jogador");
  db.update(schema.experimentalInstallations).set({status:"ativa"}).where(eq(schema.experimentalInstallations.id,"lab")).run();
  const {staffPodeExecutarTarefaNaTx}=await import("../src/lib/instalacoes-experimentais.js");
  assert.equal(db.transaction(tx=>staffPodeExecutarTarefaNaTx(tx,"c1","lab","sp","task")),true,
    "executar tarefa exige grants ativos de existência e da tarefa");
  db.update(schema.experimentalInstallationAccess).set({status:"revogada"})
    .where(eq(schema.experimentalInstallationAccess.id,"exist-grant")).run();
  assert.equal(db.transaction(tx=>staffPodeExecutarTarefaNaTx(tx,"c1","lab","sp","task")),false,
    "revogar existência bloqueia tarefa mesmo que o grant específico continue ativo");
  db.update(schema.experimentalInstallationAccess).set({status:"ativa"})
    .where(eq(schema.experimentalInstallationAccess.id,"exist-grant")).run();

  const restricted=view("jogador","mp","pc") as Record<string,unknown>;
  assert.equal((restricted.instalacao as Record<string,unknown>).codename,"Unidade Norte");
  assert.equal("localizacao" in restricted,false);assert.equal("finalidade" in restricted,false);
  assert.equal("equipe" in restricted,false);assert.equal("recursos" in restricted,false);assert.equal("sujeitos" in restricted,false);
  assert.deepEqual((restricted.tarefas as {id:string}[]).map(x=>x.id),["task"]);
  const tarefaProjetada=(restricted.tarefas as Record<string,unknown>[])[0];
  assert.deepEqual(Object.keys(tarefaProjetada).sort(),[
    "assignedStaffId","createdAt","id","instructions","priority","status","title","updatedAt",
  ].sort(),"jogador recebe apenas os campos operacionais da tarefa, sem IDs internos de auditoria ou hash de idempotência");
  db.insert(schema.experimentalInstallationAccess).values([
   {id:"location-grant",campaignId:"c1",installationId:"lab",staffId:"sp",scope:"localizacao",targetId:"__all__",status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
   {id:"purpose-grant",campaignId:"c1",installationId:"lab",staffId:"sp",scope:"finalidade",targetId:"__all__",status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
  ]).run();
  const more=view("jogador","mp","pc") as Record<string,unknown>;
  const visibilidadeComLocalizacao=db.transaction(tx=>calcularVisibilidadeLocalizacoesInstalacaoNaTx(tx,{
    campaignId:"c1",membershipId:"mp",role:"jogador",
  }));
  assert.equal(visibilidadeComLocalizacao.visiblePropertyIds.has("prop"),true,
    "grant ativo de localização libera o imóvel apenas ao personagem autorizado");
  const projecaoComLocalizacao=projetarPropriedade(propriedadeFixture,true,false,true);
  assert.equal(projecaoComLocalizacao.enderecoLivre,"Rua Secreta","grant libera o endereço ao observador autorizado");
  assert.equal(projecaoComLocalizacao.worldPlaceId,null,"grant textual não libera IDs cartográficos");
  assert.equal(projecaoComLocalizacao.territoryId,null);
  assert.equal(projecaoComLocalizacao.descricao,null,"descrição do imóvel não amplia o escopo de localização");
  assert.equal(projecaoComLocalizacao.occupantCharacterId,null);
  const projecaoStaffAutorizado=projetarPropriedade(propriedadeFixture,false,false,true,true);
  assert.equal(projecaoStaffAutorizado.enderecoLivre,"Rua Secreta",
    "grant de localização libera o endereço ao funcionário mesmo sem titularidade do imóvel");
  assert.equal(projecaoStaffAutorizado.valorCents,null,
    "grant de localização não libera o valor de mercado ao funcionário");
  assert.equal(projecaoStaffAutorizado.occupantCharacterId,null,
    "grant de localização não libera ocupantes");
  assert.equal((more.localizacao as Record<string,unknown>).enderecoLivre,null);
  assert.equal("descricao" in (more.localizacao as Record<string,unknown>),false,
    "grant de localização não revela a descrição privada do imóvel");
  assert.equal("id" in (more.localizacao as Record<string,unknown>),false,
    "grant de endereço não revela ID interno de imóvel");
  assert.equal("worldPlaceId" in (more.localizacao as Record<string,unknown>),false,
    "grant de endereço não contorna ACL cartográfica");
  assert.equal("territoryId" in (more.localizacao as Record<string,unknown>),false,
    "grant de endereço não revela ID interno de território");
  assert.equal(more.finalidade,"Investigar fenômenos sobrenaturais.");
  assert.equal("equipe" in more,false);
  const master=view("mestre","mm") as Record<string,unknown>;
  assert.equal((master.equipe as unknown[]).length,3,
    "Mestre mantém visão administrativa dos três vínculos, inclusive o rascunho que não pode consultar como jogador");
  assert.equal((master.recursos as unknown[]).length,1);
  assert.equal((master.sujeitos as unknown[]).length,1);
  db.update(schema.experimentalInstallationStaff).set({status:"suspenso"}).where(eq(schema.experimentalInstallationStaff.id,"sp")).run();
  assert.equal(view("jogador","mp","pc"),null,"funcionário suspenso deixa de ter visão");
  db.update(schema.experimentalInstallationStaff).set({status:"ativo"}).where(eq(schema.experimentalInstallationStaff.id,"sp")).run();
  db.update(schema.experimentalInstallationAccess).set({status:"revogada"}).where(eq(schema.experimentalInstallationAccess.staffId,"sp")).run();
  assert.equal(view("jogador","mp","pc"),null,"reativar equipe não restaura grants revogados");
  const identidadeMestre={campaignId:"c1",membershipId:"mm",userId:"um"};
  assert.equal(db.transaction(tx=>mestreAtivoInstalacaoNaTx(tx,identidadeMestre)),true,
    "Mestre ativo é reconhecido no snapshot da transação");
  db.update(schema.memberships).set({role:"jogador"}).where(eq(schema.memberships.id,"mm")).run();
  assert.equal(db.transaction(tx=>mestreAtivoInstalacaoNaTx(tx,identidadeMestre)),false,
    "rebaixamento Mestre→jogador é visto dentro da nova transação");
  assert.equal(db.transaction(tx=>membershipAtivaInstalacaoNaTx(tx,identidadeMestre)?.role),"jogador",
    "papel atual é retornado, nunca reutiliza o snapshot antigo");
  assert.equal(db.transaction(tx=>membershipAtivaInstalacaoNaTx(tx,{...identidadeMestre,campaignId:"outra-campanha"})),null,
    "membership de outra campanha não satisfaz a autorização");
  assert.equal(db.transaction(tx=>membershipAtivaInstalacaoNaTx(tx,{...identidadeMestre,userId:"outro-usuario"})),null,
    "membership de outra conta não satisfaz a autorização");
  db.update(schema.memberships).set({status:"bloqueado"}).where(eq(schema.memberships.id,"mm")).run();
  assert.equal(db.transaction(tx=>membershipAtivaInstalacaoNaTx(tx,identidadeMestre)),null,
    "membership bloqueada não autoriza leitura nem escrita");
 }finally{
  try{fecharBanco();}finally{
   for(const [key,value] of Object.entries(env)){
    const name=({banco:"MESTRE_BANCO",arquivos:"MESTRE_ARQUIVOS",backups:"MESTRE_BACKUPS",state:"MESTRE_STATE_DIR"} as const)[key as keyof typeof env];
    if(value===undefined)delete process.env[name];else process.env[name]=value;
   }
   rmSync(dir,{recursive:true,force:true});
  }
 }
});
