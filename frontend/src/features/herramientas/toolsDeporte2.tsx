import { useState } from "react";
import { NumberField, Row, SelectField, TimeField } from "./toolFields";

/**
 * Calculadoras para otros deportes: fuerza, carrera, natación y puesta a punto.
 * Son fórmulas publicadas; orientan, no reemplazan al entrenador ni a un profesional de la salud.
 */

const n0 = (n: number) => (isFinite(n) ? Math.round(n).toLocaleString("es-CO") : "—");
const n1 = (n: number) => (isFinite(n) ? n.toLocaleString("es-CO", { maximumFractionDigits: 1 }) : "—");
const mmss = (s: number) => {
  if (!isFinite(s) || s <= 0) return "—";
  const m = Math.floor(s / 60);
  const r = Math.round(s - m * 60);
  return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, "0")}`;
};
const hms = (s: number) => {
  if (!isFinite(s) || s <= 0) return "—";
  const t = Math.round(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const r = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
};

const Box = ({ children }: { children: React.ReactNode }) => <div className="rounded-xl bg-muted/40 p-4 text-sm">{children}</div>;
const Note = ({ children }: { children: React.ReactNode }) => <p className="text-xs text-muted-foreground leading-relaxed">{children}</p>;

// ───────────────────────── 1RM estimada ─────────────────────────
export function CalculadoraUnaRepeticionMaxima() {
  const [peso, setPeso] = useState(60);
  const [reps, setReps] = useState(5);

  const valido = peso > 0 && reps >= 1 && reps <= 10;
  const epley = reps === 1 ? peso : peso * (1 + reps / 30);
  const brzycki = reps === 1 ? peso : (peso * 36) / (37 - reps);
  const rm = (epley + brzycki) / 2;
  const tabla = [95, 90, 85, 80, 75, 70, 60, 50];

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <NumberField label="Peso levantado" value={peso} onChange={setPeso} suffix="kg" />
        <NumberField label="Repeticiones completas (1 a 10)" value={reps} onChange={setReps} hint="Con buena técnica y sin llegar a fallar la técnica." />
        <Box>
          <Row label="1RM estimada (Epley)" value={valido ? `${n1(epley)} kg` : "—"} />
          <Row label="1RM estimada (Brzycki)" value={valido ? `${n1(brzycki)} kg` : "—"} />
          <Row label="Promedio de las dos" value={valido ? `${n1(rm)} kg` : "—"} strong />
        </Box>
        {!valido && <Note>Las fórmulas funcionan mejor entre 1 y 10 repeticiones. Con más repeticiones el cálculo se aleja del valor real.</Note>}
      </div>
      <div className="space-y-3">
        <h4 className="font-semibold text-foreground">Cargas de trabajo según tu 1RM</h4>
        <Box>
          {tabla.map((p) => (
            <Row key={p} label={`${p} % de tu 1RM`} value={valido ? `${n1((rm * p) / 100)} kg` : "—"} />
          ))}
        </Box>
        <Note>Es una estimación: nunca pruebes tu máximo real sin calentar y sin alguien que te asista. En menores de edad se trabaja la técnica con cargas bajas; el máximo no se busca.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Ritmos de carrera y predicción (Riegel) ─────────────────────────
const DISTANCIAS: { value: string; label: string; km: number }[] = [
  { value: "5", label: "5 km", km: 5 },
  { value: "10", label: "10 km", km: 10 },
  { value: "21", label: "Media maratón (21,0975 km)", km: 21.0975 },
  { value: "42", label: "Maratón (42,195 km)", km: 42.195 },
];

export function RitmosCarrera() {
  const [dist, setDist] = useState("10");
  const [seg, setSeg] = useState(55 * 60);
  const km = DISTANCIAS.find((d) => d.value === dist)?.km ?? 10;

  const ok = seg > 0 && km > 0;
  const ritmo = ok ? seg / km : NaN;
  const kmh = ok ? (km / seg) * 3600 : NaN;
  // Fórmula de Riegel: T2 = T1 × (D2 / D1)^1,06
  const pred = (d2: number) => seg * Math.pow(d2 / km, 1.06);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <SelectField label="Distancia de tu mejor marca reciente" value={dist} onChange={setDist} options={DISTANCIAS.map((d) => ({ value: d.value, label: d.label }))} />
        <TimeField label="Tu tiempo" seconds={seg} onChange={setSeg} />
        <Box>
          <Row label="Ritmo por kilómetro" value={ok ? `${mmss(ritmo)} /km` : "—"} strong />
          <Row label="Velocidad" value={ok ? `${n1(kmh)} km/h` : "—"} />
        </Box>
      </div>
      <div className="space-y-3">
        <h4 className="font-semibold text-foreground">Tiempo estimado en otras distancias</h4>
        <Box>
          {DISTANCIAS.map((d) => (
            <Row key={d.value} label={d.label} value={ok ? `${hms(pred(d.km))}  ·  ${mmss(pred(d.km) / d.km)} /km` : "—"} />
          ))}
        </Box>
        <Note>Usa la fórmula de Riegel (T₂ = T₁ × (D₂ ÷ D₁)^1,06). Supone que entrenaste para la distancia más larga: para un maratón sin base de kilómetros semanales, el resultado real suele ser peor.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Series de natación según CSS ─────────────────────────
export function SeriesNatacionCss() {
  const [t200, setT200] = useState(3 * 60 + 10);
  const [t400, setT400] = useState(6 * 60 + 45);

  const dt = t400 - t200;
  const css = dt > 0 ? dt / 200 : NaN; // seg por metro
  const c100 = css * 100;
  const zonas = [
    { n: "Recuperación y técnica", r: c100 + 10, nota: "Nado suave; se habla entre repeticiones." },
    { n: "Resistencia aeróbica", r: c100 + 5, nota: "Series largas con poco descanso." },
    { n: "Umbral (tu CSS)", r: c100, nota: "Ritmo de referencia para series de umbral." },
    { n: "Por encima del umbral", r: c100 - 3, nota: "Series cortas con más descanso." },
  ];
  const series = [
    { t: "8 × 100 m", rep: 100, desc: 15, z: 2 },
    { t: "5 × 200 m", rep: 200, desc: 20, z: 2 },
    { t: "12 × 50 m", rep: 50, desc: 10, z: 3 },
  ];

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <TimeField label="Mejor tiempo en 200 m" seconds={t200} onChange={setT200} />
        <TimeField label="Mejor tiempo en 400 m" seconds={t400} onChange={setT400} />
        <Box>
          <Row label="Tu CSS (ritmo por 100 m)" value={dt > 0 ? mmss(c100) : "—"} strong />
        </Box>
        <h4 className="font-semibold text-foreground pt-2">Ritmos por 100 m</h4>
        <Box>
          {zonas.map((z) => (
            <div key={z.n} className="py-1">
              <Row label={z.n} value={dt > 0 ? mmss(z.r) : "—"} />
              <p className="text-xs text-muted-foreground">{z.nota}</p>
            </div>
          ))}
        </Box>
      </div>
      <div className="space-y-3">
        <h4 className="font-semibold text-foreground">Series de ejemplo</h4>
        <Box>
          {series.map((s) => (
            <div key={s.t} className="py-1">
              <Row label={s.t} value={dt > 0 ? `a ${mmss((zonas[s.z].r / 100) * s.rep)} cada una` : "—"} />
              <p className="text-xs text-muted-foreground">Descanso de {s.desc} s entre repeticiones.</p>
            </div>
          ))}
        </Box>
        <Note>CSS = (tiempo 400 − tiempo 200) ÷ 200 por metro. Los desfases por zona (+10, +5, −3 s por 100 m) son una guía de uso común, no una ley: ajústalos con tu entrenador. Haz los dos tiempos descansados y en la misma piscina.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Puesta a punto (tapering) ─────────────────────────
export function PlanificadorTapering() {
  const [volumen, setVolumen] = useState(600);
  const [dias, setDias] = useState(10);
  const [reduccion, setReduccion] = useState(50);

  const d = Math.min(Math.max(Math.round(dias), 3), 21);
  const red = Math.min(Math.max(reduccion, 20), 70);
  const ok = volumen > 0;
  const base = volumen / 7; // volumen diario promedio
  // Descenso progresivo: el último día llega a (1 − red %) del volumen habitual.
  const filas = Array.from({ length: d }, (_, i) => {
    const factor = 1 - (red / 100) * ((i + 1) / d);
    return { dia: i + 1, pct: factor * 100, vol: base * factor };
  });
  const total = filas.reduce((t, f) => t + f.vol, 0);
  const normal = base * d;

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <NumberField label="Volumen de una semana normal" value={volumen} onChange={setVolumen} suffix="min" hint="Suma de minutos (o series, o kilómetros) de una semana típica." />
        <NumberField label="Días de puesta a punto (3 a 21)" value={dias} onChange={setDias} hint="Entre 7 y 14 días es lo habitual." />
        <NumberField label="Reducción total del volumen (20 a 70)" value={reduccion} onChange={setReduccion} suffix="%" hint="La literatura reporta reducciones de 40 a 60 %." />
        <Box>
          <Row label="Volumen total del período" value={ok ? n0(total) : "—"} strong />
          <Row label="Habría hecho sin descenso" value={ok ? n0(normal) : "—"} />
        </Box>
        <Note>Se baja el volumen y se mantiene la intensidad y la frecuencia: la idea es llegar fresco, no perder forma. Los períodos y porcentajes salen de revisiones sobre puesta a punto en deportes de resistencia; en cada deporte y edad se ajustan con el entrenador.</Note>
      </div>
      <div className="space-y-3">
        <h4 className="font-semibold text-foreground">Día por día</h4>
        <Box>
          {filas.map((f) => (
            <Row key={f.dia} label={`Día ${f.dia} (${n0(f.pct)} % del volumen habitual)`} value={ok ? n0(f.vol) : "—"} />
          ))}
        </Box>
        <Note>Volumen diario habitual = volumen semanal ÷ 7. El último día llega al porcentaje reducido que elegiste. Si compites el último día, haz solo activación.</Note>
      </div>
    </div>
  );
}
