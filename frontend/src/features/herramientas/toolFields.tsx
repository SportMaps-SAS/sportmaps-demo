import { useEffect, useId, useState } from "react";

/**
 * Campos y helpers compartidos por las calculadoras gratuitas (blog y /herramientas).
 * Todo corre en el navegador: no se guarda ni se envía ningún dato.
 *
 * Cifras legales 2026 tomadas del post "cuánto gana un entrenador"
 * (Decreto 1469 de 2025 y Decreto 0159 de 2026). Son editables: la persona
 * puede corregirlas si cambian.
 */
export const SMMLV_2026 = 1750905;
export const AUXILIO_TRANSPORTE_2026 = 249095;

export const cop = (n: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(Math.round(isFinite(n) ? n : 0));

/** "1.500.000" (miles con punto) y "0,5" (coma decimal) → número. */
function parseNum(raw: string): number {
  const t = /^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replace(/\./g, "") : raw.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

export function NumberField({
  label,
  value,
  onChange,
  suffix,
  hint,
  hideLabel,
}: {
  hideLabel?: boolean;
  label: string;
  value: number;
  onChange: (n: number) => void;
  suffix?: string;
  hint?: string;
}) {
  const id = useId();
  // Texto local: permite escribir "0." o "0,5" sin que el número lo reescriba a medias.
  const [txt, setTxt] = useState(String(value));
  useEffect(() => {
    if (parseNum(txt) !== value) setTxt(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "block text-sm font-medium text-foreground mb-1"}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={txt}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d.,]/g, "");
            setTxt(raw);
            onChange(parseNum(raw));
          }}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base"
        />
        {suffix && <span className="text-sm text-muted-foreground shrink-0">{suffix}</span>}
      </div>
      {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
    </div>
  );
}

export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-1.5 ${strong ? "font-semibold text-foreground border-t border-border mt-1 pt-2" : "text-muted-foreground"}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}


/** Minutos y segundos → segundos totales. */
export function TimeField({
  label,
  seconds,
  onChange,
}: {
  label: string;
  seconds: number;
  onChange: (s: number) => void;
}) {
  const m = Math.floor(seconds / 60);
  const sec = Math.round(seconds - m * 60);
  return (
    <div>
      <span className="block text-sm font-medium text-foreground mb-1">{label}</span>
      <div className="flex items-end gap-2">
        <NumberField label="min" value={m} onChange={(v) => onChange(v * 60 + sec)} />
        <NumberField label="seg" value={sec} onChange={(v) => onChange(m * 60 + v)} />
      </div>
    </div>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-foreground mb-1">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
