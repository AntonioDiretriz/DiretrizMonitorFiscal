import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { DIAS_PADRAO, faixas, normalizarDias } from "../../supabase/functions/send-expiry-emails/etapas";

export { DIAS_PADRAO, MAX_DIAS, faixas, normalizarDias } from "../../supabase/functions/send-expiry-emails/etapas";

export type TipoAviso = "certificado" | "certidao" | "caixa_postal";

/** "30, 15 e 7 dias" */
export const textoDias = (dias: number[]) =>
  `${dias.length > 1 ? `${dias.slice(0, -1).join(", ")} e ${dias[dias.length - 1]}` : dias[0]} ${dias.length === 1 && dias[0] === 1 ? "dia" : "dias"}`;

/** Dias de aviso do escritório para um tipo de vencimento (padrão: 30, 15 e 7). */
export function useAvisos(tipo: TipoAviso) {
  const { ownerUserId } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["avisos_config", ownerUserId],
    enabled: !!ownerUserId,
    queryFn: async () => {
      const { data, error } = await db.from("avisos_config").select("tipo, dias").eq("user_id", ownerUserId);
      if (error) throw error;
      return (data ?? []) as { tipo: TipoAviso; dias: number[] }[];
    },
  });
  const gravado = q.data?.find((c) => c.tipo === tipo)?.dias;
  const dias = gravado ? normalizarDias(gravado) : DIAS_PADRAO;
  const salvar = async (novos: number[]) => {
    const { error } = await db.from("avisos_config")
      .upsert({ user_id: ownerUserId, tipo, dias: normalizarDias(novos), updated_at: new Date().toISOString() }, { onConflict: "user_id,tipo" });
    if (error) throw error;
    await qc.invalidateQueries({ queryKey: ["avisos_config"] });
  };
  return { dias, etapas: faixas(dias), salvar, carregando: q.isLoading, erro: q.error };
}
