import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.js";
import { idsFaccoesVisiveisParaPersonagemNaTx, mestreAtivoNaTx, membershipAtivaNaTx } from "../src/lib/faccoes.js";

test("SOC-1 separa ACL de filiação, função, autoridade e evidência", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mestre-faccoes-"));
  const env = {
    banco:process.env.MESTRE_BANCO, arquivos:process.env.MESTRE_ARQUIVOS,
    backups:process.env.MESTRE_BACKUPS, state:process.env.MESTRE_STATE_DIR,
  };
  process.env.MESTRE_BANCO=join(dir,"teste.db");
  process.env.MESTRE_ARQUIVOS=join(dir,"arquivos");
  process.env.MESTRE_BACKUPS=join(dir,"backups");
  process.env.MESTRE_STATE_DIR=join(dir,"state");
  const {getDb,fecharBanco}=await import("../src/db/index.js");
  try {
    const db=getDb();
    migrate(db,{migrationsFolder:fileURLToPath(new URL("../migrations",import.meta.url))});
    const now=new Date("2026-12-19T12:00:00.000Z");
    db.insert(schema.users).values([
      {id:"um",username:"mestre",passwordHash:"x",createdAt:now,updatedAt:now},
      {id:"ua",username:"a",passwordHash:"x",createdAt:now,updatedAt:now},
      {id:"ub",username:"b",passwordHash:"x",createdAt:now,updatedAt:now},
      {id:"uo",username:"outro",passwordHash:"x",createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.campaigns).values([
      {id:"c1",name:"C1",ownerId:"um",createdAt:now,updatedAt:now},
      {id:"c2",name:"C2",ownerId:"uo",createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.memberships).values([
      {id:"mm",campaignId:"c1",userId:"um",role:"mestre",status:"ativo",createdAt:now,updatedAt:now},
      {id:"ma",campaignId:"c1",userId:"ua",role:"jogador",status:"ativo",createdAt:now,updatedAt:now},
      {id:"mb",campaignId:"c1",userId:"ub",role:"jogador",status:"ativo",createdAt:now,updatedAt:now},
      {id:"mo",campaignId:"c2",userId:"uo",role:"jogador",status:"ativo",createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.characters).values([
      {id:"pca",campaignId:"c1",membershipId:"ma",name:"A",data:{},overrides:{},status:"aprovada",isNpc:false,createdAt:now,updatedAt:now},
      {id:"pca2",campaignId:"c1",membershipId:"ma",name:"A sem concessão",data:{},overrides:{},status:"aprovada",isNpc:false,createdAt:now,updatedAt:now},
      {id:"pcb",campaignId:"c1",membershipId:"mb",name:"B",data:{},overrides:{},status:"aprovada",isNpc:false,createdAt:now,updatedAt:now},
      {id:"pcdraft",campaignId:"c1",membershipId:"ma",name:"Rascunho A",data:{},overrides:{},status:"rascunho",isNpc:false,createdAt:now,updatedAt:now},
      {id:"pcreaberta",campaignId:"c1",membershipId:"ma",name:"Reaberta A",data:{},overrides:{},status:"reaberta",isNpc:false,createdAt:now,updatedAt:now},
      {id:"pco",campaignId:"c2",membershipId:"mo",name:"O",data:{},overrides:{},status:"aprovada",isNpc:false,createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.factions).values([
      {id:"secret",campaignId:"c1",name:"Círculo",description:"Alvo secreto",discoveryScope:"concedida",status:"ativa",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
      {id:"public",campaignId:"c1",name:"Rede",discoveryScope:"campanha",status:"ativa",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.factionMembers).values({
      id:"fma",campaignId:"c1",factionId:"secret",characterId:"pca",affiliation:"infiltrado",
      functionKey:"pesquisador",authorityKey:"comandante",status:"ativo",createdByMembershipId:"mm",
      createdAt:now,updatedAt:now,
    }).run();
    db.insert(schema.factionMembers).values([
      {id:"fmdraft",campaignId:"c1",factionId:"secret",characterId:"pcdraft",affiliation:"rascunho",status:"ativo",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
      {id:"fmreaberta",campaignId:"c1",factionId:"secret",characterId:"pcreaberta",affiliation:"membro",status:"ativo",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.factionKnowledge).values([
      {id:"kpublic",campaignId:"c1",factionId:"secret",key:"fachada",label:"Fachada",content:"Clínica regular.",accessScope:"campanha",status:"ativo",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
      {id:"ksecret",campaignId:"c1",factionId:"secret",key:"objetivo",label:"Objetivo",content:"Capturar sobrenaturais.",accessScope:"concedida",status:"ativo",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
      {id:"kpublic2",campaignId:"c1",factionId:"public",key:"objetivo",label:"Objetivo",content:"Apoio comunitário.",accessScope:"campanha",status:"ativo",createdByMembershipId:"mm",createdAt:now,updatedAt:now},
    ]).run();
    db.insert(schema.factionEvidence).values({
      id:"ev",campaignId:"c1",factionId:"secret",knowledgeId:"ksecret",sourceType:"manual",
      summary:"Informação do Mestre.",confidence:"certeza",recordedByMembershipId:"mm",recordedAt:now,
    }).run();
    const {projetarFaccaoNaTx}=await import("../src/lib/faccoes.js");
    const view=(role:"mestre"|"jogador",membershipId:string,factionId:string,characterId?:string)=>
      db.transaction(tx=>projetarFaccaoNaTx(tx,{
        campaignId:membershipId==="mo"?"c2":"c1",factionId,membershipId,role,characterId,
      }));
    assert.equal(view("jogador","ma","secret","pca"),null,"ser membro, infiltrado, pesquisador e comandante não revela existência");
    assert.equal(view("jogador","ma","secret","pcdraft"),null,"personagem em rascunho não pode consultar facção nem conhecimento");
    assert.equal(view("jogador","ma","secret","pcreaberta"),null,"personagem reaberto ainda precisa de concessão de existência");
    assert.equal(view("jogador","mb","secret","pcb"),null,"não-membro não descobre facção restrita");
    assert.equal(view("jogador","mo","secret","pco"),null,"isolamento entre campanhas");
    assert.equal(view("jogador","ma","secret","pcb"),null,"não consulta personagem de outro jogador");
    db.insert(schema.factionAccessGrants).values([
      {id:"ge",campaignId:"c1",factionId:"secret",factionMemberId:"fma",targetType:"existencia",
        targetId:"__existencia__",status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
      {id:"gedraft",campaignId:"c1",factionId:"secret",factionMemberId:"fmdraft",targetType:"existencia",
        targetId:"__existencia__",status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
      {id:"gereaberta",campaignId:"c1",factionId:"secret",factionMemberId:"fmreaberta",targetType:"existencia",
        targetId:"__existencia__",status:"ativa",grantedByMembershipId:"mm",grantedAt:now,createdAt:now},
    ]).run();
    const faccoesVisiveis=(characterId:string)=>db.transaction(tx=>idsFaccoesVisiveisParaPersonagemNaTx(tx,{
      campaignId:"c1",membershipId:"ma",characterId,
    }));
    assert.deepEqual(faccoesVisiveis("pca"),["public","secret"],
      "a ficha com concessão individual descobre sua facção restrita e as facções de campanha");
    assert.deepEqual(faccoesVisiveis("pca2"),["public"],
      "outra ficha da mesma conta não herda a concessão de existência da primeira");
    assert.equal(faccoesVisiveis("pcdraft"),null,
      "ficha em rascunho não pode listar facções nem receber grants por outro caminho");
    assert.deepEqual(faccoesVisiveis("pcreaberta"),["public","secret"],
      "ficha reaberta pode usar sua própria concessão de existência");
    assert.equal(view("jogador","ma","secret","pcdraft"),null,"concessão ligada a personagem em rascunho não libera existência");
    const reaberta=view("jogador","ma","secret","pcreaberta") as {faccao:{id:string}};
    assert.equal(reaberta.faccao.id,"secret","personagem reaberto permanece elegível conforme a regra canônica");
    const withExist=view("jogador","ma","secret","pca") as {
      faccao:Record<string,unknown>;minhaFiliacao:Record<string,unknown>;
      conhecimentos:{id:string}[];evidencias?:unknown[];
    };
    assert.equal(withExist.faccao.id,"secret");
    assert.equal("description" in withExist.faccao,false);
    assert.equal(withExist.minhaFiliacao.functionKey,"pesquisador");
    assert.equal(withExist.minhaFiliacao.authorityKey,"comandante");
    assert.deepEqual(withExist.conhecimentos.map(x=>x.id),["kpublic"]);
    assert.equal("evidencias" in withExist,false);
    db.insert(schema.factionAccessGrants).values({
      id:"gk",campaignId:"c1",factionId:"secret",factionMemberId:"fma",
      targetType:"conhecimento",targetId:"ksecret",status:"ativa",
      grantedByMembershipId:"mm",grantedAt:now,createdAt:now,
    }).run();
    const withKnowledge=view("jogador","ma","secret","pca") as typeof withExist;
    assert.deepEqual(withKnowledge.conhecimentos.map(x=>x.id).sort(),["kpublic","ksecret"]);
    assert.equal("evidencias" in withKnowledge,false);
    const gm=view("mestre","mm","secret") as {membros:unknown[];conhecimentos:{id:string}[];evidencias:{id:string}[]};
    assert.equal(gm.membros.length,3,"Mestre mantém visão administrativa das três filiações, inclusive fichas não jogáveis");
    assert.deepEqual(gm.conhecimentos.map(x=>x.id).sort(),["kpublic","ksecret"]);
    assert.deepEqual(gm.evidencias.map(x=>x.id),["ev"]);
    const pub=view("jogador","mb","public","pcb") as {faccao:{id:string};conhecimentos:{id:string}[]};
    assert.equal(pub.faccao.id,"public");
    assert.deepEqual(pub.conhecimentos.map(x=>x.id),["kpublic2"]);

    const identidadeMestre={membershipId:"mm",campaignId:"c1",userId:"um"};
    assert.equal(db.transaction(tx=>mestreAtivoNaTx(tx,identidadeMestre)),true,
      "Mestre ativo é reconhecido no snapshot");
    db.update(schema.memberships).set({role:"jogador",updatedAt:now}).where(eq(schema.memberships.id,"mm")).run();
    assert.equal(db.transaction(tx=>mestreAtivoNaTx(tx,identidadeMestre)),false,
      "rebaixamento concorrente remove autorização administrativa");
    assert.equal(db.transaction(tx=>membershipAtivaNaTx(tx,identidadeMestre)?.role),"jogador",
      "a rota observa o papel atual, não o snapshot antigo do middleware");
    db.update(schema.memberships).set({role:"mestre",status:"bloqueado",updatedAt:now})
      .where(eq(schema.memberships.id,"mm")).run();
    assert.equal(db.transaction(tx=>mestreAtivoNaTx(tx,identidadeMestre)),false,
      "membership revogada não conserva autorização Mestre");
    assert.equal(db.transaction(tx=>membershipAtivaNaTx(tx,{...identidadeMestre,userId:"ua"})),null,
      "membership não pode ser reaproveitada por outra conta");

  } finally {
    try { fecharBanco(); } finally {
      for(const [key,value] of Object.entries(env)) {
        const name=({banco:"MESTRE_BANCO",arquivos:"MESTRE_ARQUIVOS",backups:"MESTRE_BACKUPS",state:"MESTRE_STATE_DIR"} as const)[key as keyof typeof env];
        if(value===undefined) delete process.env[name]; else process.env[name]=value;
      }
      rmSync(dir,{recursive:true,force:true});
    }
  }
});
