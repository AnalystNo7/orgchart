"use client";

import { useOrgChartStore } from "@/lib/store";

export type ImportMode = "merge" | "replace";

export function ContractImportMode({ value, onChange }: {
  value: ImportMode;
  onChange: (mode: ImportMode) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      Режим импорта
      <select className="rounded-md border bg-white p-2" value={value}
        onChange={e => onChange(e.target.value as ImportMode)}>
        <option value="merge">Дополнение</option>
        <option value="replace">Полная замена</option>
      </select>
    </label>
  );
}

export async function importContracts(scenarioId: string, mode: ImportMode,
  format: "monthly" | "cards", rows: unknown[]) {
  async function send(token?: string) {
    if (useOrgChartStore.getState().currentScenarioId !== scenarioId)
      throw new Error("Сценарий изменился. Повторите импорт.");
    const response = await fetch("/api/import/reference", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenarioId, mode, format, rows, preview: !token, token, confirmed: !!token }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Ошибка импорта");
    return data;
  }

  const p = await send();
  const lines = [
    (mode === "replace" ? "Полная замена" : "Дополнение") + " в сценарии «" + p.scenario + "»",
    "Договоры: добавить " + p.contractsCreated + ", обновить " + p.contractsUpdated + ", удалить " + p.contractsDeleted,
    "Периоды: добавить " + p.periodsCreated + ", обновить " + p.periodsUpdated + ", удалить " + p.periodsDeleted,
    "Обновить сотрудников: " + p.employeesUpdated,
  ];
  if (p.employeesNotFound) lines.push("Пропустить сотрудников без соответствия: " + p.employeesNotFound);
  if (mode === "replace") lines.push(format === "cards"
    ? "У совпавших договоров сохранятся периоды. Отсутствующие договоры будут удалены с привязками."
    : "Отсутствующие договоры и периоды будут удалены.");
  if (useOrgChartStore.getState().currentScenarioId !== scenarioId ||
      !window.confirm([...lines, "", "Применить изменения?"].join("\n"))) return null;
  return send(p.token);
}
