/**
 * Bloques de la familia para colgar de las pantallas existentes (un solo punto de enganche cada uno):
 *  - `BloqueFamiliaHijo`: ficha de un hijo (Hijos V2).
 *  - `BloqueFamiliaAdulto`: «Mis inscripciones» del deportista adulto.
 * Cada uno junta «plan» (pausa / retiro / reactivación) y «soportes del deportista».
 */
import { PlanDelDeportista, type InscripcionPlan } from './plan/PlanDelDeportista';
import { SoportesDelDeportista } from './soportes/SoportesDelDeportista';
import { ElegirDorsal } from '@/components/dorsales/ElegirDorsal';
import { DorsalDeAdulto } from '@/components/dorsales/DorsalDeAdulto';

interface HijoLike {
    id: string;
    full_name: string;
    school_id?: unknown;
    enrollments?: Array<{
        id: string;
        status: string | null;
        team_id?: string | null;
        teams?: { name: string | null } | null;
        offering_plans?: { name: string | null } | null;
    }> | null;
    team_id?: string | null;
}

/** Un botón de dorsal por grupo del hijo. Se oculta solo si el grupo no tiene numeración. */
function DorsalesDelHijo({ hijo }: { hijo: HijoLike }) {
    const grupos = new Map<string, string | null>();
    if (hijo.team_id) grupos.set(hijo.team_id, null);
    for (const e of hijo.enrollments ?? []) {
        if (e.team_id && e.status === 'active') grupos.set(e.team_id, e.teams?.name ?? null);
    }
    if (grupos.size === 0) return null;
    return (
        <div className="flex flex-wrap gap-2">
            {[...grupos].map(([teamId, nombre]) => (
                <ElegirDorsal key={teamId} teamId={teamId} kind="child" athleteId={hijo.id} nombre={hijo.full_name} grupo={nombre} />
            ))}
        </div>
    );
}

export function BloqueFamiliaHijo({ hijo }: { hijo: HijoLike }) {
    const inscripciones: InscripcionPlan[] = (hijo.enrollments ?? []).map((e) => ({
        id: e.id,
        status: e.status,
        etiqueta: e.teams?.name ?? e.offering_plans?.name ?? undefined,
    }));
    const schoolId = typeof hijo.school_id === 'string' ? hijo.school_id : null;
    return (
        <div className="space-y-3">
            <DorsalesDelHijo hijo={hijo} />
            <PlanDelDeportista nombre={hijo.full_name} inscripciones={inscripciones} />
            <SoportesDelDeportista schoolId={schoolId} tipoSujeto="child" sujetoId={hijo.id} nombre={hijo.full_name} />
        </div>
    );
}

interface InscripcionAdulto {
    id: string;
    status: string;
    school_id: string | null;
    team_id?: string | null;
    team?: { name: string } | null;
    offering_plan?: { name: string } | null;
}

export function BloqueFamiliaAdulto({ usuarioId, nombre, inscripciones }: {
    usuarioId: string | null | undefined;
    nombre: string;
    inscripciones: InscripcionAdulto[];
}) {
    const planes: InscripcionPlan[] = inscripciones.map((e) => ({
        id: e.id,
        status: e.status,
        etiqueta: e.team?.name ?? e.offering_plan?.name ?? undefined,
    }));
    const escuelas = [...new Set(inscripciones.map((e) => e.school_id).filter((s): s is string => !!s))];
    const grupos = new Map<string, { schoolId: string; nombre: string | null }>();
    for (const e of inscripciones) {
        if (e.team_id && e.school_id && e.status === 'active') grupos.set(e.team_id, { schoolId: e.school_id, nombre: e.team?.name ?? null });
    }
    return (
        <div className="space-y-3">
            {usuarioId && grupos.size > 0 && (
                <div className="flex flex-wrap gap-2">
                    {[...grupos].map(([teamId, g]) => (
                        <DorsalDeAdulto key={teamId} schoolId={g.schoolId} profileId={usuarioId} teamId={teamId} nombre={nombre} grupo={g.nombre} className="min-h-touch" />
                    ))}
                </div>
            )}
            <PlanDelDeportista nombre={nombre} inscripciones={planes} />
            {escuelas.map((id) => (
                <SoportesDelDeportista key={id} schoolId={id} tipoSujeto="profile" sujetoId={usuarioId} nombre={nombre} />
            ))}
        </div>
    );
}
