import { z } from "zod";

export const modosNarrativos = [
  "campanha", "enredo", "cena", "npc", "rumor", "pista",
  "consequencia", "resumo", "desfecho",
] as const;

export const universosNarrativos = [
  "vampire_the_masquerade", "werewolf_the_apocalypse", "original",
] as const;

export const edicoesNarrativas = [
  "V3", "Revised", "V20", "V5", "W20", "W5", "original",
] as const;

export const entradaGeracaoSchema = z.object({
  mode: z.enum(modosNarrativos),
  prompt: z.string().trim().min(10).max(4000),
  sessionId: z.string().trim().min(1).max(100).optional(),
  characterId: z.string().trim().min(1).max(100).optional(),
  npcKnowledgeFacts: z.array(z.string().trim().min(1).max(500)).max(12).default([]),
  universe: z.enum(universosNarrativos).default("original"),
  edition: z.enum(edicoesNarrativas).default("original"),
  tone: z.string().trim().max(80).default("sombrio, imersivo e coerente"),
  consent: z.literal(true),
}).strict().superRefine((value, ctx) => {
  const vampire = ["V3", "Revised", "V20", "V5"].includes(value.edition);
  const werewolf = ["W20", "W5"].includes(value.edition);
  if (vampire && value.universe !== "vampire_the_masquerade") {
    ctx.addIssue({ code: "custom", path: ["edition"], message: "Edição de Vampiro exige o universo Vampire: The Masquerade." });
  }
  if (werewolf && value.universe !== "werewolf_the_apocalypse") {
    ctx.addIssue({ code: "custom", path: ["edition"], message: "Edição de Lobisomem exige o universo Werewolf: The Apocalypse." });
  }
  if (value.universe === "vampire_the_masquerade" && !vampire) {
    ctx.addIssue({ code: "custom", path: ["edition"], message: "Selecione uma edição de Vampiro compatível." });
  }
  if (value.universe === "werewolf_the_apocalypse" && !werewolf) {
    ctx.addIssue({ code: "custom", path: ["edition"], message: "Selecione uma edição de Lobisomem compatível." });
  }
  if (value.mode !== "npc" && value.npcKnowledgeFacts.length > 0) {
    ctx.addIssue({ code: "custom", path: ["npcKnowledgeFacts"], message: "Fatos conhecidos são aceitos somente no modo NPC." });
  }
  if (value.mode === "npc" && !value.characterId) {
    ctx.addIssue({ code: "custom", path: ["characterId"], message: "Informe o NPC da campanha para preservar seu conhecimento individual." });
  }
});

const secaoSchema = z.object({
  heading: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(5000),
}).strict();

const npcSchema = z.object({
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().max(240),
  motivation: z.string().trim().max(1000),
  secret: z.string().trim().max(1000),
  knowledgeLimits: z.array(z.string().trim().max(300)).max(8),
}).strict();

const consequenceSchema = z.object({
  trigger: z.string().trim().min(1).max(500),
  proposal: z.string().trim().min(1).max(1500),
  requiresMasterApproval: z.literal(true),
}).strict();

const endingSchema = z.object({
  title: z.string().trim().min(1).max(160),
  condition: z.string().trim().min(1).max(500),
  description: z.string().trim().min(1).max(1800),
}).strict();

export const saidaNarrativaSchema = z.object({
  title: z.string().trim().min(1).max(180),
  summary: z.string().trim().min(1).max(1200),
  narrative: z.string().trim().min(1).max(12000),
  sections: z.array(secaoSchema).max(8),
  hooks: z.array(z.string().trim().min(1).max(500)).max(10),
  npcProposals: z.array(npcSchema).max(8),
  consequences: z.array(consequenceSchema).max(8),
  possibleEndings: z.array(endingSchema).max(6),
  openQuestions: z.array(z.string().trim().min(1).max(400)).max(8),
}).strict();

// Schema enviado ao provedor para Structured Outputs. O Zod abaixo continua
// sendo a validação autoritativa local, inclusive limites semânticos.
export const saidaNarrativaJsonSchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    narrative: { type: "string" },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: { heading: { type: "string" }, content: { type: "string" } },
        required: ["heading", "content"],
        additionalProperties: false,
      },
    },
    hooks: { type: "array", items: { type: "string" } },
    npcProposals: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          role: { type: "string" },
          motivation: { type: "string" },
          secret: { type: "string" },
          knowledgeLimits: { type: "array", items: { type: "string" } },
        },
        required: ["name", "role", "motivation", "secret", "knowledgeLimits"],
        additionalProperties: false,
      },
    },
    consequences: {
      type: "array",
      items: {
        type: "object",
        properties: {
          trigger: { type: "string" },
          proposal: { type: "string" },
          requiresMasterApproval: { type: "boolean", enum: [true] },
        },
        required: ["trigger", "proposal", "requiresMasterApproval"],
        additionalProperties: false,
      },
    },
    possibleEndings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          condition: { type: "string" },
          description: { type: "string" },
        },
        required: ["title", "condition", "description"],
        additionalProperties: false,
      },
    },
    openQuestions: { type: "array", items: { type: "string" } },
  },
  required: [
    "title", "summary", "narrative", "sections", "hooks",
    "npcProposals", "consequences", "possibleEndings", "openQuestions",
  ],
  additionalProperties: false,
} as const;

export type EntradaGeracao = z.infer<typeof entradaGeracaoSchema>;
export type SaidaNarrativa = z.infer<typeof saidaNarrativaSchema>;

export function validarSaidaNarrativa(value: unknown): SaidaNarrativa {
  return saidaNarrativaSchema.parse(value);
}
