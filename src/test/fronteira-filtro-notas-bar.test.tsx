import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { FiltroNotasBar } from "@/components/fronteira/FiltroNotasBar";
import { filtrarNotas, FILTRO_INICIAL } from "@/lib/fronteira/filtro-notas";

const nota = (nNF: string, diferenca: number) => ({
  nNF,
  cnpjEmitente: "1",
  vNF: 1,
  icmsSefaz: 1,
  icmsCalculado: 1,
  diferenca,
});
const notas = [nota("101", 1), nota("202", -1)];

function Tela() {
  const [f, setF] = useState(FILTRO_INICIAL);
  return (
    <>
      <FiltroNotasBar notas={notas} filtro={f} onChange={setF} />
      <output>
        {filtrarNotas(notas, f)
          .map((n) => n.nNF)
          .join(",")}
      </output>
    </>
  );
}

it("inverte a ordem, busca e limpa", () => {
  render(<Tela />);
  const saida = () => screen.getByRole("status").textContent;
  expect(saida()).toBe("101,202");
  fireEvent.click(screen.getByText("Crescente"));
  expect(saida()).toBe("202,101");
  fireEvent.change(screen.getByLabelText("Buscar nota"), { target: { value: "101" } });
  expect(saida()).toBe("101");
  fireEvent.click(screen.getByText("Limpar"));
  expect(saida()).toBe("101,202");
});
