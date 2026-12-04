/**
 * Configuración de la batería de pruebas (F5, spec §10 F5). Ruta prevista:
 * `/pruebas/configuracion`.
 *
 * Cualquier club arma su batería SIN migraciones: encender el módulo, crear desde
 * una plantilla SportMaps o desde cero, editar pruebas (tipo de cálculo, datos,
 * posiciones, instructivo), cortes y fórmula del físico, baremo pegado desde Excel,
 * categorías por temporada, metodólogos y jornadas.
 *
 * Quién: el admin de la escuela edita todo. El metodólogo ve todo en solo lectura,
 * salvo las jornadas (abre, cierra y reabre). El resto no entra. La base valida todo
 * ADENTRO de cada RPC; aquí solo se ocultan los controles que no le tocan a cada uno.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import { mensajeDeError } from '@/lib/bateria/configuracion';
import { nombreDeporte } from './configuracionModel';
import { EditorPruebas } from './EditorPruebas';
import { SeccionBaremo } from './SeccionBaremo';
import { SeccionBaterias } from './SeccionBaterias';
import { SeccionCalificacion } from './SeccionCalificacion';
import { SeccionCategorias } from './SeccionCategorias';
import { SeccionJornadas } from './SeccionJornadas';
import { SeccionMetodologos } from './SeccionMetodologos';
import { SeccionModulo } from './SeccionModulo';
import { useConfiguracion, useDetalleBateria } from './useConfiguracion';

type Pestana = 'baterias' | 'pruebas' | 'calificacion' | 'baremo' | 'categorias' | 'metodologos' | 'jornadas';

export default function ConfiguracionBateriaPage() {
  const navigate = useNavigate();
  const { schoolId, schoolName } = useSchoolContext();
  const { rol, habilitada, baterias, recargar } = useConfiguracion(schoolId);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [pestana, setPestana] = useState<Pestana>('baterias');

  const lista = useMemo(() => baterias.data ?? [], [baterias.data]);
  useEffect(() => {
    if (!lista.length) return;
    if (!seleccion || !lista.some((b) => b.id === seleccion)) setSeleccion((lista.find((b) => b.estado === 'activa') ?? lista[0]).id);
  }, [lista, seleccion]);
  const bateria = lista.find((b) => b.id === seleccion) ?? null;
  const detalle = useDetalleBateria(schoolId, bateria);

  const esAdmin = rol.data === 'admin';
  const puedeGestionar = esAdmin || rol.data === 'metodologo';
  const soloLectura = !esAdmin;

  const cabecera = (
    <header className="space-y-1">
      <Button variant="ghost" size="sm" className="-ml-2 gap-1" onClick={() => navigate(-1)}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver
      </Button>
      <h1 className="text-2xl font-bold">Configuración de pruebas</h1>
      <p className="text-sm text-muted-foreground">
        {schoolName ? `${schoolName} · ` : ''}Arma la batería de pruebas técnicas y físicas de tu escuela.
      </p>
    </header>
  );

  if (!schoolId) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4 p-4">
        {cabecera}
        <EmptyNote><p>Elige una escuela para configurar sus pruebas.</p></EmptyNote>
      </div>
    );
  }
  if (rol.isLoading) {
    return <div className="mx-auto w-full max-w-6xl space-y-4 p-4">{cabecera}<SectionSkeleton label="Cargando" /></div>;
  }
  if (!puedeGestionar) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4 p-4">
        {cabecera}
        <EmptyNote>
          <p className="font-medium text-foreground">Esta pantalla es del administrador de la escuela.</p>
          <p className="mt-1">El metodólogo la ve en solo lectura y abre las jornadas.</p>
        </EmptyNote>
      </div>
    );
  }

  const cargandoDetalle = detalle.pruebas.isLoading || detalle.baremos.isLoading;
  const errorDetalle = detalle.pruebas.error ?? detalle.baremos.error;
  const sinBateria = (
    <EmptyNote><p>Elige o crea una batería en «Mis baterías».</p></EmptyNote>
  );
  const conDetalle = (contenido: () => ReactNode) => {
    if (!bateria) return sinBateria;
    if (cargandoDetalle) return <SectionSkeleton label="Cargando la batería" />;
    if (errorDetalle) return <InlineError message={mensajeDeError(errorDetalle)} onRetry={() => void recargar()} />;
    return contenido();
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 pb-nav-safe">
      {cabecera}

      <SeccionModulo
        schoolId={schoolId}
        habilitada={habilitada.data ?? null}
        esAdmin={esAdmin}
        onCambio={() => void recargar()}
      />

      {bateria && pestana !== 'baterias' && pestana !== 'metodologos' && pestana !== 'jornadas' && (
        <p className="text-sm">
          <span className="text-muted-foreground">Batería: </span>
          <span className="font-medium">{bateria.nombre}</span>
          <span className="text-muted-foreground"> · {nombreDeporte(bateria.sport_key)} · versión {bateria.version}</span>
        </p>
      )}

      <Tabs value={pestana} onValueChange={(v) => setPestana(v as Pestana)}>
        <div className="-mx-4 overflow-x-auto px-4">
          <TabsList className="w-max">
            <TabsTrigger value="baterias">Mis baterías</TabsTrigger>
            <TabsTrigger value="pruebas">Pruebas</TabsTrigger>
            <TabsTrigger value="calificacion">Calificación</TabsTrigger>
            <TabsTrigger value="baremo">Baremo</TabsTrigger>
            <TabsTrigger value="categorias">Categorías</TabsTrigger>
            {esAdmin && <TabsTrigger value="metodologos">Metodólogos</TabsTrigger>}
            <TabsTrigger value="jornadas">Jornadas</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="baterias" className="mt-4">
          {baterias.isLoading ? <SectionSkeleton label="Cargando baterías" />
            : baterias.isError ? <InlineError message={mensajeDeError(baterias.error)} onRetry={() => void baterias.refetch()} />
              : (
                <SeccionBaterias
                  schoolId={schoolId}
                  baterias={lista}
                  seleccionada={seleccion}
                  onSeleccionar={(id) => { setSeleccion(id); setPestana('pruebas'); }}
                  esAdmin={esAdmin}
                  onCambio={() => void recargar()}
                />
              )}
        </TabsContent>

        <TabsContent value="pruebas" className="mt-4">
          {conDetalle(() => (
            <EditorPruebas
              schoolId={schoolId}
              bateria={bateria!}
              pruebas={detalle.pruebas.data ?? []}
              posiciones={detalle.posiciones.data ?? []}
              conResultados={detalle.conResultados.data === true}
              soloLectura={soloLectura}
              onGuardado={() => void recargar()}
            />
          ))}
        </TabsContent>

        <TabsContent value="calificacion" className="mt-4">
          {conDetalle(() => (
            <SeccionCalificacion bateria={bateria!} soloLectura={soloLectura} onGuardado={() => void recargar()} />
          ))}
        </TabsContent>

        <TabsContent value="baremo" className="mt-4">
          {conDetalle(() => (
            <SeccionBaremo
              bateria={bateria!}
              pruebas={detalle.pruebas.data ?? []}
              baremos={detalle.baremos.data ?? []}
              soloLectura={soloLectura}
              onGuardado={() => void recargar()}
            />
          ))}
        </TabsContent>

        <TabsContent value="categorias" className="mt-4">
          {bateria
            ? <SeccionCategorias schoolId={schoolId} sportKey={bateria.sport_key} soloLectura={soloLectura} />
            : sinBateria}
        </TabsContent>

        {esAdmin && (
          <TabsContent value="metodologos" className="mt-4">
            <SeccionMetodologos schoolId={schoolId} esAdmin={esAdmin} />
          </TabsContent>
        )}

        <TabsContent value="jornadas" className="mt-4">
          <SeccionJornadas schoolId={schoolId} baterias={lista} puedeGestionar={puedeGestionar} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
