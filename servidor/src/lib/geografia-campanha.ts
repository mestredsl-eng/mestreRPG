import { z } from "zod";

/**
 * Referência geográfica de cidade para ambientação de campanha.
 * Não representa a posição GPS de personagem nem define rotas NAV.
 */
export const geografiaCampanhaSchema = z.object({
  cidade: z.string().trim().min(1).max(100),
  estado: z.string().trim().min(1).max(100),
  pais: z.string().trim().min(1).max(100),
  centro: z.object({
    lat: z.number().finite().min(-90).max(90),
    lon: z.number().finite().min(-180).max(180),
  }).strict(),
  precisao: z.literal("centro_municipal_aproximado"),
  fonte: z.enum(["referencia_manual", "openstreetmap_nominatim"]),
}).strict();

export type GeografiaCampanha = z.infer<typeof geografiaCampanhaSchema>;
