import { useMemo, useState } from "react";
import { NumberField, Row, cop, SMMLV_2026, AUXILIO_TRANSPORTE_2026 } from "./toolFields";

// ───────────────────────── Costo real de un entrenador ─────────────────────────
export function CostoEntrenador() {
  const [salario, setSalario] = useState(SMMLV_2026);
  const [arl, setArl] = useState(0.522);
  const [honorarios, setHonorarios] = useState(2000000);

  const r = useMemo(() => {
    const exonerado = salario < 10 * SMMLV_2026; // art. 114-1 E.T.
    const auxilio = salario <= 2 * SMMLV_2026 ? AUXILIO_TRANSPORTE_2026 : 0;
    const baseSS = salario;
    const basePrest = salario + auxilio;
    const pension = baseSS * 0.12;
    const salud = exonerado ? 0 : baseSS * 0.085;
    const arlV = baseSS * (arl / 100);
    const caja = baseSS * 0.04;
    const sena = exonerado ? 0 : baseSS * 0.02;
    const icbf = exonerado ? 0 : baseSS * 0.03;
    const cesantias = basePrest / 12;
    const intereses = cesantias * 0.12;
    const prima = basePrest / 12;
    const vacaciones = baseSS * (15 / 360);
    const total =
      salario + auxilio + pension + salud + arlV + caja + sena + icbf + cesantias + intereses + prima + vacaciones;

    // Prestación de servicios: el contratista aporta sobre el 40 % de los honorarios (mín. 1 SMMLV)
    const ibc = Math.max(honorarios * 0.4, SMMLV_2026);
    const aportes = ibc * (0.125 + 0.16);
    return { exonerado, auxilio, pension, salud, arlV, caja, sena, icbf, cesantias, intereses, prima, vacaciones, total, aportes, neto: honorarios - aportes };
  }, [salario, arl, honorarios]);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <h4 className="font-semibold text-foreground">Por nómina (contrato laboral)</h4>
        <NumberField label="Salario mensual" value={salario} onChange={setSalario} suffix="COP" hint={`Mínimo 2026: ${cop(SMMLV_2026)} + auxilio de transporte ${cop(AUXILIO_TRANSPORTE_2026)}.`} />
        <NumberField label="Tarifa de ARL" value={arl} onChange={setArl} suffix="%" hint="0,522 % es riesgo I. Confirma tu clase de riesgo con la ARL." />
        <div className="rounded-xl bg-muted/40 p-4 text-sm">
          <Row label="Salario" value={cop(salario)} />
          <Row label="Auxilio de transporte" value={cop(r.auxilio)} />
          <Row label="Pensión (12 %)" value={cop(r.pension)} />
          {!r.exonerado && <Row label="Salud (8,5 %)" value={cop(r.salud)} />}
          <Row label="ARL" value={cop(r.arlV)} />
          <Row label="Caja de compensación (4 %)" value={cop(r.caja)} />
          {!r.exonerado && <Row label="SENA + ICBF (5 %)" value={cop(r.sena + r.icbf)} />}
          <Row label="Cesantías + intereses" value={cop(r.cesantias + r.intereses)} />
          <Row label="Prima de servicios" value={cop(r.prima)} />
          <Row label="Vacaciones" value={cop(r.vacaciones)} />
          <Row label="Costo mensual para la escuela" value={cop(r.total)} strong />
        </div>
      </div>
      <div className="space-y-4">
        <h4 className="font-semibold text-foreground">Por prestación de servicios</h4>
        <NumberField label="Honorarios mensuales" value={honorarios} onChange={setHonorarios} suffix="COP" hint="La escuela paga solo los honorarios; el contratista paga su propia seguridad social." />
        <div className="rounded-xl bg-muted/40 p-4 text-sm">
          <Row label="Costo mensual para la escuela" value={cop(honorarios)} strong />
          <Row label="Aportes que paga el contratista (≈)" value={`− ${cop(r.aportes)}`} />
          <Row label="Le queda al entrenador (antes de impuestos)" value={cop(r.neto)} />
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {r.exonerado
            ? "Supone una empresa exonerada de salud, SENA e ICBF (salarios menores a 10 mínimos, art. 114-1 del Estatuto Tributario). "
            : "Con salarios de 10 mínimos o más se suman salud, SENA e ICBF. "}
          No incluye dotación ni indemnizaciones. En prestación de servicios no hay prestaciones, pero una relación con subordinación puede reclasificarse como laboral.
        </p>
      </div>
    </div>
  );
}

