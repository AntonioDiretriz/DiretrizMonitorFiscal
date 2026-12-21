import { AlarmClock, FileCheck, KeyRound, MailOpen, Banknote, ClipboardList, FileBarChart, Briefcase, Calculator, type LucideIcon } from "lucide-react";

export type ModuleId = string;

export interface SubModuleDef {
  id: string;
  label: string;
}

export const MODULES: { id: ModuleId; label: string; url: string; icon: LucideIcon; description: string; subModules?: SubModuleDef[] }[] = [
  {
    id: "certidoes",
    label: "Certidões",
    url: "/certidoes",
    icon: FileCheck,
    description: "Monitoramento de certidões fiscais",
    subModules: [
      { id: "certidoes:dashboard", label: "Dashboard" },
      { id: "certidoes:empresas", label: "Empresas" },
      { id: "certidoes:logs", label: "Logs" }
    ]
  },
  {
    id: "certificados",
    label: "Certificados Digitais",
    url: "/certificados",
    icon: KeyRound,
    description: "Controle de certificados A1 e A3",
    subModules: [
      { id: "certificados:ativos", label: "Ativos" },
      { id: "certificados:vencidos", label: "Vencidos" },
      { id: "certificados:arquivados", label: "Arquivados" }
    ]
  },
  {
    id: "caixas",
    label: "Caixas Postais",
    url: "/caixas-postais",
    icon: MailOpen,
    description: "Gestão de contratos de caixas postais",
    subModules: [
      { id: "caixas:dashboard", label: "Dashboard" },
      { id: "caixas:mensagens", label: "Mensagens" }
    ]
  },
  {
    id: "prazos",
    label: "Prazos Acordados",
    url: "/prazos",
    icon: AlarmClock,
    description: "Atividades com prazo combinado com o supervisor e aviso por e-mail no atraso",
    subModules: [
      { id: "prazos:controle", label: "Controle de prazos" }
    ]
  },
  {
    id: "financeiro",
    label: "Financeiro",
    url: "/financeiro",
    icon: Banknote,
    description: "Gestão financeira, contas a pagar e conciliação",
    subModules: [
      { id: "financeiro:visao", label: "Visão Geral" },
      { id: "financeiro:insight", label: "Finance Insight" },
      { id: "financeiro:contas-pagar", label: "Contas a Pagar" },
      { id: "financeiro:contas-receber", label: "Contas a Receber" },
      { id: "financeiro:obrigacoes", label: "Obrigações" }
    ]
  },
  {
    id: "rotinas",
    label: "Rotinas",
    url: "/rotinas",
    icon: ClipboardList,
    description: "Gestão de rotinas e obrigações do escritório",
    subModules: [
      { id: "rotinas:tarefas", label: "Tarefas" },
      { id: "rotinas:calendario", label: "Calendário" },
      { id: "rotinas:dashboard", label: "Dashboard" },
      { id: "rotinas:automacao", label: "Automação" }
    ]
  },
  {
    id: "dp",
    label: "Dpto Pessoal",
    url: "/dp/admissoes",
    icon: Briefcase,
    description: "Folha: admissões, variáveis e VR enviados pelos clientes",
    subModules: [
      { id: "dp:admissoes", label: "Admissões" },
      { id: "dp:variaveis", label: "Variáveis da Folha" },
      { id: "dp:vr", label: "VR" },
      { id: "dp:analise-folha", label: "Análise da Folha (Comissão x eSocial)" }
    ]
  },
  {
    id: "fiscal",
    label: "Fiscal",
    url: "/fiscal/apuracao-lp",
    icon: Calculator,
    description: "Apuração do Lucro Presumido e do Lucro Real, Confronto XML e Conciliação ISS",
    subModules: [
      { id: "fiscal:apuracao-lp", label: "Apuração Lucro Presumido" },
      { id: "fiscal:apuracao-lr", label: "Apuração Lucro Real" },
      { id: "fiscal:confronto-xml", label: "Confronto XML" },
      { id: "fiscal:conciliacao-iss", label: "Conciliação ISS" },
      { id: "fiscal:fronteira", label: "Fronteira (auditoria ICMS SEFAZ-PE)" }
    ]
  },
  {
    id: "relatorios",
    label: "Relatórios",
    url: "/relatorios",
    icon: FileBarChart,
    description: "Análise gerencial de despesas, receitas e DRE",
    subModules: [
      { id: "relatorios:analise", label: "Análise Gerencial" },
      { id: "relatorios:painel", label: "Painel Gerencial (faturamento, financeiro e NCMs)" }
    ]
  },
];

export const ALL_MODULE_IDS: ModuleId[] = MODULES.flatMap(m => 
  [m.id, ...(m.subModules?.map(s => s.id) || [])]
);

const subIds = (id: ModuleId) => MODULES.find((m) => m.id === id)?.subModules?.map((s) => s.id) ?? [];

/**
 * Cadastros antigos gravavam só o módulo ("fiscal"), sem os itens dele, e o menu
 * ficava vazio. Módulo sem nenhum item marcado vale como módulo inteiro.
 */
export function expandirModulos(ids: ModuleId[]): ModuleId[] {
  const tem = new Set(ids);
  for (const m of MODULES) {
    const subs = subIds(m.id);
    if (tem.has(m.id) && subs.length && !subs.some((s) => tem.has(s))) subs.forEach((s) => tem.add(s));
  }
  return [...tem];
}

/** Marca ou desmarca o módulo com todos os seus itens. */
export function alternarModulo(ids: ModuleId[], id: ModuleId): ModuleId[] {
  const grupo = [id, ...subIds(id)];
  const resto = ids.filter((x) => !grupo.includes(x));
  return ids.includes(id) ? resto : [...resto, ...grupo];
}

/** Marca ou desmarca um item; sem nenhum item, o módulo também sai. */
export function alternarSubmodulo(ids: ModuleId[], modulo: ModuleId, sub: ModuleId): ModuleId[] {
  const novo = ids.includes(sub) ? ids.filter((x) => x !== sub) : [...ids, sub];
  if (!subIds(modulo).some((s) => novo.includes(s))) return novo.filter((x) => x !== modulo);
  return novo.includes(modulo) ? novo : [...novo, modulo];
}
