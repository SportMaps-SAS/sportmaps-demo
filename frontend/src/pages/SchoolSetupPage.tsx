import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Building2, Loader2, ArrowRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { getUserFriendlyError } from '@/lib/error-translator';
import { SCHOOL_TYPE_OPTIONS, isSchoolTypeValue } from '@/lib/schoolTypes';
import { SportPicker } from '@/components/onboarding/SportPicker';

// Mensajes que crear_mi_escuela lanza en español (20261213102103): se muestran tal cual.
const MENSAJES_RPC = [
  'Ya tienes una academia registrada',
  'Escribe el nombre de tu academia',
  'Elige el tipo de organización',
  'El nombre del deporte es muy largo',
  'Tu cuenta no es de escuela',
  'Inicia sesión para registrar tu academia',
];

/**
 * «Registra tu Academia»: adonde llega quien eligió el rol Escuela después de
 * entrar con Google (o un dueño cuya escuela no se creó al registrarse). Pide
 * los mismos datos que /register: nombre, tipo de organización y deporte.
 */
export default function SchoolSetupPage() {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [schoolName, setSchoolName] = useState('');
  const [schoolType, setSchoolType] = useState('');
  const [sport, setSport] = useState('');
  const [errores, setErrores] = useState<{ nombre?: string; tipo?: string; deporte?: string }>({});

  const handleCreateSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const faltan = {
      nombre: schoolName.trim().length < 2 ? 'Escribe el nombre de tu academia' : undefined,
      tipo: !isSchoolTypeValue(schoolType) ? 'Elige el tipo de organización' : undefined,
      deporte: !sport ? 'El deporte es requerido para academias' : undefined,
    };
    setErrores(faltan);
    if (faltan.nombre || faltan.tipo || faltan.deporte) return;

    setIsLoading(true);
    try {
      // Una sola llamada: la RPC crea la escuela y sus triggers crean, en la misma
      // transacción, la sede principal, los ajustes, la membresía de dueño y la
      // prueba gratis. Antes el navegador hacía un INSERT y un UPSERT sueltos.
      const { error } = await (supabase.rpc as any)('crear_mi_escuela', {
        p_nombre: schoolName.trim(),
        p_tipo: schoolType,
        p_deporte: sport,
      });
      if (error) throw error;

      toast({
        title: '¡Academia registrada!',
        description: 'Ahora puedes comenzar a configurar tu academia.',
      });

      // Recarga completa para que el contexto de escuela tome la membresía nueva.
      window.location.href = '/dashboard';
    } catch (error: any) {
      console.error('Error creating school:', error);
      const propio = MENSAJES_RPC.find((m) => String(error?.message ?? '').includes(m));
      toast({
        title: 'Error al crear la academia',
        description: propio ?? getUserFriendlyError(error),
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (profile?.role !== 'school') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p>No tienes permisos para acceder a esta página.</p>
        <Button onClick={() => window.location.href = '/dashboard'}>Ir al Dashboard</Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4 font-poppins">
      <Card className="w-full max-w-md shadow-xl border-t-8 border-[#248223]">
        <CardHeader className="text-center">
          <div className="bg-[#248223]/10 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
            <Building2 className="w-8 h-8 text-[#248223]" />
          </div>
          <CardTitle className="text-2xl font-bold">Registra tu Academia</CardTitle>
          <CardDescription>
            Parece que aún no tienes una academia vinculada. Vamos a crear la primera.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateSchool} className="space-y-6" noValidate>
            <div className="space-y-2">
              <Label htmlFor="schoolName">Nombre de la Academia</Label>
              <Input
                id="schoolName"
                placeholder="Ej: Spirit All Stars Bogotá"
                value={schoolName}
                onChange={(e) => setSchoolName(e.target.value)}
                aria-invalid={!!errores.nombre}
              />
              {errores.nombre && <p className="text-sm text-destructive">{errores.nombre}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="schoolType">Tipo de organización</Label>
              <Select value={schoolType} onValueChange={setSchoolType}>
                <SelectTrigger id="schoolType" aria-invalid={!!errores.tipo}>
                  <SelectValue placeholder="Selecciona el tipo" />
                </SelectTrigger>
                <SelectContent>
                  {SCHOOL_TYPE_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errores.tipo && <p className="text-sm text-destructive">{errores.tipo}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="schoolSport">Deporte principal</Label>
              <SportPicker id="schoolSport" value={sport} onChange={setSport} invalid={!!errores.deporte} />
              {errores.deporte
                ? <p className="text-sm text-destructive">{errores.deporte}</p>
                : <p className="text-xs text-muted-foreground">Lo usaremos para crear tu primer equipo.</p>}
            </div>

            <Button type="submit" className="w-full bg-[#248223] hover:bg-[#1a5d19]" disabled={isLoading}>
              {isLoading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creando academia...
                </>
              ) : (
                <>
                  Continuar al Dashboard
                  <ArrowRight className="ml-2 h-4 w-4" />
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
