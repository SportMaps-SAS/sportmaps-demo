import { useMemo, useState } from "react";
import { NumberField, Row, SelectField, TimeField, cop } from "./toolFields";

/**
 * Calculadoras de planificación, carga, rendimiento y eventos.
 * Son fórmulas publicadas y reglas de oficio: orientan, no reemplazan el criterio
 * del entrenador ni de un profesional de la salud. Todo corre en el navegador.
 */

const n1 = (n: number) => (isFinite(n) ? n.toLocaleString("es-CO", { maximumFractionDigits: 1 }) : "—");
const n0 = (n: number) => (isFinite(n) ? Math.round(n).toLocaleString("es-CO") : "—");
const mmss = (s: number) => {
  if (!isFinite(s) || s <= 0) return "—";
  const m = Math.floor(s / 60);
  const r = Math.round(s - m * 60);
  return `${m}:${String(r).padStart(2, "0")}`;
};

const Box = ({ children }: { children: React.ReactNode }) => (
  <div className="rounded-xl bg-muted/40 p-4 text-sm">{children}</div>
);
const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-xs text-muted-foreground leading-relaxed">{children}</p>
);

// ───────────────────────── Planificador de mesociclo ─────────────────────────
type Fase = "acumulacion" | "intensificacion" | "realizacion";
const FASES: Record<Fase, { label: string; rpe: number; vol: number; nota: string }> = {
  acumulacion: { label: "Acumulación (volumen y base)", rpe: 5, vol: 1, nota: "Mucho trabajo a intensidad moderada: base física, técnica y hábitos." },
  intensificacion: { label: "Intensificación (más exigencia)", rpe: 7, vol: 0.85, nota: "Menos volumen y más intensidad: situaciones de juego y trabajo específico." },
  realizacion: { label: "Realización (competencia)", rpe: 8, vol: 0.7, nota: "Volumen bajo, calidad alta y frescura para competir." },
};

export function PlanificadorMesociclo() {
  const [semanas, setSemanas] = useState(4);
  const [sesiones, setSesiones] = useState(3);
  const [minutos, setMinutos] = useState(90);
  const [fase, setFase] = useState<Fase>("acumulacion");

  const filas = useMemo(() => {
    const n = Math.min(Math.max(Math.round(semanas) || 4, 3), 6);
    const f = FASES[fase];
    const base = sesiones * minutos * f.vol;
    return Array.from({ length: n }, (_, i) => {
      const descarga = i === n - 1;
      const cargas = n - 1;
      // Semanas de carga: sube de 90 % a 110 % de la base; la última es de descarga (60 %).
      const mult = descarga ? 0.6 : cargas === 1 ? 1 : 0.9 + (0.2 * i) / (cargas - 1);
      const rpe = Math.min(10, Math.max(2, f.rpe + (descarga ? -2 : i >= 2 ? 1 : 0)));
      const min = base * mult;
      return { sem: i + 1, tipo: descarga ? "Descarga" : "Carga", min, rpe, srpe: min * rpe, pct: mult * 100 };
    });
  }, [semanas, sesiones, minutos, fase]);

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_1.6fr]">
      <div className="space-y-4">
        <SelectField label="Objetivo del mesociclo" value={fase} onChange={(v) => setFase(v as Fase)} options={(Object.keys(FASES) as Fase[]).map((k) => ({ value: k, label: FASES[k].label }))} />
        <NumberField label="Semanas (3 a 6)" value={semanas} onChange={setSemanas} />
        <NumberField label="Sesiones por semana" value={sesiones} onChange={setSesiones} />
        <NumberField label="Minutos por sesión" value={minutos} onChange={setMinutos} suffix="min" />
        <Note>{FASES[fase].nota}</Note>
      </div>
      <div className="space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-foreground border-b border-border">
                <th className="py-2 pr-3">Semana</th><th className="pr-3">Tipo</th><th className="pr-3">Minutos</th><th className="pr-3">% de la base</th><th className="pr-3">RPE meta</th><th>Carga (min × RPE)</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.sem} className="border-b border-border text-muted-foreground">
                  <td className="py-2 pr-3">{f.sem}</td>
                  <td className={`pr-3 ${f.tipo === "Descarga" ? "text-emerald-600 font-medium" : ""}`}>{f.tipo}</td>
                  <td className="pr-3 tabular-nums">{n0(f.min)}</td>
                  <td className="pr-3 tabular-nums">{n0(f.pct)} %</td>
                  <td className="pr-3 tabular-nums">{f.rpe}</td>
                  <td className="tabular-nums">{n0(f.srpe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Note>
          Patrón de cargas crecientes y una semana final de descarga (60 %), como en el modelo clásico 3:1. RPE es el esfuerzo percibido de 0 a 10. Es una guía para empezar: ajústala según cómo responda tu grupo, su edad y el calendario de competencia.
        </Note>
      </div>
    </div>
  );
}

