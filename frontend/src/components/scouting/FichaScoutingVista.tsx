/**
 * La hoja de scouting (snapshot) con el estilo de la ficha de la app. La usan la vista previa del
 * acudiente y la página pública. Tolerante: cada bloque se pinta solo si el snapshot lo trae.
 * Menores de 10 (`progreso.media_oculta`): palabras, nunca el número. Sin ranking entre pares.
 */
import { cn } from '@/lib/utils';
import { Pill, Section, type Tone } from '@/components/parent/v2/hijos/parts';
import type { SnapshotScouting } from '@/lib/scouting/scoutingApi';

const TONO_BANDA: Record<string, Tone> = { Inicial: 'neutral', 'En proceso': 'info', Logrado: 'good', Destacado: 'good' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLarga = (iso: string) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

export function FichaScoutingVista({ snapshot: s, className }: { snapshot: SnapshotScouting; className?: string }) {
  const d = s.deportista;
  const pr = s.progreso;
  const soloPalabras = !!pr?.media_oculta;
  const atributos = (pr?.atributos ?? []).filter((a) => a.nombre);
  const pos = s.posicion;
  const perfil = pos?.perfil ?? null;
  const textosPerfil = perfil
    ? ([['Lo que aporta', perfil.aporta], ['Qué mirar', perfil.mirar], ['Disponibilidad', perfil.disponibilidad], ['Situación deportiva', perfil.situacion]] as const)
      .filter(([, t]) => !!t)
    : [];
  const stats = (pos?.estadisticas ?? []).filter((e) => e.valor !== null);
  const f = s.fisico;
  const medidas = f?.medidas
    ? [f.medidas.estatura_cm != null ? `${f.medidas.estatura_cm} cm` : null, f.medidas.peso_kg != null ? `${f.medidas.peso_kg} kg` : null].filter(Boolean)
    : [];
  const c = s.contacto;
  const hayContacto = !!c && !!(c.nombre || c.correo || c.telefono);
  const nac = d?.nacimiento ? `${MESES[d.nacimiento.mes - 1] ?? ''} de ${d.nacimiento.anio}`.trim() : null;
  const esMenor = d?.edad != null && d.edad < 18;

  return (
    <div className={cn('space-y-4', className)}>
      <Section>
        <div className="flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">
              Ficha de scouting{s.club?.nombre ? ` · ${s.club.nombre}` : ''}
            </p>
            <h2 className="text-lg font-semibold">{d?.nombre ?? 'Deportista'}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {[d?.categoria, d?.deporte, d?.edad != null ? `${d.edad} años` : null, nac ? `nació en ${nac}` : null,
                pos?.posicion ? `${pos.posicion.sigla} · ${pos.posicion.nombre}` : null, pos?.lado_habil ? `hábil: ${pos.lado_habil}` : null]
                .filter(Boolean).join(' · ')}
            </p>
            {s.periodo?.nombre && <p className="text-xs text-muted-foreground">Periodo: {s.periodo.nombre}</p>}
            {esMenor && <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">Es menor de edad: no lo contactes directamente, escribe al club.</p>}
          </div>
          {pr?.media && !soloPalabras ? (
            <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-full bg-primary text-primary-foreground" aria-label={`Media ${pr.media.valor}`}>
              <span className="text-2xl font-bold leading-none">{pr.media.valor}</span>
              <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider">Media</span>
            </div>
          ) : pr?.media?.banda ? (
            <Pill tone={TONO_BANDA[pr.media.banda] ?? 'neutral'}>{pr.media.banda}</Pill>
          ) : null}
        </div>
      </Section>

      {atributos.length > 0 && (
        <Section title="Atributos">
          <ul className="space-y-3 px-4 pb-4 pt-2">
            {atributos.map((a) => {
              const mostrarNumero = !soloPalabras && a.puntaje !== null;
              return (
                <li key={a.attr_key ?? a.nombre}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{a.nombre}</span>
                    <span className="flex items-center gap-2">
                      {a.puntaje === null && !a.banda ? <span className="text-xs text-muted-foreground">Sin evaluar</span> : (
                        <>
                          {mostrarNumero && <span className="text-sm font-semibold tabular-nums">{a.puntaje}</span>}
                          {a.banda && <Pill tone={TONO_BANDA[a.banda] ?? 'neutral'}>{a.banda}</Pill>}
                        </>
                      )}
                    </span>
                  </div>
                  {mostrarNumero && a.puntaje !== null && (
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${a.nombre}: ${a.puntaje}`}>
                      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, a.puntaje))}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {pos && (perfil?.posicion_secundaria || textosPerfil.length > 0 || stats.length > 0) && (
        <Section title="Posición y perfil">
          <div className="space-y-3 px-4 pb-4 pt-2 text-sm">
            {perfil?.posicion_secundaria && (
              <p><span className="text-xs font-semibold uppercase tracking-wide text-primary">Posición secundaria</span><br />{perfil.posicion_secundaria}</p>
            )}
            {textosPerfil.map(([k, t]) => (
              <div key={k}>
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">{k}</p>
                <p className="mt-0.5 whitespace-pre-line">{t}</p>
              </div>
            ))}
            {stats.length > 0 && (
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {stats.map((e) => (
                  <div key={e.key ?? e.nombre} className="rounded-xl border p-3">
                    <dt className="text-xs text-muted-foreground">{e.nombre}</dt>
                    <dd className="mt-0.5 text-xl font-semibold text-primary">{e.valor?.toLocaleString('es-CO')}{e.unidad ? ` ${e.unidad}` : ''}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </Section>
      )}

      {f && (medidas.length > 0 || (f.pruebas?.length ?? 0) > 0) && (
        <Section title="Condición física">
          {medidas.length > 0 && <p className="px-4 pt-2 text-sm text-muted-foreground">{medidas.join(' · ')}</p>}
          {(f.pruebas?.length ?? 0) > 0 && (
            <ul className="divide-y">
              {f.pruebas?.map((p) => (
                <li key={p.metric_key ?? p.nombre} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-sm">{p.nombre}</span>
                  <span className="text-sm font-semibold tabular-nums">{p.valor.toLocaleString('es-CO')}{p.unidad ? ` ${p.unidad}` : ''}</span>
                  {p.nivel && <Pill tone="neutral">{p.nivel}</Pill>}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {s.video && s.video.length > 0 && (
        <Section title="Video">
          <ul className="divide-y">
            {s.video.map((v) => (
              <li key={`${v.titulo}-${v.duracion}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{v.titulo}</span>
                <span className="text-xs text-muted-foreground">{v.duracion}</span>
              </li>
            ))}
          </ul>
          <p className="px-4 pb-3 text-xs text-muted-foreground">Pide los clips al club.</p>
        </Section>
      )}

      {hayContacto && c && (
        <Section title="Contacto del club">
          <p className="px-4 pb-4 pt-2 text-sm">
            {[c.nombre, c.cargo].filter(Boolean).join(' · ')}
            {c.correo && <><br />{c.correo}</>}
            {c.telefono && <><br />{c.telefono}</>}
          </p>
        </Section>
      )}

      {(s.firmas?.length ?? 0) > 0 && (
        <p className="text-xs text-muted-foreground">
          Evaluación firmada por {s.firmas?.map((x) => `${x.nombre} (${x.cargo})`).join(', ')}{s.firmada_en ? ` el ${fechaLarga(s.firmada_en)}` : ''}.
        </p>
      )}
      {s.generado_en && <p className="text-xs text-muted-foreground">Información con fecha de corte {fechaLarga(s.generado_en)}.</p>}
    </div>
  );
}
