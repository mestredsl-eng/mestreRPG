import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { npcPodeCandidatar } from "../src/lib/npc-candidatura.js";

describe("candidatura autônoma NPC — acesso presencial e remoto", () => {
  it("permite candidatura remota sem currentPlaceId quando o gate Internet passa", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: false, internetElegivel: true }), true);
  });

  it("permite candidatura presencial no local da empresa sem dispositivo", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: true, internetElegivel: false }), true);
  });

  it("bloqueia candidatura remota sem Internet elegível e sem presença no local", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: false, internetElegivel: false }), false);
  });

  it("não trata presença em outro local como candidatura presencial", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: false, internetElegivel: false }), false);
  });
});