// ───────────────────────── Punto de equilibrio de la escuela ─────────────────────────
export function PuntoEquilibrio() {
  const [mensualidad, setMensualidad] = useState(150000);
  const [alumnos, setAlumnos] = useState(60);
  const [arriendo, setArriendo] = useState(1500000);
  const [entrenadores, setEntrenadores] = useState(3000000);
  const [servicios, setServicios] = useState(400000);
  const [marketing, setMarketing] = useState(300000);
  const [otros, setOtros] = useState(300000);
  const [variable, setVariable] = useState(10000);

  const r = useMemo(() => {
    const fijos = arriendo + entrenadores + servicios + marketing + otros;
    const margen = mensualidad - variable;
    const equilibrio = margen > 0 ? Math.ceil(fijos / margen) : null;
    const utilidad = alumnos * margen - fijos;
    return { fijos, margen, equilibrio, utilidad };
  }, [mensualidad, alumnos, arriendo, entrenadores, servicios, marketing, otros, variable]);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <h4 className="font-semibold text-foreground">Tus números del mes</h4>
        <NumberField label="Mensualidad por alumno" value={mensualidad} onChange={setMensualidad} suffix="COP" />
        <NumberField label="Alumnos que pagan hoy" value={alumnos} onChange={setAlumnos} />
        <NumberField label="Arriendo de cancha o sede" value={arriendo} onChange={setArriendo} suffix="COP" />
        <NumberField label="Entrenadores (costo total)" value={entrenadores} onChange={setEntrenadores} suffix="COP" hint="Usa el costo real con prestaciones, no solo el salario." />
        <NumberField label="Servicios, seguros y administración" value={servicios} onChange={setServicios} suffix="COP" />
        <NumberField label="Marketing y software" value={marketing} onChange={setMarketing} suffix="COP" />
        <NumberField label="Otros gastos fijos" value={otros} onChange={setOtros} suffix="COP" />
        <NumberField label="Costo variable por alumno" value={variable} onChange={setVariable} suffix="COP" hint="Material, uniforme o comisión de pasarela que gastas por cada alumno." />
      </div>
      <div className="space-y-4">
        <h4 className="font-semibold text-foreground">Resultado</h4>
        <div className="rounded-xl bg-muted/40 p-4 text-sm">
          <Row label="Gastos fijos al mes" value={cop(r.fijos)} />
          <Row label="Aporte por alumno (mensualidad − variable)" value={cop(r.margen)} />
          <Row
            label="Alumnos para cubrir gastos"
            value={r.equilibrio === null ? "No alcanza" : String(r.equilibrio)}
            strong
          />
          <Row label={`Resultado con ${alumnos} alumnos`} value={`${r.utilidad >= 0 ? "" : "− "}${cop(Math.abs(r.utilidad))}`} strong />
        </div>
        <p className="text-sm text-muted-foreground leading-relaxed">
          {r.equilibrio === null
            ? "Con esos números cada alumno cuesta más de lo que paga. Revisa la mensualidad o el costo variable."
            : r.utilidad >= 0
              ? `Estás ${alumnos - r.equilibrio} alumnos por encima del punto de equilibrio.`
              : `Te faltan ${r.equilibrio - alumnos} alumnos para cubrir tus gastos.`}
        </p>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Cálculo orientativo antes de impuestos. No incluye inversión inicial ni el pago de tu propio trabajo como dueño.
        </p>
      </div>
    </div>
  );
}

// ───────────────────────── Categoría por año de nacimiento ─────────────────────────
// Regla del Campeonato Nacional Interclubes 2026 de la Difútbol: «Sub-N» admite
// nacidos desde el 1 de enero de (temporada − N). Ver el post "categorías por año".
export function CategoriaPorAnio() {
  const [temporada, setTemporada] = useState(2026);
  const [nacimiento, setNacimiento] = useState(2014);

  const r = useMemo(() => {
    const edad = temporada - nacimiento;
    const subs = [13, 15, 17, 19].map((n) => ({ n, corte: temporada - n, ok: nacimiento >= temporada - n }));
    const primera = subs.find((s) => s.ok) ?? null;
    return { edad, subs, primera };
  }, [temporada, nacimiento]);

  const valido = nacimiento > 1990 && nacimiento <= temporada;

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <NumberField label="Año de nacimiento del jugador" value={nacimiento} onChange={setNacimiento} />
        <NumberField label="Año de la temporada" value={temporada} onChange={setTemporada} hint="El corte es el 1 de enero. Cada año cambia: revisa el reglamento de tu torneo." />
      </div>
      <div className="space-y-3">
        {!valido ? (
          <p className="text-sm text-muted-foreground">Escribe un año de nacimiento válido.</p>
        ) : (
          <>
            <div className="rounded-xl bg-muted/40 p-4 text-sm">
              <Row label="Edad que cumple en la temporada" value={`${r.edad} años`} />
              <Row label="Grupo por año en tu escuela" value={`Categoría ${nacimiento}`} />
              <Row label="Categoría más baja en la que puede jugar" value={r.primera ? `Sub-${r.primera.n}` : "Mayor de Sub-19"} strong />
            </div>
            <ul className="text-sm text-muted-foreground space-y-1">
              {r.subs.map((s) => (
                <li key={s.n}>
                  Sub-{s.n}: {s.ok ? "puede jugar" : "no puede"} (nacidos desde {s.corte})
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Aplica el corte del Campeonato Nacional Interclubes de la Difútbol (año de la temporada menos N). Las ligas, los Juegos Intercolegiados y los torneos privados publican sus propios cortes.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

