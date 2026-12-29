import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Calculator, ExternalLink, Search } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { CATEGORIAS_HERRAMIENTAS, HERRAMIENTAS, getHerramienta } from '@/features/herramientas/herramientas';
import { TOOL_WIDGETS } from '@/features/herramientas/toolsRegistry';

/**
 * Herramientas: las mismas calculadoras gratuitas de sportmaps.co/herramientas,
 * dentro de la app. Todo corre en el navegador: no lee ni escribe en la base.
 */
export default function HerramientasPage() {
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const [q, setQ] = useState('');

  const filtradas = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return HERRAMIENTAS;
    return HERRAMIENTAS.filter((h) => `${h.titulo} ${h.deporte} ${h.descripcion}`.toLowerCase().includes(t));
  }, [q]);

  const herramienta = getHerramienta(slug);
  const Widget = herramienta ? TOOL_WIDGETS[herramienta.slug] : undefined;

  if (slug) {
    if (!herramienta || !Widget) {
      return (
        <div className="p-4 md:p-6 max-w-3xl mx-auto space-y-3">
          <p className="text-muted-foreground">No encontramos esa herramienta.</p>
          <Link to="/herramientas" className="text-primary underline">Ver todas las herramientas</Link>
        </div>
      );
    }
    return (
      <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-4">
        <button type="button" onClick={() => navigate('/herramientas')} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Herramientas
        </button>
        <Card>
          <CardHeader>
            <Badge variant="secondary" className="w-fit">{herramienta.categoria}</Badge>
            <CardTitle className="text-xl">{herramienta.titulo}</CardTitle>
            <CardDescription>{herramienta.intro}</CardDescription>
          </CardHeader>
          <CardContent>
            <Widget />
          </CardContent>
        </Card>
        {herramienta.faq.length > 0 && (
          <Card>
            <CardHeader><CardTitle className="text-base">Preguntas frecuentes</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {herramienta.faq.map(([p, r]) => (
                <details key={p} className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm font-medium">{p}</summary>
                  <p className="mt-2 text-sm text-muted-foreground">{r}</p>
                </details>
              ))}
            </CardContent>
          </Card>
        )}
        {herramienta.blog && (
          <a href={`https://sportmaps.co/blog/${herramienta.blog}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
            Leer la guía completa <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Calculator className="w-6 h-6" /> Herramientas</h1>
        <p className="text-sm text-muted-foreground mt-1">Calculadoras para planificar, evaluar y costear tu escuela o tu trabajo como entrenador. No guardan datos: lo que escribes se queda en tu pantalla.</p>
      </div>
      <div className="relative max-w-sm">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar: mesociclo, 1RM, natación…" className="pl-9" aria-label="Buscar herramienta" />
      </div>
      {filtradas.length === 0 && <p className="text-sm text-muted-foreground">No hay herramientas que coincidan con tu búsqueda.</p>}
      {CATEGORIAS_HERRAMIENTAS.map((cat) => {
        const items = filtradas.filter((h) => h.categoria === cat);
        if (items.length === 0) return null;
        return (
          <section key={cat} className="space-y-3">
            <h2 className="text-lg font-semibold">{cat}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((h) => (
                <Link key={h.slug} to={`/herramientas/${h.slug}`} className="block rounded-xl border bg-card p-4 hover:border-primary/50 hover:shadow-sm transition">
                  <p className="font-medium">{h.titulo}</p>
                  <p className="text-xs text-muted-foreground mt-1">{h.deporte}</p>
                  <p className="text-sm text-muted-foreground mt-2 line-clamp-3">{h.descripcion}</p>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
