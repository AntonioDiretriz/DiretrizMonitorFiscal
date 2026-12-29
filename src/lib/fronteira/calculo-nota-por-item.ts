// Cálculo da nota item a item, com a lógica do NCM de cada item na empresa destinatária
// (empresa_ncm_calculo). Ponto único usado pela conferência da auditoria (conferir) e pelo
// recálculo no servidor (executarRecalculo), para que os dois deem o mesmo resultado.
//
// Regras:
//  - a decisão de cada item vem só de resolverCalculoDoItem (sem fallback);
//  - qualquer item pendente deixa a nota inteira pendente, listando os NCMs;
//  - SEM_COBRANCA contribui 0; CALCULAR despacha pela fórmula da lógica;
//  - as fórmulas não mudam: só o roteamento. ST por peso roda uma vez por grupo de itens
//    da mesma lógica, porque o abatimento do ICMS destacado e o max(0, …) valem para o grupo;
//  - ICMS da nota = soma dos itens.
//
// Módulo puro: sem I/O.

import {
  calcularPorFluxo,
  calcularPorIcmsAntecipado,
  calcularPorLogicaSTPeso,
  calcularPorUsoConsumo,
  memoriaPendente,
  miniNotaDoItem,
  type ItemXML,
  type MemoriaCalculo,
  type NotaXML,
} from "./fronteiraFiscal";
import { fluxoValido, parseFluxo } from "./fluxo-calculo";
import type { CampoXmlDef } from "./campos-xml";
import {
  resolverCalculoDoItem,
  type DecisaoCalculoItem,
  type LogicaDoItem,
  type VinculoNcmCalculo,
} from "./resolver-calculo-item";
import {
  aliquotaInterestadualItem,
  origemDaAliquotaInterestadual,
  type ContextoEntrada,
  type PerfilEntrada,
} from "./fiscal-pe/entrada-motor";
import { aliquotaInternaSt, calcularStItem } from "./fiscal-pe/st-item";
import { r2 } from "./fiscal-pe/motor-antecipacao-pe";
import type { MvaRow, PassoTrace } from "./motor-calculo";
import { escolherMvaDoVinculo, lerMontadoras, type EscolhaMva } from "./mva-origem";

/** Dados carregados no servidor, comuns a todas as notas. */
export interface DadosCalculoPorItem {
  logicas: LogicaDoItem[];
  camposXml: CampoXmlDef[];
  mvas: MvaRow[];
  aliquotasInternas: ContextoEntrada["aliquotas_internas"];
  /** Vínculos NCM → lógica, por empresa_id. */
  vinculosPorEmpresa: Record<string, VinculoNcmCalculo[]>;
}

/** Empresa destinatária e perfil fiscal vigente na emissão de uma nota. */
export interface ContextoDaNota {
  empresaId: string | null;
  perfil: PerfilEntrada | null;
  /** Por que a empresa não foi identificada (ex.: destinatário não cadastrado). */
  motivo?: string;
}

/** Linha do detalhamento por item (memória e calculos_executados.detalhamento_itens). */
export interface ItemCalculado {
  numero: number;
  descricao: string;
  ncm: string;
  /** NCM ou prefixo do vínculo que casou; difere de `ncm` quando foi por prefixo. */
  ncmCasado: string;
  vinculo_id: string;
  logica_calculo_id: string | null;
  logicaNome: string | null;
  /** Fórmula efetiva (FLUXO_VISUAL quando há fluxograma válido). */
  formulaCodigo: string | null;
  tipo: "CALCULADO" | "SEM_COBRANCA";
  valor: number;
  fundamento?: string;
  /** ST por peso: valor do grupo rateado pela base de cada item. */
  rateado?: boolean;
  /** Passos do cálculo do item (no ST por peso, os do grupo, no primeiro item do grupo). */
  trace?: NonNullable<MemoriaCalculo["trace"]>;
}

