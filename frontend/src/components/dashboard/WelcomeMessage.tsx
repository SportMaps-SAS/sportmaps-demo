import { useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { UserRole } from '@/types/dashboard';
import { useAuth } from '@/contexts/AuthContext';
import {
  Trophy, Users, GraduationCap, HeartPulse,
  ShoppingBag, Shield, Dumbbell, Megaphone
} from 'lucide-react';

interface WelcomeMessageProps {
  role: UserRole;
  userName?: string;
}

const welcomeConfig: Record<UserRole, {
  title: string;
  message: string;
  icon: React.ElementType;
  gradient: string;
}> = {
  athlete: {
    title: '¡Bienvenido, Atleta!',
    message: 'Entrena con propósito. Rastrea tu progreso y alcanza tus metas deportivas.',
    icon: Dumbbell,
    gradient: 'from-primary/20 to-accent/10',
  },
  parent: {
    title: '¡Hola, Padre de Familia!',
    message: 'Sigue de cerca el crecimiento deportivo de tus hijos y mantente al día con sus logros.',
    icon: Users,
    gradient: 'from-primary/20 to-primary/5',
  },
  coach: {
    title: '¡Bienvenido, Entrenador!',
    message: 'Gestiona tus equipos, planifica entrenamientos y lleva a tus atletas al siguiente nivel.',
    icon: Trophy,
    gradient: 'from-accent/20 to-primary/10',
  },
  school: {
    title: '¡Bienvenido, Administrador!',
    message: 'Administra tus programas y atletas certificados. Tu escuela deportiva en un solo lugar.',
    icon: GraduationCap,
    gradient: 'from-primary/20 to-accent/5',
  },
  wellness_professional: {
    title: '¡Bienvenido, Profesional!',
    message: 'Cuida la salud de los atletas. Gestiona evaluaciones y seguimientos médicos.',
    icon: HeartPulse,
    gradient: 'from-red-500/10 to-primary/10',
  },
  store_owner: {
    title: '¡Bienvenido, Comerciante!',
    message: 'Gestiona tu inventario y ventas en tiempo real. Tu tienda deportiva conectada.',
    icon: ShoppingBag,
    gradient: 'from-accent/20 to-accent/5',
  },
  admin: {
    title: '¡Bienvenido, Administrador!',
    message: 'Supervisa toda la plataforma SportMaps. Control total del ecosistema.',
    icon: Shield,
    gradient: 'from-primary/20 to-destructive/10',
  },
  // Faltaban cinco de los doce roles de UserRole. No reventaba —hay respaldo a
  // `welcomeConfig.athlete`— pero un administrador de escuela, que es de los
  // roles más comunes, veía el saludo de atleta.
  school_admin: {
    title: '¡Bienvenido!',
    message: 'Administra tu escuela: atletas, equipos, cobros y reportes en un solo lugar.',
    icon: GraduationCap,
    gradient: 'from-primary/20 to-primary/5',
  },
  super_admin: {
    title: '¡Bienvenido, Super Admin!',
    message: 'Control total de la plataforma: escuelas, planes, seguridad y soporte.',
    icon: Shield,
    gradient: 'from-primary/20 to-destructive/10',
  },
  organizer: {
    title: '¡Bienvenido, Organizador!',
    message: 'Crea y gestiona tus torneos, inscripciones y delegaciones.',
    icon: Trophy,
    gradient: 'from-accent/20 to-primary/10',
  },
  reporter: {
    title: '¡Bienvenido!',
    message: 'Consulta los reportes y estadísticas que te compartieron.',
    icon: Trophy,
    gradient: 'from-primary/20 to-accent/10',
  },
  accountant: {
    title: '¡Bienvenido!',
    message: 'Consulta la contabilidad de la escuela: libro de caja, nómina, proveedores y estado de resultados.',
    icon: Shield,
    gradient: 'from-primary/20 to-accent/10',
  },
  community_manager: {
    title: '¡Hola!',
    message: 'Atiende las conversaciones de WhatsApp, arma campañas y publica anuncios para las familias.',
    icon: Megaphone,
    gradient: 'from-primary/20 to-accent/10',
  },
  personal_trainer: {
    title: '¡Bienvenido, Entrenador Personal!',
    message: 'Gestiona tus clientes, rutinas y sesiones desde un solo panel.',
    icon: Dumbbell,
    gradient: 'from-primary/20 to-accent/10',
  },
};

export function WelcomeMessage({ role, userName }: WelcomeMessageProps) {
  const { profile, updateProfile } = useAuth();
  const config = welcomeConfig[role] || welcomeConfig.athlete;
  const Icon = config.icon;

  // Se ve una sola vez: al montarse (ya visible) queda marcada en
  // profiles.preferences para que no vuelva a aparecer en próximas visitas.
  // Merge sobre `preferences` completo — es el mismo jsonb que usa
  // dashboard_quick_actions, sobrescribirlo entero lo borraría.
  const alreadySeen = !!profile?.preferences?.dashboard_welcome_seen;

  useEffect(() => {
    if (alreadySeen || !profile) return;
    updateProfile(
      { preferences: { ...profile.preferences, dashboard_welcome_seen: true } },
      { silent: true }
    ).catch(() => {
      // No bloquea el render: si falla, el peor caso es que se vuelva a ver.
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alreadySeen, profile?.id]);

  if (alreadySeen) return null;

  return (
    <Card className={`bg-gradient-to-br ${config.gradient} border-primary/20 mb-6`}>
      <CardContent className="pt-6">
        <div className="flex items-start gap-4">
          <div className="p-3 rounded-xl bg-primary/10">
            <Icon className="h-8 w-8 text-primary" />
          </div>
          <div className="flex-1">
            <h2 className="text-xl font-bold font-poppins text-foreground">
              {userName ? `${config.title.split(',')[0]}, ${userName}!` : config.title}
            </h2>
            <p className="text-muted-foreground mt-1 font-poppins">
              {config.message}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
