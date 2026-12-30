/**
 * /scouting/:token — página pública (sin sesión, sin menú) donde un ojeador abre la ficha que una
 * familia compartió. Paso 1: se identifica y acepta las condiciones. Paso 2: ve la hoja y descarga el PDF.
 * Cualquier fallo se ve igual («no existe o ya no está disponible»): nunca se distingue vencido de revocado.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FichaScoutingVista } from '@/components/scouting/FichaScoutingVista';
import {
  scoutingPublicoApi, TEXTO_ENLACE_PUBLICO_NO_DISPONIBLE, urlPdfPublico, type EntradaPublica,
} from '@/lib/scouting/scoutingApi';

export default function ScoutingPublico() {
  const { token = '' } = useParams<{ token: string }>();
  const [nombre, setNombre] = useState('');
  const [organizacion, setOrganizacion] = useState('');
  const [email, setEmail] = useState('');
  const [acepto, setAcepto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [noDisponible, setNoDisponible] = useState(false);
  const [datos, setDatos] = useState<EntradaPublica | null>(null);

  // Nadie debe encontrar esta página en un buscador.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex,nofollow';
    document.head.appendChild(meta);
    const anterior = document.title;
    document.title = 'Ficha de scouting';
    return () => { meta.remove(); document.title = anterior; };
  }, []);

  const entrar = async (e: FormEvent) => {
    e.preventDefault();
    if (!acepto || enviando) return;
    setEnviando(true);
    try {
      const r = await scoutingPublicoApi.entrar(token, {
        nombre: nombre.trim(), organizacion: organizacion.trim(), ...(email.trim() ? { email: email.trim() } : {}),
      });
      setDatos(r);
    } catch {
      setNoDisponible(true);
    } finally {
      setEnviando(false);
    }
  };

  const contenedor = 'mx-auto w-full max-w-2xl px-4 py-6';

  if (noDisponible) {
    return (
      <main className={contenedor}>
        <p role="alert" className="rounded-2xl border p-6 text-center text-sm">{TEXTO_ENLACE_PUBLICO_NO_DISPONIBLE}</p>
      </main>
    );
  }

  if (datos) {
    return (
      <main className={`${contenedor} space-y-4`}>
        <header className="flex items-center gap-3">
          {datos.club.logo_url && <img src={datos.club.logo_url} alt="" className="h-10 w-10 rounded-full object-cover" />}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{datos.club.nombre}</p>
            <p className="text-xs text-muted-foreground">Disponible hasta el {new Date(datos.expira_en).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>
          <Button asChild size="sm" className="gap-2">
            <a href={urlPdfPublico(datos.pdf_url, nombre.trim())} target="_blank" rel="noopener noreferrer">
              <Download className="h-4 w-4" aria-hidden="true" /> Descargar PDF
            </a>
          </Button>
        </header>
        <FichaScoutingVista snapshot={{ ...datos.snapshot, club: datos.snapshot.club ?? datos.club }} />
        <p className="text-xs text-muted-foreground">Uso solo para evaluación deportiva. No la redistribuyas. Tu apertura y tus descargas quedan registradas.</p>
      </main>
    );
  }

  return (
    <main className={contenedor}>
      <form onSubmit={entrar} className="space-y-4 rounded-2xl border p-5" aria-label="Identifícate para ver la ficha">
        <div>
          <h1 className="text-lg font-semibold">Ficha de scouting</h1>
          <p className="mt-1 text-sm text-muted-foreground">Una familia compartió esta ficha contigo. Antes de verla, dinos quién eres.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sc-nombre">Tu nombre</Label>
          <Input id="sc-nombre" value={nombre} maxLength={120} minLength={2} required autoComplete="name" onChange={(e) => setNombre(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sc-org">Organización</Label>
          <Input id="sc-org" value={organizacion} maxLength={120} minLength={2} required autoComplete="organization" onChange={(e) => setOrganizacion(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sc-email">Correo (opcional)</Label>
          <Input id="sc-email" type="email" value={email} maxLength={160} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="flex items-start gap-2">
          <Checkbox id="sc-acepto" checked={acepto} onCheckedChange={(v) => setAcepto(v === true)} />
          <Label htmlFor="sc-acepto" className="text-sm font-normal leading-snug">
            Acepto las condiciones de uso: usaré esta información solo para evaluación deportiva, no la redistribuiré
            y sé que mi apertura y mis descargas quedan registradas.
          </Label>
        </div>
        <Button type="submit" className="w-full gap-2" disabled={!acepto || nombre.trim().length < 2 || organizacion.trim().length < 2 || enviando}>
          {enviando && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Ver la ficha
        </Button>
      </form>
    </main>
  );
}