export const CODIGO_POR_ITEM = "POR_ITEM";
const NAO_CLASSIFICADO = "não classificado para esta empresa";

type Trace = NonNullable<MemoriaCalculo["trace"]>;
type Calcular = Extract<DecisaoCalculoItem, { tipo: "CALCULAR" }>;

/** Fluxograma do vínculo, senão o da lógica; null se nenhum for válido. */
function fluxoEfetivo(d: Calcular): unknown {
  const doVinculo = parseFluxo(d.parametros.fluxo);
  if (fluxoValido(doVinculo)) return doVinculo;
  const daLogica = parseFluxo(d.logica.fluxo);
  return fluxoValido(daLogica) ? daLogica : null;
}

/** Como no modelo anterior: fluxograma válido tem precedência sobre a fórmula fixa. */
export function formulaEfetiva(d: Calcular): string {
  return fluxoEfetivo(d) != null ? "FLUXO_VISUAL" : d.logica.formula_codigo;
}

const numeroDoItem = (it: ItemXML, i: number) => it.entradaFiscal?.numero_item ?? i + 1;
const recuar = (trace: Trace | undefined): Trace =>
  (trace ?? []).map((p) => ({ ...p, passo: "  " + p.passo }));

export function calcularNotaPorItem(
  nota: NotaXML,
  dados: DadosCalculoPorItem,
  contexto: ContextoDaNota | undefined,
): MemoriaCalculo {
  if (!contexto?.empresaId) {
    return memoriaPendente(
      nota,
      contexto?.motivo ?? "Cadastre a empresa destinatária da nota",
      CODIGO_POR_ITEM,
    );
  }
  const itens = nota.itens ?? [];
  if (itens.length === 0)
    return memoriaPendente(nota, "Nota sem itens para calcular", CODIGO_POR_ITEM);

  // 1. Decisão de cada item
  const vinculos = dados.vinculosPorEmpresa[contexto.empresaId] ?? [];
  const decisoes = itens.map((it) =>
    resolverCalculoDoItem({
      ncm: it.ncm,
      dataReferencia: nota.data_emissao,
      vinculosDaEmpresa: vinculos,
      logicas: dados.logicas,
    }),
  );

  // 2. Qualquer item pendente deixa a nota pendente (sem cálculo parcial)
  const pendentes = decisoes.flatMap((d, i) =>
    d.tipo === "PENDENTE" ? [{ d, it: itens[i] }] : [],
  );
  if (pendentes.length > 0) {
    const ncms = new Map<string, string>();
    for (const { it } of pendentes) {
      const ncm = (it.ncm ?? "").replace(/\D/g, "");
      if (ncm && !ncms.has(ncm)) ncms.set(ncm, it.xProd ?? "");
    }
    const motivos = Array.from(
      new Set(pendentes.map(({ d }) => (d.tipo === "PENDENTE" ? d.motivo : ""))),
    );
    const motivo = motivos.every((m) => m.endsWith(NAO_CLASSIFICADO))
      ? `${ncms.size === 1 ? "NCM" : "NCMs"} ${Array.from(ncms.keys()).join(", ")} ${ncms.size === 1 ? "não classificado" : "não classificados"} para esta empresa`
      : motivos.join("; ");
    return {
      ...memoriaPendente(nota, motivo, CODIGO_POR_ITEM),
      ncmsPendentes: Array.from(ncms, ([ncm, descricao]) => ({ ncm, descricao })),
    };
  }

  // 3. Cálculo
  const entrada: ContextoEntrada = {
    data_referencia: nota.data_emissao ?? "",
    uf_origem: nota.ufEmitente,
    perfil: contexto.perfil,
    aliquotas_internas: dados.aliquotasInternas,
  };
  const falhas: string[] = [];
  const falhar = (i: number, motivo: string | undefined) =>
    falhas.push(
      `Item ${numeroDoItem(itens[i], i)} (${itens[i].xProd || itens[i].ncm}): ${motivo ?? "não foi possível calcular"}`,
    );
  const calculados: Array<ItemCalculado | null> = itens.map(() => null);
  const traces: Array<Trace | null> = itens.map(() => null);
  const memorias: MemoriaCalculo[] = [];
  let totalOficial = 0;
  let totalDemais = 0;

  const base = (
    i: number,
    d: Exclude<DecisaoCalculoItem, { tipo: "PENDENTE" }>,
  ): ItemCalculado => ({
    numero: numeroDoItem(itens[i], i),
    descricao: itens[i].xProd ?? "",
    ncm: itens[i].ncm,
    ncmCasado: d.ncmCasado,
    vinculo_id: d.vinculoId,
    logica_calculo_id: d.tipo === "CALCULAR" ? d.logica.id : null,
    logicaNome: d.tipo === "CALCULAR" ? d.logica.nome : null,
    formulaCodigo: d.tipo === "CALCULAR" ? formulaEfetiva(d) : null,
    tipo: d.tipo === "CALCULAR" ? "CALCULADO" : "SEM_COBRANCA",
    valor: 0,
  });

  const gruposPeso = new Map<string, number[]>();
  decisoes.forEach((d, i) => {
    if (d.tipo === "SEM_COBRANCA") {
      calculados[i] = { ...base(i, d), fundamento: d.fundamento };
      traces[i] = [{ passo: "Sem cobrança", detalhe: d.fundamento, valor: 0 }];
      return;
    }
    if (d.tipo !== "CALCULAR") return;
    const formula = formulaEfetiva(d);
    const it = itens[i];

    if (formula === "ST_PESO_LEGISLACAO") {
      gruposPeso.set(d.logica.id, [...(gruposPeso.get(d.logica.id) ?? []), i]);
      return;
    }

    if (formula === "FLUXO_VISUAL") {
      const mini = miniNotaDoItem(nota, numeroDoItem(it, i));
      if (!mini) return falhar(i, "XML sem os dados do item para calcular item a item");
      if (mini !== nota && dados.camposXml.length === 0) {
        return falhar(i, "Catálogo de campos do XML indisponível para calcular item a item");
      }
      const m = calcularPorFluxo(mini, fluxoEfetivo(d), dados.camposXml);
      if (!m.suportado) return falhar(i, m.motivoNaoSuportado);
      memorias.push(m);
      totalDemais += m.icmsAntecipado;
      calculados[i] = { ...base(i, d), valor: m.icmsAntecipado };
      traces[i] = m.trace ?? [];
      return;
    }

    if (formula === "ICMS_ANTECIPADO" || formula === "USO_E_CONSUMO") {
      // Mesma montagem do motor oficial, isolando o item. A alíquota interna de destino da
      // nota só vale como fallback quando a nota tem um único item (como antes).
      const so = itens.length === 1 ? nota : null;
      if (!so && !it.entradaFiscal) return falhar(i, "XML sem os dados fiscais do item");
      const sub: NotaXML = so ?? { ...nota, itens: [it], pICMSUFDest: undefined };
      const m =
        formula === "USO_E_CONSUMO"
          ? calcularPorUsoConsumo(sub, { difal_percentual: 0 }, entrada)
          : calcularPorIcmsAntecipado(sub, { aliquota_interna: 0 }, entrada);
      if (!m.suportado) return falhar(i, m.motivoNaoSuportado);
      memorias.push(m);
      totalOficial += m.icmsAntecipado;
      calculados[i] = { ...base(i, d), valor: m.icmsAntecipado };
      traces[i] = m.trace ?? [];
      return;
    }

    if (formula === "ST_DESTINATARIO") {
      const ef = it.entradaFiscal;
      if (!ef) return falhar(i, "XML sem os dados fiscais do item");
      const trace: PassoTrace[] = [];
      const avisos: string[] = [];
      try {
        const aliqInterest = aliquotaInterestadualItem(ef, nota.ufEmitente);
        trace.push({
          passo: "Alíquota interestadual",
          detalhe: `${aliqInterest}% (${origemDaAliquotaInterestadual(ef, nota.ufEmitente)})`,
          valor: aliqInterest,
        });
        // Alíquota interna informada no vínculo do NCM; sem ela, a regra geral (tabela + FECP).
        const aliqVinculo = Number(d.parametros.aliquota_interna);
        const aliqInterna =
          aliqVinculo > 0
            ? aliqVinculo
            : aliquotaInternaSt(it.ncm, {
                aliquotas_internas: dados.aliquotasInternas,
                data_referencia: entrada.data_referencia,
                perfil: contexto.perfil,
              });
        // MVA do vínculo pela origem (montadora cadastrada no perfil ou demais) e pela alíquota.
        const escolhaMva = escolherMvaDoVinculo(
          d.parametros,
          aliqInterest,
          nota.cnpjEmitente,
          lerMontadoras(contexto.perfil?.flags),
        );
        if (escolhaMva && "pendente" in escolhaMva) return falhar(i, escolhaMva.pendente);
        // (sem strictNullChecks o "in" não estreita o tipo; o cast deixa explícito)
        const escolha = escolhaMva as Extract<EscolhaMva, { mva: number }> | null;
        if (escolha)
          trace.push({
            passo: escolha.origem === "MONTADORA" ? "MVA de montadora" : "MVA do NCM na empresa",
            detalhe: escolha.detalhe,
            valor: escolha.mva,
          });
        const st = calcularStItem(
          {
            ...ef,
            numero_item: numeroDoItem(it, i),
            ncm: it.ncm,
            cfop: ef.cfop ?? null,
            quantidade: it.qCom,
            valor_unitario: it.qCom > 0 ? ef.valor_total_item / it.qCom : 0,
            aliquota_icms_st: it.aliquotaIcmsSt ?? 0,
            valor_icms_st_item: it.valorIcmsSt ?? 0,
            remetente_simples: nota.crtEmitente === 1 || nota.crtEmitente === 2,
          },
          { mvas: dados.mvas, data_referencia: entrada.data_referencia },
          aliqInterest,
          aliqInterna,
          trace,
          avisos,
          // MVA informada no vínculo do NCM; sem ela, a MVA vigente da tabela mvas.
          escolha
            ? {
                ncm: it.ncm,
                mva_original: escolha.mva,
                mva_ajustada_4: null,
                mva_ajustada_7: null,
                mva_ajustada_12: null,
                vigencia_inicio: entrada.data_referencia,
                vigencia_fim: null,
                base_legal:
                  typeof d.parametros.base_legal_mva === "string"
                    ? d.parametros.base_legal_mva
                    : null,
              }
            : undefined,
        );
        if (st.pendente) return falhar(i, st.pendente);
        totalDemais += st.icmsCalculado;
        memorias.push({
          ...memoriaPendente(nota, "", "ST_DESTINATARIO"),
          suportado: true,
          motivoNaoSuportado: undefined,
          avisos,
          icmsAntecipado: st.icmsCalculado,
          regraFiscalId: st.regraFiscalId ?? undefined,
          recolhimento: st.recolhimento ?? undefined,
        });
        calculados[i] = { ...base(i, d), valor: st.icmsCalculado };
        traces[i] = trace.map((p) => ({
          passo: p.passo,
          detalhe: p.detalhe,
          valor: p.valor ?? 0,
          fundamento: p.fundamento,
        }));
      } catch (erro) {
        falhar(i, erro instanceof Error ? erro.message : undefined);
      }
      return;
    }

    falhar(
      i,
      `a lógica "${d.logica.nome}" usa a fórmula ${d.logica.formula_codigo}, que não calcula por item`,
    );
  });

  // ST por peso: uma execução por lógica, com os itens dessa lógica e o R$/kg do vínculo de cada NCM
  const tracesGrupo: Trace = [];
  let memoriaPesoNotaInteira: MemoriaCalculo | null = null;
  for (const [, idx] of gruposPeso) {
    const d = decisoes[idx[0]] as Calcular;
    const legis = new Map<string, number>();
    let semValor = false;
    for (const i of idx) {
      const valor = Number((decisoes[i] as Calcular).parametros.legislacao_valor);
      if (!(valor > 0)) {
        falhar(i, `informe o valor da legislação (R$/kg) do NCM ${itens[i].ncm}`);
        semValor = true;
      } else legis.set(itens[i].ncm, valor);
    }
    if (semValor) continue;
    const notaInteira = idx.length === itens.length;
    const grupo = idx.map((i) => itens[i]);
    const qtdGrupo = grupo.reduce((s, it) => s + (it.qCom || 0), 0);
    const sub: NotaXML = notaInteira
      ? nota
      : {
          ...nota,
          itens: grupo,
          quantidadeTotalItens: qtdGrupo,
          pesoBruto:
            nota.quantidadeTotalItens > 0
              ? (nota.pesoBruto * qtdGrupo) / nota.quantidadeTotalItens
              : 0,
          vICMS: grupo.reduce((s, it) => s + (it.entradaFiscal?.valor_icms_item ?? 0), 0),
          vProd: grupo.reduce((s, it) => s + (it.vProdItem ?? 0), 0),
        };
    const aliquota = Number(
      (d.logica.parametros as { aliquota_interna?: number } | null)?.aliquota_interna ?? 20.5,
    );
    const m = calcularPorLogicaSTPeso(sub, { aliquota_interna: aliquota }, legis);
    if (!m.suportado) {
      falhar(idx[0], m.motivoNaoSuportado);
      continue;
    }
    if (notaInteira) memoriaPesoNotaInteira = m;
    memorias.push(m);
    totalDemais += m.icmsAntecipado;
    const bcs = m.pesoLegis?.itens.map((x) => x.bcItem) ?? [];
    const bcTotal = bcs.reduce((s, x) => s + x, 0);
    idx.forEach((i, k) => {
      calculados[i] = {
        ...base(i, decisoes[i] as Calcular),
        valor: bcTotal > 0 ? (m.icmsAntecipado * (bcs[k] ?? 0)) / bcTotal : 0,
        rateado: idx.length > 1,
        trace:
          k === 0
            ? (m.trace ?? [])
            : [
                {
                  passo: `Calculado com o item ${numeroDoItem(itens[idx[0]], idx[0])}`,
                  detalhe: "ST por peso em conjunto",
                  valor: 0,
                },
              ],
      };
    });
    tracesGrupo.push(
      {
        passo: `■ Itens ${idx.map((i) => numeroDoItem(itens[i], i)).join(", ")} — ${d.logica.nome}`,
        detalhe: "ST por peso, calculado em conjunto",
        valor: 0,
      },
      ...recuar(m.trace),
      { passo: "= ICMS dos itens", detalhe: "", valor: m.icmsAntecipado },
    );
  }

  if (falhas.length > 0) return memoriaPendente(nota, falhas.join("\n"), CODIGO_POR_ITEM);

  // 4. Soma e memória
  const total = r2(totalOficial) + totalDemais;
  const itensCalculo = calculados
    .map((c, i) => (c && traces[i] ? { ...c, trace: traces[i]! } : c))
    .filter((c): c is ItemCalculado => c != null);
  const trace: Trace = [];
  itensCalculo.forEach((c) => {
    const t = traces[calculados.findIndex((x) => x?.numero === c.numero)];
    if (!t) return;
    const casou = c.ncmCasado !== c.ncm.replace(/\D/g, "") ? ` → ${c.ncmCasado}` : "";
    trace.push({
      passo: `■ Item ${c.numero} — ${c.descricao || "produto"} (NCM ${c.ncm}${casou})`,
      detalhe: c.tipo === "SEM_COBRANCA" ? "Sem cobrança" : (c.logicaNome ?? ""),
      valor: 0,
    });
    trace.push(...recuar(t));
    trace.push({ passo: `= ICMS do item ${c.numero}`, detalhe: "", valor: c.valor });
  });
  trace.push(...tracesGrupo);
  trace.push({
    passo: `Σ ICMS da nota (${itens.length} ${itens.length === 1 ? "item" : "itens"})`,
    detalhe: "",
    valor: total,
  });

  const codigos = Array.from(
    new Set(itensCalculo.map((c) => c.formulaCodigo).filter((c): c is string => !!c)),
  );
  const unico =
    codigos.length === 1 && itensCalculo.every((c) => c.tipo === "CALCULADO") ? codigos[0] : null;
  const primeiro = memorias.find((m) => m.recolhimento) ?? memorias[0];
  return {
    ...memoriaPendente(nota, "", unico ?? CODIGO_POR_ITEM),
    ...(memoriaPesoNotaInteira ?? {}),
    suportado: true,
    motivoNaoSuportado: undefined,
    baseBruta: nota.vProd + nota.vIPI - nota.vDesc + nota.vFrete + nota.vSeg + nota.vOutro,
    baseST: memorias.reduce((s, m) => s + m.baseST, 0),
    aliquotaInternaPct: primeiro?.aliquotaInternaPct ?? 0,
    icmsTotal: total,
    vICMSOrigem: nota.vICMS,
    icmsAntecipado: total,
    trace,
    formulaCodigo: unico ?? CODIGO_POR_ITEM,
    avisos: Array.from(new Set(memorias.flatMap((m) => m.avisos ?? []))),
    recolhimento: primeiro?.recolhimento,
    regraFiscalId: primeiro?.regraFiscalId,
    dataDocumento: nota.data_emissao,
    fluxo: unico === "FLUXO_VISUAL" ? { resultado: total, ok: true } : undefined,
    itensCalculo,
  };
}