// ───────────────────────── Planificador de temporada (macrociclo) ─────────────────────────
const fechaLarga = (d: Date) => d.toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" });
const hoyISO = () => new Date().toISOString().slice(0, 10);
const masDias = (iso: string, dias: number) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
};

export function PlanificadorTemporada() {
  const [inicio, setInicio] = useState(hoyISO());
  const [competencia, setCompetencia] = useState(masDias(hoyISO(), 7 * 24));
  const [transicion, setTransicion] = useState(3);

  const plan = useMemo(() => {
    const a = new Date(inicio + "T00:00:00");
    const b = new Date(competencia + "T00:00:00");
    const sem = Math.round((b.getTime() - a.getTime()) / (7 * 86400000));
    if (isNaN(sem) || sem < 4) return null;
    // Reparto orientativo de la periodización clásica antes de la competencia principal.
    const general = Math.max(1, Math.round(sem * 0.4));
    const especifica = Math.max(1, Math.round(sem * 0.35));
    const compet = Math.max(1, sem - general - especifica);
    const fases = [
      { nombre: "Preparatoria general", sem: general, foco: "Base física, técnica y hábitos. Volumen alto, intensidad moderada." },
      { nombre: "Preparatoria específica", sem: especifica, foco: "Trabajo propio del deporte y del puesto. Sube la intensidad." },
      { nombre: "Precompetitiva y competitiva", sem: compet, foco: "Partidos de preparación y competencia. Volumen bajo, calidad alta." },
      { nombre: "Transición", sem: Math.max(1, Math.round(transicion) || 1), foco: "Descanso activo y recuperación antes de la siguiente temporada." },
    ];
    let cursor = new Date(a);
    const filas: { fase: string; desde: Date; hasta: Date; sem: number; foco: string; meso: number }[] = [];
    for (const f of fases) {
      const desde = new Date(cursor);
      const hasta = new Date(cursor);
      hasta.setDate(hasta.getDate() + f.sem * 7 - 1);
      filas.push({ fase: f.nombre, desde, hasta, sem: f.sem, foco: f.foco, meso: Math.ceil(f.sem / 4) });
      cursor = new Date(hasta);
      cursor.setDate(cursor.getDate() + 1);
    }
    return { sem, filas, mesos: filas.reduce((t, f) => t + f.meso, 0) };
  }, [inicio, competencia, transicion]);

  const campo = "w-full rounded-lg border border-border bg-background px-3 py-2 text-base";
  return (
    <div className="grid gap-6 md:grid-cols-[1fr_1.7fr]">
      <div className="space-y-4">
        <div>
          <label htmlFor="pt-inicio" className="block text-sm font-medium text-foreground mb-1">Inicio de la temporada</label>
          <input id="pt-inicio" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} className={campo} />
        </div>
        <div>
          <label htmlFor="pt-comp" className="block text-sm font-medium text-foreground mb-1">Competencia principal</label>
          <input id="pt-comp" type="date" value={competencia} onChange={(e) => setCompetencia(e.target.value)} className={campo} />
        </div>
        <NumberField label="Semanas de transición después" value={transicion} onChange={setTransicion} />
      </div>
      <div className="space-y-3">
        {!plan ? (
          <p className="text-sm text-muted-foreground">La competencia debe quedar al menos 4 semanas después del inicio.</p>
        ) : (
          <>
            <Box>
              <Row label="Semanas hasta la competencia" value={String(plan.sem)} />
              <Row label="Mesociclos (bloques de 4 semanas)" value={`≈ ${plan.mesos}`} strong />
            </Box>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-foreground border-b border-border"><th className="py-2 pr-3">Fase</th><th className="pr-3">Fechas</th><th className="pr-3">Semanas</th><th>Mesociclos</th></tr>
                </thead>
                <tbody>
                  {plan.filas.map((f) => (
                    <tr key={f.fase} className="border-b border-border text-muted-foreground align-top">
                      <td className="py-2 pr-3"><span className="text-foreground font-medium">{f.fase}</span><br /><span className="text-xs">{f.foco}</span></td>
                      <td className="pr-3 whitespace-nowrap">{fechaLarga(f.desde)} – {fechaLarga(f.hasta)}</td>
                      <td className="pr-3 tabular-nums">{f.sem}</td>
                      <td className="tabular-nums">{f.meso}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Note>Reparto orientativo del macrociclo: 40 % preparación general, 35 % específica y el resto precompetitivo y competitivo. Cada fase se divide en mesociclos de 4 semanas (3 de carga y 1 de descarga). Ajusta según tu calendario real.</Note>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── Carga interna semanal (sRPE de Foster) ─────────────────────────
const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export function CargaSrpe() {
  const [min, setMin] = useState([90, 90, 0, 90, 0, 60, 0]);
  const [rpe, setRpe] = useState([6, 7, 0, 6, 0, 8, 0]);

  const r = useMemo(() => {
    const cargas = min.map((m, i) => m * rpe[i]);
    const total = cargas.reduce((a, b) => a + b, 0);
    const media = total / 7;
    const sd = Math.sqrt(cargas.reduce((a, c) => a + (c - media) ** 2, 0) / 6);
    const monotonia = sd > 0 ? media / sd : null;
    return { cargas, total, monotonia, tension: monotonia ? total * monotonia : null };
  }, [min, rpe]);

  const set = (arr: number[], f: (a: number[]) => void, i: number, v: number) => f(arr.map((x, j) => (j === i ? v : x)));

  return (
    <div className="grid gap-6 md:grid-cols-[1.4fr_1fr]">
      <div className="space-y-2">
        <div className="grid grid-cols-[6rem_1fr_1fr_5rem] gap-2 text-xs font-medium text-muted-foreground">
          <span>Día</span><span>Minutos</span><span>RPE (0–10)</span><span className="text-right">Carga</span>
        </div>
        {DIAS.map((d, i) => (
          <div key={d} className="grid grid-cols-[6rem_1fr_1fr_5rem] gap-2 items-center">
            <span className="text-sm text-foreground">{d}</span>
            <NumberField hideLabel label={`Minutos del ${d}`} value={min[i]} onChange={(v) => set(min, setMin, i, v)} />
            <NumberField hideLabel label={`RPE del ${d}`} value={rpe[i]} onChange={(v) => set(rpe, setRpe, i, Math.min(10, v))} />
            <span className="text-sm tabular-nums text-right text-muted-foreground">{n0(r.cargas[i])}</span>
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <Box>
          <Row label="Carga semanal (unidades)" value={n0(r.total)} strong />
          <Row label="Monotonía" value={r.monotonia ? n1(r.monotonia) : "—"} />
          <Row label="Tensión" value={r.tension ? n0(r.tension) : "—"} />
        </Box>
        <p className="text-sm text-muted-foreground leading-relaxed">
          {r.monotonia === null
            ? "Llena los días de entrenamiento para ver la monotonía."
            : r.monotonia > 2
              ? "Monotonía alta (más de 2): las cargas son muy parecidas día a día. Varía días fuertes y suaves."
              : "Monotonía aceptable: hay variación entre días de carga."}
        </p>
        <Note>Método de la carga interna de Foster: minutos × esfuerzo percibido (RPE). Monotonía = promedio diario ÷ desviación estándar; tensión = carga semanal × monotonía. En el RPE, 0 es reposo y 10 es esfuerzo máximo.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Zonas de frecuencia cardiaca ─────────────────────────
export function ZonasFrecuenciaCardiaca() {
  const [edad, setEdad] = useState(16);
  const [reposo, setReposo] = useState(60);

  const r = useMemo(() => {
    const tanaka = 208 - 0.7 * edad;
    const clasica = 220 - edad;
    const reserva = tanaka - reposo;
    const zonas = [
      { z: "Z1 · Recuperación", a: 0.5, b: 0.6 },
      { z: "Z2 · Base aeróbica", a: 0.6, b: 0.7 },
      { z: "Z3 · Tempo", a: 0.7, b: 0.8 },
      { z: "Z4 · Umbral", a: 0.8, b: 0.9 },
      { z: "Z5 · Máximo", a: 0.9, b: 1 },
    ].map((x) => ({ ...x, max: [tanaka * x.a, tanaka * x.b], kar: reposo > 0 && reserva > 0 ? [reposo + reserva * x.a, reposo + reserva * x.b] : null }));
    return { tanaka, clasica, zonas };
  }, [edad, reposo]);

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_1.7fr]">
      <div className="space-y-4">
        <NumberField label="Edad" value={edad} onChange={setEdad} suffix="años" />
        <NumberField label="Pulsaciones en reposo (opcional)" value={reposo} onChange={setReposo} suffix="lpm" hint="Mídelas al despertar, antes de levantarte." />
        <Box>
          <Row label="FC máxima estimada (Tanaka)" value={`${n0(r.tanaka)} lpm`} strong />
          <Row label="Fórmula clásica 220 − edad" value={`${n0(r.clasica)} lpm`} />
        </Box>
      </div>
      <div className="space-y-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-foreground border-b border-border"><th className="py-2 pr-3">Zona</th><th className="pr-3">% de la FC máx.</th><th className="pr-3">Pulsaciones</th><th>Con reserva (Karvonen)</th></tr>
          </thead>
          <tbody>
            {r.zonas.map((z) => (
              <tr key={z.z} className="border-b border-border text-muted-foreground">
                <td className="py-2 pr-3 text-foreground">{z.z}</td>
                <td className="pr-3">{z.a * 100}–{z.b * 100} %</td>
                <td className="pr-3 tabular-nums">{n0(z.max[0])}–{n0(z.max[1])}</td>
                <td className="tabular-nums">{z.kar ? `${n0(z.kar[0])}–${n0(z.kar[1])}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Note>La FC máxima por fórmula es un promedio y puede variar bastante entre personas. Para menores de edad, deportistas con enfermedades del corazón o dudas médicas, consulta a un profesional de la salud antes de entrenar por pulsaciones.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Test de Cooper (VO₂ máx) ─────────────────────────
export function TestCooper() {
  const [metros, setMetros] = useState(2400);
  const vo2 = (metros - 504.9) / 44.73;
  const ok = metros > 600 && metros < 5000;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <NumberField label="Distancia recorrida en 12 minutos" value={metros} onChange={setMetros} suffix="m" hint="Corre o camina lo más lejos posible durante 12 minutos en una pista plana." />
      </div>
      <div className="space-y-3">
        <Box>
          <Row label="VO₂ máx. estimado" value={ok ? `${n1(vo2)} ml/kg/min` : "—"} strong />
          <Row label="Ritmo medio" value={ok ? `${mmss((12 * 60) / (metros / 1000))} min/km` : "—"} />
        </Box>
        <Note>Fórmula del test de Cooper (1968): VO₂ máx. = (distancia en metros − 504,9) ÷ 44,73. Es una estimación para comparar a cada deportista contra sí mismo a lo largo de la temporada; no es un diagnóstico médico.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Ritmo de natación y velocidad crítica ─────────────────────────
export function RitmoNatacion() {
  const [dist, setDist] = useState(400);
  const [seg, setSeg] = useState(7 * 60);
  const [t200, setT200] = useState(3 * 60);
  const [t400, setT400] = useState(6 * 60 + 30);

  const ritmo = dist > 0 && seg > 0 ? (seg / dist) * 100 : null;
  const dt = t400 - t200;
  const css = dt > 0 ? 200 / dt : null; // m/s
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <h4 className="font-semibold text-foreground">Ritmo por 100 m</h4>
        <NumberField label="Distancia nadada" value={dist} onChange={setDist} suffix="m" />
        <TimeField label="Tiempo" seconds={seg} onChange={setSeg} />
        <Box>
          <Row label="Ritmo por 100 m" value={ritmo ? mmss(ritmo) : "—"} strong />
          <Row label="Ritmo por 50 m" value={ritmo ? mmss(ritmo / 2) : "—"} />
        </Box>
      </div>
      <div className="space-y-4">
        <h4 className="font-semibold text-foreground">Velocidad crítica (CSS)</h4>
        <TimeField label="Mejor tiempo en 200 m" seconds={t200} onChange={setT200} />
        <TimeField label="Mejor tiempo en 400 m" seconds={t400} onChange={setT400} />
        <Box>
          <Row label="Ritmo crítico por 100 m" value={css ? mmss(100 / css) : "—"} strong />
          <Row label="Velocidad" value={css ? `${css.toFixed(2).replace(".", ",")} m/s` : "—"} />
        </Box>
        <Note>CSS = (400 − 200) ÷ (tiempo en 400 − tiempo en 200). Es el ritmo de referencia para dosificar series de umbral. Haz los dos tiempos descansados y en la misma piscina.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Evaluación técnica por porcentaje de aciertos ─────────────────────────
const FUNDAMENTOS = ["Saque", "Recepción", "Levantada", "Ataque", "Defensa"];

export function BateriaTecnica() {
  const [intentos, setIntentos] = useState(20);
  const [aciertos, setAciertos] = useState([14, 11, 16, 9, 12]);
  const [alto, setAlto] = useState(75);
  const [bajo, setBajo] = useState(50);

  const filas = aciertos.map((a, i) => {
    const pct = intentos > 0 ? (Math.min(a, intentos) / intentos) * 100 : 0;
    const nivel = pct >= alto ? "ALTO" : pct < bajo ? "BAJO" : "MEDIO";
    return { f: FUNDAMENTOS[i], a, pct, nivel };
  });
  const prom = filas.reduce((t, f) => t + f.pct, 0) / filas.length;
  const color = (n: string) => (n === "ALTO" ? "text-emerald-600" : n === "BAJO" ? "text-amber-600" : "text-muted-foreground");

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-3">
        <NumberField label="Intentos por fundamento" value={intentos} onChange={setIntentos} hint="Ejemplo: 20 balones por fundamento." />
        {FUNDAMENTOS.map((f, i) => (
          <NumberField key={f} label={`${f}: aciertos`} value={aciertos[i]} onChange={(v) => setAciertos(aciertos.map((x, j) => (j === i ? v : x)))} />
        ))}
        <div className="grid grid-cols-2 gap-3">
          <NumberField label="ALTO desde" value={alto} onChange={setAlto} suffix="%" />
          <NumberField label="BAJO por debajo de" value={bajo} onChange={setBajo} suffix="%" />
        </div>
      </div>
      <div className="space-y-3">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-foreground border-b border-border"><th className="py-2">Fundamento</th><th>Aciertos</th><th>%</th><th>Nivel</th></tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.f} className="border-b border-border">
                <td className="py-2 text-foreground">{f.f}</td>
                <td className="tabular-nums text-muted-foreground">{f.a}/{intentos}</td>
                <td className="tabular-nums text-muted-foreground">{n0(f.pct)} %</td>
                <td className={`font-semibold ${color(f.nivel)}`}>{f.nivel}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Box><Row label="Promedio técnico" value={`${n0(prom)} %`} strong /></Box>
        <Note>Mismo método que usan los clubes con baterías de pruebas: se repite el gesto un número fijo de veces, se calcula el porcentaje de aciertos y se clasifica en tres niveles. Los umbrales (75 % y 50 %) son un punto de partida: cada club define los suyos. Sirve para cualquier deporte con gestos repetibles (saques, tiros, pases).</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Progreso contra sí mismo ─────────────────────────
export function ProgresoMedidas() {
  const [antes, setAntes] = useState(38);
  const [despues, setDespues] = useState(42);
  const [mejor, setMejor] = useState<"mayor" | "menor">("mayor");
  const dif = despues - antes;
  const pct = antes !== 0 ? (dif / antes) * 100 : null;
  const mejora = mejor === "mayor" ? dif > 0 : dif < 0;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <NumberField label="Medida anterior" value={antes} onChange={setAntes} hint="Ejemplo: salto vertical en cm, o tiempo en segundos." />
        <NumberField label="Medida actual" value={despues} onChange={setDespues} />
        <SelectField label="¿Qué es mejor?" value={mejor} onChange={(v) => setMejor(v as "mayor" | "menor")} options={[{ value: "mayor", label: "Un número mayor (saltos, repeticiones)" }, { value: "menor", label: "Un número menor (tiempos)" }]} />
      </div>
      <div className="space-y-3">
        <Box>
          <Row label="Diferencia" value={`${dif > 0 ? "+" : ""}${n1(dif)}`} />
          <Row label="Variación" value={pct === null ? "—" : `${pct > 0 ? "+" : ""}${n1(pct)} %`} strong />
        </Box>
        <p className="text-sm text-muted-foreground">{dif === 0 ? "Sin cambio entre las dos medidas." : mejora ? "Mejoró frente a su medida anterior." : "Está por debajo de su medida anterior."}</p>
        <Note>Medir el progreso de cada deportista contra sí mismo, y no contra el grupo, evita comparaciones injustas entre niños de distinta edad y madurez. Mide siempre en las mismas condiciones.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Precio de una clínica, vacacional o torneo ─────────────────────────
export function CuotaEvento() {
  const [inscritos, setInscritos] = useState(40);
  const [sede, setSede] = useState(1200000);
  const [equipo, setEquipo] = useState(1500000);
  const [logistica, setLogistica] = useState(600000);
  const [porCupo, setPorCupo] = useState(15000);
  const [margen, setMargen] = useState(20);
  const [precio, setPrecio] = useState(0);

  const r = useMemo(() => {
    const fijos = sede + equipo + logistica;
    const costoCupo = inscritos > 0 ? fijos / inscritos + porCupo : 0;
    const m = Math.min(Math.max(margen, 0), 90) / 100;
    const sugerido = costoCupo / (1 - m);
    const aporte = precio - porCupo;
    const minimo = precio > 0 && aporte > 0 ? Math.ceil(fijos / aporte) : null;
    return { fijos, costoCupo, sugerido, minimo };
  }, [inscritos, sede, equipo, logistica, porCupo, margen, precio]);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-3">
        <NumberField label="Inscritos esperados" value={inscritos} onChange={setInscritos} />
        <NumberField label="Sede, cancha o piscina" value={sede} onChange={setSede} suffix="COP" />
        <NumberField label="Entrenadores, invitados y árbitros" value={equipo} onChange={setEquipo} suffix="COP" />
        <NumberField label="Logística, publicidad y permisos" value={logistica} onChange={setLogistica} suffix="COP" />
        <NumberField label="Costo por participante" value={porCupo} onChange={setPorCupo} suffix="COP" hint="Refrigerio, camiseta, medalla o certificado." />
        <NumberField label="Margen que quieres ganar" value={margen} onChange={setMargen} suffix="%" />
        <NumberField label="Precio que piensas cobrar (opcional)" value={precio} onChange={setPrecio} suffix="COP" />
      </div>
      <div className="space-y-3">
        <Box>
          <Row label="Costos fijos del evento" value={cop(r.fijos)} />
          <Row label="Costo real por participante" value={cop(r.costoCupo)} />
          <Row label="Precio sugerido por cupo" value={cop(r.sugerido)} strong />
          {r.minimo !== null && <Row label={`Inscritos mínimos a ${cop(precio)}`} value={String(r.minimo)} strong />}
        </Box>
        <Note>El precio sugerido reparte los costos fijos entre los inscritos esperados y suma el margen. Si no llegas a ese número de inscritos, el costo por cupo sube: pon un cupo mínimo antes de confirmar el evento. Antes de impuestos.</Note>
      </div>
    </div>
  );
}

// ───────────────────────── Descuento por hermanos ─────────────────────────
export function DescuentoHermanos() {
  const [mensualidad, setMensualidad] = useState(150000);
  const [hijos, setHijos] = useState(2);
  const [d2, setD2] = useState(10);
  const [d3, setD3] = useState(15);

  const r = useMemo(() => {
    const n = Math.min(Math.max(Math.round(hijos) || 1, 1), 6);
    const filas = Array.from({ length: n }, (_, i) => {
      const pct = i === 0 ? 0 : i === 1 ? d2 : d3;
      return { i: i + 1, pct, valor: mensualidad * (1 - pct / 100) };
    });
    const total = filas.reduce((t, f) => t + f.valor, 0);
    return { filas, total, ahorro: mensualidad * n - total };
  }, [mensualidad, hijos, d2, d3]);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <NumberField label="Mensualidad completa" value={mensualidad} onChange={setMensualidad} suffix="COP" />
        <NumberField label="Hermanos en la escuela" value={hijos} onChange={setHijos} />
        <NumberField label="Descuento al segundo" value={d2} onChange={setD2} suffix="%" />
        <NumberField label="Descuento al tercero y siguientes" value={d3} onChange={setD3} suffix="%" />
      </div>
      <div className="space-y-3">
        <Box>
          {r.filas.map((f) => (
            <Row key={f.i} label={`Hermano ${f.i}${f.pct ? ` (−${f.pct} %)` : ""}`} value={cop(f.valor)} />
          ))}
          <Row label="Total de la familia al mes" value={cop(r.total)} strong />
          <Row label="Lo que deja de entrar a la escuela" value={cop(r.ahorro)} />
        </Box>
        <Note>Los porcentajes son una política de cada escuela, no una regla legal. Escribe el descuento en el contrato de inscripción. Aquí el primer hermano paga completo y el descuento empieza en el segundo.</Note>
      </div>
    </div>
  );
}
