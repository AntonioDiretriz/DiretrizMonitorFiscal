/**
 * Leitura da "Relação de Empresas" exportada do Domínio (Excel, CSV ou PDF)
 * e comparação com o cadastro da plataforma.
 */
import * as XLSX from "xlsx";

export type EmpresaLida = { codigo: string; razao_social: string; cnpj: string; ativa: boolean | null };
export type EmpresaCadastro = { id: string; razao_social: string; cnpj: string | null; codigo_dominio: string | null; ativa: boolean };

const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const txt = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const DOC = /(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}|\b\d{14}\b|\b\d{11}\b)/;
const docValido = (d: string) => d.length === 14 || d.length === 11;

/** "Ativa" / "Inativa" / "A" / "I" → boolean; vazio → null. */
export function lerSituacao(v: unknown): boolean | null {
  const t = txt(v).toLowerCase();
  if (!t) return null;
  if (/inativ|baixad|encerrad|^i$|^n$|não|nao/.test(t)) return false;
  if (/ativ|^a$|^s$|sim/.test(t)) return true;
  return null;
}

/** Tabela (linhas × colunas) com cabeçalho "Código | Nome/Razão | CNPJ | [Situação]". */
export function interpretarTabela(rows: unknown[][]): EmpresaLida[] | null {
  const hi = rows.findIndex((r) => r.some((c) => /^c[oó]d/i.test(txt(c))) && r.some((c) => /cnpj|cpf|inscri/i.test(txt(c))));
  if (hi < 0) return null;
  const h = rows[hi].map((c) => txt(c).toLowerCase());
  const col = (re: RegExp, exceto: number[] = []) => h.findIndex((c, i) => re.test(c) && !exceto.includes(i));
  const cCod = col(/^c[oó]d/);
  const cDoc = col(/cnpj|cpf|inscri/, [cCod]);
  const cNome = col(/raz[aã]o|nome|empresa/, [cCod, cDoc]);
  const cSit = col(/situa|status/, [cCod, cDoc, cNome]);
  if (cCod < 0 || cDoc < 0 || cNome < 0) return null;
  const out: EmpresaLida[] = [];
  for (const r of rows.slice(hi + 1)) {
    const cnpj = so(r[cDoc]);
    const nome = txt(r[cNome]);
    if (!docValido(cnpj) || !nome) continue;
    out.push({ codigo: so(r[cCod]), razao_social: nome, cnpj, ativa: cSit >= 0 ? lerSituacao(r[cSit]) : null });
  }
  return out;
}

/** Linhas de texto (PDF): "123  RAZÃO SOCIAL LTDA  12.345.678/0001-90  ...  Ativa" (ou CNPJ antes do nome). */
export function interpretarLinhas(linhas: string[]): EmpresaLida[] {
  const out: EmpresaLida[] = [];
  for (const bruta of linhas) {
    const l = txt(bruta);
    const m = l.match(/^(\d{1,7})\s+(.*)$/);
    if (!m) continue;
    const resto = m[2];
    const d = resto.match(DOC);
    if (!d || d.index === undefined) continue;
    const cnpj = so(d[0]);
    if (!docValido(cnpj)) continue;
    const antes = resto.slice(0, d.index).trim();
    const depois = resto.slice(d.index + d[0].length).trim();
    // Nome antes do CNPJ; se não houver, o nome é o texto depois (sem datas/situação no fim)
    const nome = (antes || depois.replace(/\s+(\d{2}\/\d{2}\/\d{4}|ativa|inativa|a|i)(\s.*)?$/i, "")).trim();
    if (!nome || /^\d+$/.test(nome)) continue;
    const sit = (depois.match(/\b(ativa|inativa|baixada)\b/i) ?? [])[1];
    out.push({ codigo: m[1], razao_social: nome, cnpj, ativa: sit ? lerSituacao(sit) : null });
  }
  return out;
}

/** Remove repetidos (mesmo CNPJ) mantendo a primeira ocorrência. */
const unicas = (l: EmpresaLida[]) => [...new Map(l.map((e) => [e.cnpj, e])).values()];

async function linhasDoPdf(file: File): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default as string;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const linhas: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const c = await (await doc.getPage(n)).getTextContent();
    const porY = new Map<number, { x: number; s: string }[]>();
    for (const it of c.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] as number);
      const k = [...porY.keys()].find((ky) => Math.abs(ky - y) <= 2) ?? y;
      porY.set(k, [...(porY.get(k) ?? []), { x: it.transform[4] as number, s: it.str }]);
    }
    for (const y of [...porY.keys()].sort((a, b) => b - a)) {
      linhas.push(porY.get(y)!.sort((a, b) => a.x - b.x).map((i) => i.s).join("  "));
    }
  }
  return linhas;
}

export async function lerRelacaoEmpresas(file: File): Promise<EmpresaLida[]> {
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    const l = unicas(interpretarLinhas(await linhasDoPdf(file)));
    if (!l.length) throw new Error("Não encontrei empresas no PDF. Confira se é a Relação de Empresas do Domínio.");
    return l;
  }
  const wb = XLSX.read(await file.arrayBuffer());
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: "" });
  const tabela = interpretarTabela(rows);
  const l = unicas(tabela ?? interpretarLinhas(rows.map((r) => r.map(txt).join("  "))));
  if (!l.length) throw new Error("Não encontrei empresas na planilha. É preciso ter as colunas Código, Nome/Razão social e CNPJ.");
  return l;
}

export type Comparacao = {
  novas: EmpresaLida[];
  reativar: { empresa: EmpresaCadastro; lida: EmpresaLida }[];
  completarCodigo: { empresa: EmpresaCadastro; lida: EmpresaLida }[];
  inativar: { empresa: EmpresaCadastro; motivo: "ausente" | "inativa_no_dominio" }[];
  iguais: number;
};

/** Casa por CNPJ (ou código do Domínio, se o CNPJ não bater) e separa o que fazer. */
export function compararComCadastro(lidas: EmpresaLida[], cadastro: EmpresaCadastro[]): Comparacao {
  const porCnpj = new Map(cadastro.filter((e) => so(e.cnpj)).map((e) => [so(e.cnpj), e]));
  const porCodigo = new Map(cadastro.filter((e) => so(e.codigo_dominio)).map((e) => [so(e.codigo_dominio), e]));
  const vistas = new Set<string>();
  const r: Comparacao = { novas: [], reativar: [], completarCodigo: [], inativar: [], iguais: 0 };
  for (const l of lidas) {
    const e = porCnpj.get(l.cnpj) ?? (l.codigo ? porCodigo.get(l.codigo) : undefined);
    if (!e) { if (l.ativa !== false) r.novas.push(l); continue; }
    vistas.add(e.id);
    let mudou = false;
    if (l.ativa === false) {
      if (e.ativa) { r.inativar.push({ empresa: e, motivo: "inativa_no_dominio" }); mudou = true; }
    } else if (!e.ativa) { r.reativar.push({ empresa: e, lida: l }); mudou = true; }
    if (l.codigo && !so(e.codigo_dominio)) { r.completarCodigo.push({ empresa: e, lida: l }); mudou = true; }
    if (!mudou) r.iguais++;
  }
  for (const e of cadastro) if (e.ativa && !vistas.has(e.id)) r.inativar.push({ empresa: e, motivo: "ausente" });
  return r;
}