/**
 * Recalcula a nota inteira como Uso e Consumo (DIFAL), ignorando os vínculos NCM.
 * Usado quando o auditor marca, no ajuste manual, que a nota é de uso e consumo.
 */
export function calcularNotaComoUsoConsumo(
  nota: NotaXML,
  dados: DadosCalculoPorItem,
  contexto: ContextoDaNota | undefined,
): MemoriaCalculo {
  const entrada: ContextoEntrada = {
    data_referencia: nota.data_emissao ?? "",
    uf_origem: nota.ufEmitente,
    perfil: contexto?.perfil ?? null,
    aliquotas_internas: dados.aliquotasInternas,
  };
  return calcularPorUsoConsumo(
    nota,
    { difal_percentual: 0 },
    contexto?.perfil ? entrada : undefined,
  );
}

/**
 * Recalcula a nota tratando o emitente como montadora (ou como fornecedor comum), sem mudar
 * o cadastro. Usado no ajuste manual quando a origem da mercadoria difere do perfil.
 */
export function calcularNotaComOrigem(
  nota: NotaXML,
  dados: DadosCalculoPorItem,
  contexto: ContextoDaNota | undefined,
  origem: "MONTADORA" | "DEMAIS",
): MemoriaCalculo {
  const raiz = (nota.cnpjEmitente ?? "").replace(/\D/g, "").slice(0, 8);
  const flags = contexto?.perfil?.flags ?? {};
  const outras = lerMontadoras(flags).filter((m) => m.cnpj_raiz !== raiz);
  const montadoras =
    origem === "MONTADORA"
      ? [...outras, { cnpj_raiz: raiz, nome: nota.nomeEmitente ?? "" }]
      : outras;
  const perfil = contexto?.perfil ? { ...contexto.perfil, flags: { ...flags, montadoras } } : null;
  return calcularNotaPorItem(nota, dados, contexto ? { ...contexto, perfil } : undefined);
}
