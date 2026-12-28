import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Loader2, AlertCircle, MapPin, ArrowRight, ShieldCheck, LogIn, UserPlus, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GoogleSignInButton, AuthDivider } from '@/components/auth/GoogleSignInButton';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { useTurnstile } from '@/components/auth/TurnstileCaptcha';

type LandingData = {
  found: boolean;
  reason?: 'not_found' | 'expired';
  qr_id?: string;
  slug?: string;
  name?: string;
  intro_text?: string | null;
  cta_text?: string;
  accept_payments?: boolean;
  require_first_payment?: boolean;
  target_type?: 'open' | 'team' | 'branch' | 'plan';
  target?: any;
  options?: Array<{ id: string; name: string; sport: string; branch_id: string | null; price_monthly?: number | null }>;
  plans?: Array<{ id: string; name: string; description?: string | null; price_monthly?: number | null; billing_period?: string; sessions_included?: number | null }>;
  business_model?: 'teams' | 'plans' | 'both';
  fixed_amount?: number | null;
  school?: {
    id: string; name: string; slug: string | null;
    logo_url: string | null; cover_image_url: string | null; branding_settings: any;
  };
  payment_info?: any;
};

type Step = 'menu' | 'search' | 'choose' | 'auth' | 'child' | 'pay' | 'done';

/**
 * Lo que devuelve `buscar_menor_por_documento_publico` (mismo contrato que usa
 * JoinTeamPage). Nombre enmascarado y sin fecha de nacimiento a propósito
 * (SEG-14): esta pantalla corre sin sesión.
 */
type AthleteMatch = {
  child_id: string;
  nombre: string;
  school_id: string;
  school_name: string | null;
  team_name: string | null;
  branch_name: string | null;
  already_linked: boolean;
  /**
   * Contacto del acudiente que la escuela precargó. Desde 20261005133932 (H-12)
   * la RPC pública lo devuelve SIEMPRE en NULL —ni enmascarado—: con el
   * school_id público y un documento, cualquiera lo leía. Las columnas siguen
   * en el contrato por compatibilidad; si algún día vuelven a llegar, la
   * pantalla solo las usa como pista, nunca para precargar.
   */
  parent_name_temp?: string | null;
  parent_email_temp?: string | null;
  parent_phone_temp?: string | null;
  /**
   * De dónde salió la ficha: 'children' (el flujo de siempre) o
   * 'unregistered_athlete' (import masivo — Besser y cualquier escuela con
   * carga de matrícula previa). Decide cuál parámetro manda submit_qr_signup:
   * `child_id` real para 'children', o `p_unregistered_athlete_id` para
   * adoptar sin perder pagos/inscripciones/asistencia que ya cuelgan de esa
   * ficha (ver migración 20260918140634).
   */
  source?: 'children' | 'unregistered_athlete';
};

type PayChild = {
  child_id: string;
  full_name: string;
  monthly_fee: number;
  pending: { payment_id: string; amount: number; concept: string; due_date: string } | null;
  has_current_month: boolean;
};
type PayTargets = { school_id: string; school_name: string; children: PayChild[] };

export default function JoinSchoolPublicPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user, profile, updateProfile } = useAuth();

  const [data, setData] = useState<LandingData | null>(null);
  const [loading, setLoading] = useState(true);

  const [step, setStep] = useState<Step>('menu');
  const [intent, setIntent] = useState<'inscribir' | 'pagar'>('inscribir');
  const [chosenTeamId, setChosenTeamId] = useState<string>('');
  const [chosenPlanId, setChosenPlanId] = useState<string>('');

  // Fase 3 — pagar mensualidad: hijos del padre en ESTA escuela + sus cobros
  const [payTargets, setPayTargets] = useState<PayTargets | null>(null);
  const [payLoading, setPayLoading] = useState(false);
  const [payActing, setPayActing] = useState<string | null>(null);

  // Auth
  const [authTab, setAuthTab] = useState<'login' | 'register'>('register');
  const [authLoading, setAuthLoading] = useState(false);
  const { captchaToken, captchaWidget, resetCaptcha, captchaPendiente } = useTurnstile();
  const captchaActivo = captchaPendiente || !!captchaToken;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');

  // Child data
  const [childName, setChildName] = useState('');
  const [childDob, setChildDob] = useState('');
  const [childDocType, setChildDocType] = useState('TI');
  const [childDocNumber, setChildDocNumber] = useState('');
  const [childGender, setChildGender] = useState('');
  const [monthlyFee, setMonthlyFee] = useState<string>('0');
  const [submitting, setSubmitting] = useState(false);

  // Hijos existentes del padre (para ELEGIR en vez de crear uno nuevo).
  const [existingChildren, setExistingChildren] = useState<{ id: string; full_name: string; date_of_birth: string | null }[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>('new');

  // Búsqueda de ficha pre-cargada por la escuela (mismo patrón que JoinTeamPage).
  // Escuelas como Besser ya tienen al atleta con equipo asignado: mejor
  // encontrarlo por documento que hacerle elegir equipo/plan a ciegas y
  // tipear de nuevo un nombre y fecha de nacimiento que ya existen.
  const [docSearch, setDocSearch] = useState('');
  const [docMatches, setDocMatches] = useState<AthleteMatch[]>([]);
  const [docSearching, setDocSearching] = useState(false);
  const [docSearched, setDocSearched] = useState(false);
  const [preloadedMatch, setPreloadedMatch] = useState<AthleteMatch | null>(null);

  // Campos del acudiente precargados desde la ficha (parent_*_temp) — se ven
  // tapados hasta que el propio acudiente los revela (ojo) o los edita, para
  // que tecleen menos sin dejar el dato a la vista de quien mire por encima
  // del hombro. `prefilled` dice si ESE campo vino de la ficha (solo ahí tiene
  // sentido el tapado + el botón de ojo); `revealed` es el toggle del ojo.
  const [prefilled, setPrefilled] = useState<{ name: boolean; email: boolean; phone: boolean }>({ name: false, email: false, phone: false });
  const [revealed, setRevealed] = useState<{ name: boolean; email: boolean; phone: boolean }>({ name: false, email: false, phone: false });
  // Pista enmascarada de lo que la escuela tiene registrado del acudiente.
  const [contactHint, setContactHint] = useState<string | null>(null);

  // Solo cuentan las fichas de ESTA escuela y sin acudiente todavía: el match
  // con otra escuela no lo adopta `submit_qr_signup` (compara school_id), así
  // que ofrecerlo como "usar esta ficha" aquí sería prometer algo que el
  // servidor no cumple.
  const claimableHere = docMatches.filter(m => m.school_id === data?.school?.id && !m.already_linked);
  const linkedHere = docMatches.filter(m => m.school_id === data?.school?.id && m.already_linked);
  const foundElsewhere = docMatches.filter(m => m.school_id !== data?.school?.id);

  useEffect(() => {
    setDocMatches([]);
    setDocSearched(false);
    setPreloadedMatch(null);
    const digits = docSearch.replace(/[^A-Za-z0-9]/g, '');
    if (digits.length < 5 || !data?.school?.id) return;
    const timer = setTimeout(async () => {
      setDocSearching(true);
      const { data: rows, error } = await (supabase.rpc as any)('buscar_menor_por_documento_publico', {
        p_doc_number: docSearch,
        p_school_id: data.school!.id,
      });
      setDocSearching(false);
      setDocSearched(true);
      if (error) {
        toast({ title: 'No pudimos buscar el documento', description: error.message, variant: 'destructive' });
        return;
      }
      setDocMatches((rows as AthleteMatch[]) || []);
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docSearch, data?.school?.id]);

  function selectPreloadedMatch(m: AthleteMatch) {
    setPreloadedMatch(m);
    setChildDocNumber(docSearch);
    // La RPC es pública (anon). Desde 20261005133932 ya no devuelve el contacto
    // del acudiente (antes: en claro hasta 131057, enmascarado después). Nada se
    // precarga: el acudiente escribe sus datos. La pista queda en null.
    setContactHint(
      [m.parent_email_temp, m.parent_phone_temp].filter(Boolean).join(' · ') || null,
    );
    setPrefilled({ name: false, email: false, phone: false });
    setRevealed({ name: false, email: false, phone: false });
    continueAfterChoose();
  }

  function skipSearchAndRegisterNew() {
    setPreloadedMatch(null);
    setPrefilled({ name: false, email: false, phone: false });
    setContactHint(null);
    setStep('choose');
  }

  useEffect(() => {
    if (!user) { setExistingChildren([]); return; }
    supabase.from('children').select('id, full_name, date_of_birth').eq('parent_id', user.id)
      .then(({ data }) => setExistingChildren((data as any) || []));
  }, [user]);

  useEffect(() => {
    if (!slug) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Al volver de Google (redirect con ?do=pagar|inscribir), retomar el flujo.
  useEffect(() => {
    const doIntent = searchParams.get('do');
    if (!doIntent || !user || !data?.found) return;
    searchParams.delete('do');
    setSearchParams(searchParams, { replace: true });
    if (doIntent === 'pagar') { setIntent('pagar'); setStep('pay'); void loadPayTargets(); }
    else if (doIntent === 'inscribir') { setIntent('inscribir'); setStep('choose'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, data]);

  async function load() {
    setLoading(true);
    const { data: r, error } = await supabase.rpc('get_join_qr_public' as any, { p_slug: slug });
    setLoading(false);
    if (error || !r) {
      setData({ found: false });
      return;
    }
    setData(r as LandingData);
    if ((r as any).target_type === 'team' && (r as any).target?.id) {
      setChosenTeamId((r as any).target.id);
    }
    if ((r as any).target_type === 'plan' && (r as any).target?.id) {
      setChosenPlanId((r as any).target.id);
    }
  }

  const branding = useMemo(() => data?.school?.branding_settings || {}, [data]);
  const accent: string = branding.primary_color || '#248223';
  const secondary: string = branding.secondary_color || '#FB9F1E';

  // Precio del primer pago: del EQUIPO o PLAN (no lo teclea el padre), y si el QR
  // tiene monto fijo/promo, ese manda. El servidor re-valida en submit_qr_signup.
  // Prioridad: promo (fixed_amount) > plan > equipo.
  const selectedTeamPrice = useMemo(() => {
    const fixed = Number((data as any)?.fixed_amount) || 0;
    if (fixed > 0) return fixed;
    // Plan: target directo o elegido de la lista
    if ((data as any)?.target?.kind === 'plan') return Number((data as any).target.monthly_fee) || 0;
    if (chosenPlanId) {
      const p = data?.plans?.find((o) => o.id === chosenPlanId);
      if (p) return Number((p as any).price_monthly) || 0;
    }
    // Equipo: target directo o elegido de la lista
    if ((data as any)?.target?.kind === 'team') return Number((data as any).target.monthly_fee) || 0;
    const t = data?.options?.find((o) => o.id === chosenTeamId);
    return Number((t as any)?.price_monthly) || 0;
  }, [data, chosenTeamId, chosenPlanId]);

  useEffect(() => { setMonthlyFee(String(selectedTeamPrice)); }, [selectedTeamPrice]);

  const fmtCOP = (n: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(n);

  // Saneo de inputs: nombres solo letras/espacios/acentos; documento dígitos
  // (alfanumérico solo para pasaporte). Evita "151541" en el nombre o "thdfhfg"
  // en el número de documento.
  const sanitizeName = (s: string) => s.replace(/[^\p{L}\p{M}\s.'’-]/gu, '');
  const sanitizeDoc = (s: string, type: string) =>
    type === 'PAS' ? s.replace(/[^A-Za-z0-9]/g, '').toUpperCase() : s.replace(/\D/g, '');

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }
  if (!data || !data.found) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-100 p-6 text-center">
        <AlertCircle className="h-12 w-12 text-red-500 mb-3" />
        <h1 className="text-xl font-bold">{data?.reason === 'expired' ? 'Este código expiró' : 'Código no encontrado'}</h1>
        <p className="text-sm text-muted-foreground mt-2 max-w-sm">
          Pide a la escuela un código de inscripción vigente.
        </p>
      </div>
    );
  }

  // Avanzar tras "choose": si user logueado → directo a child; si no → auth
  function continueAfterChoose() {
    if (user) setStep('child');
    else { setAuthTab('register'); setStep('auth'); }
  }

  async function handleLogin() {
    if (!email || !password) {
      return toast({ title: 'Completa email y contraseña', variant: 'destructive' });
    }
    setAuthLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
    resetCaptcha();
    setAuthLoading(false);
    if (error) {
      return toast({ title: 'No pudimos iniciar sesión', description: error.message, variant: 'destructive' });
    }
    toast({ title: 'Bienvenido de vuelta' });
    if (intent === 'pagar') { setStep('pay'); void loadPayTargets(); return; }
    setStep('child');
  }

  async function handleRegister() {
    if (!email || !password || !parentName) {
      return toast({ title: 'Completa todos los datos', variant: 'destructive' });
    }
    // El WhatsApp es la identidad del acudiente (el bot lo reconoce por el
    // número). Con ficha precargada ya viene puesto; si no, se pide acá y no
    // vuelve a pedirse en ningún onboarding.
    if (parentPhone.replace(/\D/g, '').length < 7) {
      return toast({ title: 'Escribe tu WhatsApp', description: 'Por ahí te llegan los cobros y las novedades del menor.', variant: 'destructive' });
    }
    setAuthLoading(true);
    try {
      const { data: signUp, error } = await supabase.auth.signUp({
        email, password,
        options: { captchaToken, data: { full_name: parentName, role: 'parent', phone: parentPhone || null } },
      });
      if (error) throw error;
      // Si la confirmación de email es opcional, ya hay session. Si no, intentamos signIn.
      if (!signUp.session) {
        // El token de captcha es de UN solo uso y el signUp ya lo gastó: con el captcha activo
        // no se puede reintentar el signIn aquí; se le pide confirmar el correo y volver.
        const { error: signInErr } = captchaActivo
          ? { error: new Error('captcha') }
          : await supabase.auth.signInWithPassword({ email, password });
        if (signInErr) {
          toast({
            title: 'Cuenta creada',
            description: 'Confirma tu email y vuelve a abrir el enlace para completar la inscripción.',
          });
          return;
        }
      }
      toast({ title: 'Cuenta creada' });
      if (intent === 'pagar') { setStep('pay'); void loadPayTargets(); return; }
      setStep('child');
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message || 'No se pudo registrar', variant: 'destructive' });
    } finally {
      resetCaptcha();
      setAuthLoading(false);
    }
  }

  // Fase 3 — cargar los hijos del padre en ESTA escuela y sus cobros
  async function loadPayTargets() {
    setPayLoading(true);
    const { data: res, error } = await supabase.rpc('get_qr_pay_targets' as any, { p_slug: slug });
    setPayLoading(false);
    if (error) {
      return toast({ title: 'No se pudo cargar tus cobros', description: error.message, variant: 'destructive' });
    }
    setPayTargets(res as PayTargets);
  }

  // Pagar un cobro pendiente existente
  function payPending(paymentId: string, childId: string) {
    navigate(`/parent-checkout?payment_id=${paymentId}&school_id=${payTargets?.school_id}&child_id=${childId}&qr_id=${data?.qr_id}`);
  }

  // Generar (o reutilizar) la mensualidad del mes y pagarla
  async function payMonthly(childId: string) {
    setPayActing(childId);
    const { data: res, error } = await supabase.rpc('generate_qr_monthly_charge' as any, { p_slug: slug, p_child_id: childId });
    setPayActing(null);
    if (error) {
      return toast({ title: 'No se pudo generar la mensualidad', description: error.message, variant: 'destructive' });
    }
    const r = res as any;
    navigate(`/parent-checkout?payment_id=${r.payment_id}&school_id=${payTargets?.school_id}&child_id=${childId}&qr_id=${data?.qr_id}`);
  }

  async function handleSubmitChild() {
    if (!user) return toast({ title: 'Debes iniciar sesión', variant: 'destructive' });
    const useExisting = selectedChildId !== 'new';
    // Ficha que la escuela ya cargó (parent_id NULL): `submit_qr_signup` la
    // adopta buscando por documento, así que no se manda nombre/fecha/equipo/
    // plan tecleados a ciegas — solo se rellenarían huecos que esa ficha no
    // tiene, y lo normal es que ya los tenga todos.
    const isPreloadedMatch = !useExisting && !!preloadedMatch;
    // Ficha de import masivo (Besser y cualquier escuela con carga previa):
    // NO es un child_id real todavía — es unregistered_athletes.id. Ese
    // camino lo resuelve por completo submit_qr_signup reutilizando
    // migrate_unregistered_athlete_to_profile (no perder pagos/inscripciones/
    // asistencia que ya cuelgan de esa ficha), así que no manda ningún otro
    // dato del menor ni de equipo/plan — se ignorarían de todos modos.
    const isUnregisteredMatch = isPreloadedMatch && preloadedMatch?.source === 'unregistered_athlete';
    if (!useExisting && !isPreloadedMatch && (!childName || !childDob)) {
      return toast({ title: 'Completa el nombre y la fecha de nacimiento del menor', variant: 'destructive' });
    }

    setSubmitting(true);
    const { data: res, error } = await supabase.rpc('submit_qr_signup' as any, {
      p_slug:           slug,
      p_team_id:        isPreloadedMatch ? null : (chosenTeamId || null),
      p_branch_id:      null,
      p_child_full_name: (useExisting || isPreloadedMatch) ? null : childName,
      p_child_dob:      (useExisting || isPreloadedMatch) ? null : childDob,
      p_child_doc_type: (useExisting || isPreloadedMatch) ? null : childDocType,
      p_child_doc_number: (useExisting || isUnregisteredMatch) ? null : (childDocNumber || null),
      p_child_gender:   (useExisting || isPreloadedMatch) ? null : (childGender || null),
      p_phone:          parentPhone || null,
      p_monthly_fee:    Number(monthlyFee) || 0,
      p_existing_child_id: useExisting ? selectedChildId : null,
      p_plan_id:        isPreloadedMatch ? null : (chosenPlanId || null),
      p_unregistered_athlete_id: isUnregisteredMatch ? preloadedMatch!.child_id : null,
    });
    setSubmitting(false);
    if (error) {
      // La guarda school_is_operational (20261014113038) frena con 42501 tanto
      // la prueba vencida como la escuela cancelada; el texto de la base solo
      // habla de la prueba, así que al acudiente se le dice algo neutro.
      const escuelaNoOperativa = error.code === '42501' && /periodo de prueba vencido/i.test(error.message);
      return toast({
        title: 'No se pudo completar',
        description: escuelaNoOperativa ? 'Esta escuela no está recibiendo inscripciones en este momento.' : error.message,
        variant: 'destructive',
      });
    }
    const r = res as any;
    toast({ title: '¡Inscripción registrada!' });

    // El acudiente ya dio nombre, WhatsApp y contraseña, y el menor quedó
    // inscrito: el onboarding de /onboarding/parent no tiene nada que pedirle.
    // Se cierra acá y se refresca el perfil en memoria para que el dashboard
    // no lo desvíe. Si falla, el gate del dashboard lo manda al onboarding
    // como antes; no bloquea la inscripción.
    try {
      const { error: onboardingErr } = await (supabase.rpc as any)('complete_onboarding');
      if (onboardingErr) throw onboardingErr;
      await updateProfile({}, { silent: true });
    } catch (e) {
      console.warn('[join] complete_onboarding falló, el dashboard pedirá el onboarding:', e);
    }

    // Desde 20261013193011 el alta nueva con plan también emite inscripción y seguro
    // (fee_payment_ids). El checkout abre la mensualidad y lista los demás; si el QR
    // no exige la mensualidad, se abre directo el primero de esos cobros.
    const feeIds: string[] = Array.isArray(r?.fee_payment_ids) ? r.fee_payment_ids : [];
    const firstToPay = (r?.requires_payment && r?.payment_id) ? r.payment_id : feeIds[0];
    if (firstToPay) {
      navigate(`/parent-checkout?payment_id=${firstToPay}&school_id=${r.school_id}&child_id=${r.child_id}&qr_id=${r.qr_id}`);
    } else {
      setStep('done');
    }
  }

  return (
    <div className="min-h-screen" style={{ background: `linear-gradient(160deg, ${accent}11 0%, ${secondary}11 100%)` }}>
      <div
        className="relative text-white px-6 py-8 bg-cover bg-center"
        style={
          data.school?.cover_image_url
            // Portada de la escuela con overlay del gradiente de marca para legibilidad del texto blanco.
            ? { backgroundImage: `linear-gradient(120deg, ${accent}cc, ${secondary}cc), url(${data.school.cover_image_url})` }
            : { background: `linear-gradient(120deg, ${accent}, ${secondary})` }
        }
      >
        <div className="max-w-2xl mx-auto flex items-center gap-4">
          {data.school?.logo_url ? (
            <img src={data.school.logo_url} alt="" className="h-16 w-16 rounded-xl bg-white/95 object-contain p-1" />
          ) : (
            <div className="h-16 w-16 rounded-xl bg-white/95 flex items-center justify-center text-2xl font-bold" style={{ color: accent }}>
              {data.school?.name?.[0] || '?'}
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wider opacity-80">Inscripción de menores</p>
            <h1 className="text-2xl font-bold">{data.school?.name}</h1>
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-6 py-8">
        <Card>
          <CardContent className="pt-6 space-y-6">
            {data.intro_text && (step === 'menu' || step === 'search' || step === 'choose') && (
              <p className="text-base text-muted-foreground">{data.intro_text}</p>
            )}

            {/* PASO 0 — Menú universal: ¿qué quieres hacer? */}
            {step === 'menu' && (
              <div className="space-y-3">
                <p className="text-base font-semibold">¿Qué quieres hacer?</p>

                <button
                  type="button"
                  onClick={() => { setIntent('inscribir'); setDocSearch(''); setStep('search'); }}
                  className="w-full text-left border rounded-xl p-4 transition-all hover:border-primary/50 flex items-center gap-3"
                >
                  <UserPlus className="h-5 w-5 shrink-0" style={{ color: accent }} />
                  <div>
                    <p className="font-bold text-sm">Inscribir a un menor de edad</p>
                    <p className="text-xs text-muted-foreground">
                      {data.require_first_payment === false
                        ? 'Soy el padre, madre o acudiente. Registro al menor a mi cargo.'
                        : 'Soy el padre, madre o acudiente. Registro al menor a mi cargo y pago el primer mes.'}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => { setIntent('pagar'); if (user) { setStep('pay'); void loadPayTargets(); } else { setAuthTab('login'); setStep('auth'); } }}
                  className="w-full text-left border rounded-xl p-4 transition-all hover:border-primary/50 flex items-center gap-3"
                >
                  <CheckCircle2 className="h-5 w-5 shrink-0" style={{ color: accent }} />
                  <div>
                    <p className="font-bold text-sm">Pagar mensualidad</p>
                    <p className="text-xs text-muted-foreground">Ya soy acudiente de un menor inscrito en esta escuela</p>
                  </div>
                </button>

                {/* El QR crea la cuenta como acudiente y registra al atleta como menor a su
                    cargo. Un atleta mayor de edad NO debe inscribirse por aquí: lo inscribe
                    la escuela (o su invitación de atleta), o quedaría como "hijo" de sí mismo. */}
                <div className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
                  <p className="font-semibold text-foreground">¿El atleta es mayor de edad?</p>
                  <p className="mt-0.5">
                    Este enlace es solo para que un acudiente inscriba a un menor. Si eres el atleta
                    y ya cumpliste 18, crea tu cuenta como atleta y pídele a {data.school?.name || 'la escuela'} que
                    te inscriba en tu plan o equipo.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/register?role=athlete')}
                    className="mt-2 font-semibold hover:underline"
                    style={{ color: accent }}
                  >
                    Crear mi cuenta como atleta →
                  </button>
                </div>
              </div>
            )}

            {/* PASO 0b — Buscar ficha pre-cargada por documento antes de pedir nada más */}
            {step === 'search' && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-bold text-lg">¿Ya inscribiste antes a tu hijo/a en {data.school?.name}?</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Si la escuela ya cargó a tu hijo/a, lo encontramos por su documento y te ahorramos
                    volver a elegir equipo o plan: ya los tiene.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="docSearch">Documento del menor</Label>
                  <Input
                    id="docSearch"
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value.replace(/[^A-Za-z0-9]/g, ''))}
                    placeholder="Documento del menor (TI o RC)"
                    inputMode="numeric"
                  />
                  {docSearching && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" /> Buscando...
                    </p>
                  )}
                </div>

                {claimableHere.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-green-700">
                      {claimableHere.length === 1 ? 'Encontramos a:' : `Encontramos ${claimableHere.length} atletas con ese documento:`}
                    </p>
                    {claimableHere.map((m) => (
                      <button
                        key={m.child_id}
                        type="button"
                        onClick={() => selectPreloadedMatch(m)}
                        className="w-full text-left rounded-lg border px-3 py-2.5 transition-all hover:border-green-500 hover:bg-green-50"
                      >
                        <span className="flex items-center gap-1.5 text-sm font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> {m.nombre}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Ya inscrito en {[m.team_name, m.branch_name].filter(Boolean).join(' · ') || data.school?.name}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {linkedHere.length > 0 && (
                  <div className="text-xs text-destructive space-y-1">
                    {linkedHere.map((m) => (
                      <p key={m.child_id} className="flex items-start gap-1">
                        <AlertCircle className="h-3 w-3 mt-0.5 shrink-0" />
                        <span>{m.nombre} ya tiene una cuenta de acudiente vinculada.</span>
                      </p>
                    ))}
                    <button type="button" onClick={() => navigate('/login')} className="font-semibold underline">
                      Iniciar sesión con esa cuenta
                    </button>
                  </div>
                )}

                {foundElsewhere.length > 0 && claimableHere.length === 0 && linkedHere.length === 0 && (
                  <p className="text-xs text-amber-700">
                    Encontramos ese documento en otra escuela, no en {data.school?.name}. Si es tu hijo/a
                    acá, regístralo como nuevo abajo.
                  </p>
                )}

                {docSearched && !docSearching && docMatches.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No encontramos ninguna ficha con ese documento en {data.school?.name}. Puedes
                    registrarlo como nuevo.
                  </p>
                )}

                <Button variant="outline" onClick={skipSearchAndRegisterNew} className="w-full">
                  {docSearch ? 'Ninguno es mi hijo/a — registrar como nuevo' : 'Mi hijo/a no está registrado aún'}
                </Button>
                <Button variant="ghost" onClick={() => setStep('menu')} className="w-full">Volver</Button>
              </div>
            )}

            {/* PASO 1 — Elegir equipo (si aplica) */}
            {step === 'choose' && (
              <>
                {(data.target_type === 'team' || data.target_type === 'plan') && data.target ? (
                  <div className="bg-slate-50 rounded-lg p-4 flex items-center justify-between">
                    <div>
                      <p className="text-xs text-slate-500">{data.target_type === 'plan' ? 'Plan asignado' : 'Equipo asignado'}</p>
                      <p className="font-bold text-slate-900">{data.target.name}</p>
                      {data.target_type === 'plan'
                        ? <p className="text-xs text-slate-600">{data.target.sessions_included == null ? 'Ilimitado' : `${data.target.sessions_included} sesiones`}</p>
                        : data.target.sport && <p className="text-xs text-slate-600">{data.target.sport}</p>}
                      {selectedTeamPrice > 0 && (
                        <p className="text-xs font-semibold mt-1" style={{ color: accent }}>{fmtCOP(selectedTeamPrice)}{data.fixed_amount ? ' (promo)' : ''}</p>
                      )}
                    </div>
                    <ShieldCheck className="h-6 w-6 text-green-600" />
                  </div>
                ) : (
                  <>
                    {data.options && data.options.length > 0 && (
                      <div>
                        <Label>Selecciona el equipo</Label>
                        <Select value={chosenTeamId} onValueChange={(v) => { setChosenTeamId(v); setChosenPlanId(''); }}>
                          <SelectTrigger><SelectValue placeholder="Elige un equipo" /></SelectTrigger>
                          <SelectContent>
                            {data.options.map((t) => (
                              <SelectItem key={t.id} value={t.id}>
                                {t.name}{t.sport ? ` · ${t.sport}` : ''}{t.price_monthly ? ` · ${fmtCOP(Number(t.price_monthly))}` : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    {data.plans && data.plans.length > 0 && (
                      <div>
                        <Label>Selecciona el plan</Label>
                        <Select value={chosenPlanId} onValueChange={(v) => { setChosenPlanId(v); setChosenTeamId(''); }}>
                          <SelectTrigger><SelectValue placeholder="Elige un plan" /></SelectTrigger>
                          <SelectContent>
                            {data.plans.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name}{p.price_monthly ? ` · ${fmtCOP(Number(p.price_monthly))}` : ''}{p.sessions_included == null ? ' · ilimitado' : ` · ${p.sessions_included} ses.`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    {data.fixed_amount != null && data.fixed_amount > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
                        Precio promocional: <strong style={{ color: accent }}>{fmtCOP(Number(data.fixed_amount))}</strong>
                      </div>
                    )}
                  </>
                )}

                {user && profile && (
                  <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm flex items-center gap-2 text-green-900">
                    <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                    <span>Sesión activa: <strong>{profile.full_name || user.email}</strong></span>
                  </div>
                )}

                <Button
                  onClick={continueAfterChoose}
                  disabled={
                    data.target_type !== 'team' && data.target_type !== 'plan' &&
                    !chosenTeamId && !chosenPlanId &&
                    ((data.options?.length ?? 0) > 0 || (data.plans?.length ?? 0) > 0)
                  }
                  className="w-full gap-2"
                  style={{ backgroundColor: accent }}
                >
                  {user ? 'Continuar' : (data.cta_text || 'Inscribir a mi hijo/a')}
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button variant="ghost" onClick={() => setStep(intent === 'inscribir' ? 'search' : 'menu')} className="w-full">Volver</Button>
              </>
            )}

            {/* PASO 2 — Auth (login o register) */}
            {step === 'auth' && !user && (
              <Tabs value={authTab} onValueChange={(v) => setAuthTab(v as any)}>
                <TabsList className="grid grid-cols-2 w-full">
                  <TabsTrigger value="register"><UserPlus className="h-4 w-4 mr-1" />Soy nuevo</TabsTrigger>
                  <TabsTrigger value="login"><LogIn className="h-4 w-4 mr-1" />Tengo cuenta</TabsTrigger>
                </TabsList>

                <TabsContent value="register" className="space-y-3 pt-3">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-sm font-semibold">Datos del acudiente</p>
                    <p className="text-xs text-muted-foreground">
                      Tus datos, no los del menor. Esta cuenta queda como responsable del pago.
                    </p>
                  </div>
                  {contactHint && (
                    <p className="text-[11px] text-muted-foreground -mt-1 flex items-center gap-1">
                      <ShieldCheck className="h-3 w-3 shrink-0" />
                      {data.school?.name} tiene registrado: {contactHint}. Escribe tus datos completos.
                    </p>
                  )}
                  {(prefilled.name || prefilled.email || prefilled.phone) && (
                    <p className="text-[11px] text-muted-foreground -mt-1 flex items-center gap-1">
                      <ShieldCheck className="h-3 w-3 shrink-0" />
                      {data.school?.name} ya tenía estos datos tuyos — toca <Eye className="h-3 w-3 inline" /> para verlos, o escribe encima para corregirlos.
                    </p>
                  )}
                  <div>
                    <Label>Tu nombre completo (acudiente) *</Label>
                    <div className="relative">
                      <Input
                        value={parentName}
                        onChange={(e) => { setParentName(sanitizeName(e.target.value)); setPrefilled((p) => ({ ...p, name: false })); }}
                        onFocus={() => prefilled.name && setRevealed((r) => ({ ...r, name: true }))}
                        autoCapitalize="words"
                        className={prefilled.name && !revealed.name ? 'blur-[3px] pr-9' : prefilled.name ? 'pr-9' : ''}
                      />
                      {prefilled.name && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setRevealed((r) => ({ ...r, name: !r.name }))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                        >
                          {revealed.name ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <Label>Tu WhatsApp *</Label>
                    <div className="relative">
                      <Input
                        value={parentPhone}
                        inputMode="tel"
                        onChange={(e) => { setParentPhone(e.target.value.replace(/[^\d+\s-]/g, '')); setPrefilled((p) => ({ ...p, phone: false })); }}
                        onFocus={() => prefilled.phone && setRevealed((r) => ({ ...r, phone: true }))}
                        className={prefilled.phone && !revealed.phone ? 'blur-[3px] pr-9' : prefilled.phone ? 'pr-9' : ''}
                      />
                      {prefilled.phone && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setRevealed((r) => ({ ...r, phone: !r.phone }))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                        >
                          {revealed.phone ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <Label>Tu email *</Label>
                    <div className="relative">
                      <Input
                        type="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setPrefilled((p) => ({ ...p, email: false })); }}
                        onFocus={() => prefilled.email && setRevealed((r) => ({ ...r, email: true }))}
                        className={prefilled.email && !revealed.email ? 'blur-[3px] pr-9' : prefilled.email ? 'pr-9' : ''}
                      />
                      {prefilled.email && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setRevealed((r) => ({ ...r, email: !r.email }))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                        >
                          {revealed.email ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <Label>Contraseña *</Label>
                    <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  {captchaWidget}
                  <Button onClick={handleRegister} disabled={authLoading || captchaPendiente} className="w-full gap-2" style={{ backgroundColor: accent }}>
                    {authLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    Crear cuenta de acudiente y continuar
                  </Button>
                  <button type="button" onClick={() => setAuthTab('login')} className="text-xs text-muted-foreground hover:underline w-full text-center">
                    ¿Ya tienes cuenta? Inicia sesión
                  </button>
                </TabsContent>

                <TabsContent value="login" className="space-y-3 pt-3">
                  <div>
                    <Label>Email</Label>
                    <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </div>
                  <div>
                    <Label>Contraseña</Label>
                    <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  {captchaWidget}
                  <Button onClick={handleLogin} disabled={authLoading || captchaPendiente} className="w-full gap-2" style={{ backgroundColor: accent }}>
                    {authLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    Iniciar sesión y continuar
                  </Button>
                  <button type="button" onClick={() => setAuthTab('register')} className="text-xs text-muted-foreground hover:underline w-full text-center">
                    ¿Eres nuevo? Crea tu cuenta
                  </button>
                </TabsContent>

                <AuthDivider />
                <GoogleSignInButton redirectTo={`/join/${slug}?do=${intent}`} />

                <Button
                  variant="ghost"
                  onClick={() => setStep(intent === 'pagar' ? 'menu' : (preloadedMatch ? 'search' : 'choose'))}
                  className="w-full mt-2"
                >
                  Volver
                </Button>
              </Tabs>
            )}

            {/* PASO 2b — Pagar mensualidad (cobros de ESTA escuela) */}
            {step === 'pay' && (
              <div className="space-y-4">
                <h2 className="font-bold text-lg">Pagar en {payTargets?.school_name || data.school?.name}</h2>

                {payLoading ? (
                  <div className="py-8 flex justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
                ) : !payTargets || payTargets.children.length === 0 ? (
                  <div className="space-y-3 text-center py-4">
                    <p className="text-sm text-muted-foreground">
                      No encontramos menores a tu cargo inscritos en esta escuela.
                    </p>
                    <Button
                      onClick={() => { setIntent('inscribir'); setStep('choose'); }}
                      className="w-full gap-2"
                      style={{ backgroundColor: accent }}
                    >
                      <UserPlus className="h-4 w-4" /> Inscribir a un menor
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {payTargets.children.map((c) => (
                      <div key={c.child_id} className="border rounded-xl p-4">
                        <p className="font-bold">{c.full_name}</p>
                        {c.pending ? (
                          <>
                            <p className="text-xs text-muted-foreground mt-0.5">{c.pending.concept}</p>
                            <p className="text-lg font-bold mt-1" style={{ color: accent }}>{fmtCOP(Number(c.pending.amount))}</p>
                            <Button
                              onClick={() => payPending(c.pending!.payment_id, c.child_id)}
                              className="w-full gap-2 mt-2"
                              style={{ backgroundColor: accent }}
                            >
                              Pagar ahora <ArrowRight className="h-4 w-4" />
                            </Button>
                          </>
                        ) : c.monthly_fee > 0 ? (
                          <>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {c.has_current_month ? 'Mensualidad del mes' : 'Generar mensualidad del mes en curso'}
                            </p>
                            <p className="text-lg font-bold mt-1" style={{ color: accent }}>{fmtCOP(Number(c.monthly_fee))}</p>
                            <Button
                              onClick={() => payMonthly(c.child_id)}
                              disabled={payActing === c.child_id}
                              className="w-full gap-2 mt-2"
                              style={{ backgroundColor: accent }}
                            >
                              {payActing === c.child_id && <Loader2 className="h-4 w-4 animate-spin" />}
                              Pagar mensualidad <ArrowRight className="h-4 w-4" />
                            </Button>
                          </>
                        ) : (
                          <p className="text-xs text-amber-600 mt-1">
                            Sin cuota configurada. Pídele a la escuela que genere el cobro.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <Button variant="ghost" onClick={() => setStep('menu')} className="w-full">Volver</Button>
              </div>
            )}

            {/* PASO 3 — Datos del atleta (siempre, ya logueado) */}
            {step === 'child' && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-bold text-lg">¿A qué menor inscribes?</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Los datos de abajo son del menor de edad, no tuyos.
                  </p>
                </div>

                {preloadedMatch ? (
                  <div className="rounded-lg border border-green-200 bg-green-50 p-3">
                    <p className="text-xs text-green-700 font-medium flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Usando la ficha que ya tiene {data.school?.name}
                    </p>
                    <p className="font-semibold text-sm mt-1">{preloadedMatch.nombre}</p>
                    <p className="text-xs text-muted-foreground">
                      {[preloadedMatch.team_name, preloadedMatch.branch_name].filter(Boolean).join(' · ') || 'Sin equipo asignado aún'}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-1.5">
                      No hace falta que vuelvas a escribir nombre, fecha de nacimiento ni elegir equipo:
                      se mantiene lo que ya tiene cargado la escuela.
                    </p>
                  </div>
                ) : (
                  <>
                    {existingChildren.length > 0 && (
                      <div className="space-y-2">
                        <Label className="text-xs text-muted-foreground">Menores ya registrados a tu cargo</Label>
                        {existingChildren.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedChildId(c.id)}
                            className={`w-full text-left border rounded-lg p-3 transition-all ${selectedChildId === c.id ? 'border-2' : 'border-muted hover:border-muted-foreground/40'}`}
                            style={selectedChildId === c.id ? { borderColor: accent, boxShadow: `0 0 0 2px ${accent}33` } : undefined}
                          >
                            <span className="font-semibold text-sm">{c.full_name}</span>
                            {c.date_of_birth && (
                              <span className="block text-xs text-muted-foreground">
                                {new Date(c.date_of_birth + 'T12:00:00').toLocaleDateString('es-CO')}
                              </span>
                            )}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setSelectedChildId('new')}
                          className={`w-full text-left border rounded-lg p-3 transition-all ${selectedChildId === 'new' ? 'border-2' : 'border-dashed border-muted hover:border-muted-foreground/40'}`}
                          style={selectedChildId === 'new' ? { borderColor: accent, boxShadow: `0 0 0 2px ${accent}33` } : undefined}
                        >
                          <span className="font-semibold text-sm">+ Registrar otro menor</span>
                        </button>
                      </div>
                    )}

                    {selectedChildId === 'new' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="md:col-span-2">
                    <Label>Nombre completo del menor *</Label>
                    <Input value={childName} onChange={(e) => setChildName(sanitizeName(e.target.value))} autoCapitalize="words" />
                  </div>
                  <div>
                    <Label>Fecha de nacimiento del menor *</Label>
                    <Input type="date" value={childDob} onChange={(e) => setChildDob(e.target.value)} />
                  </div>
                  <div>
                    <Label>Género del menor</Label>
                    <Select value={childGender} onValueChange={setChildGender}>
                      <SelectTrigger><SelectValue placeholder="Opcional" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="M">Masculino</SelectItem>
                        <SelectItem value="F">Femenino</SelectItem>
                        <SelectItem value="X">Otro</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Tipo de documento del menor</Label>
                    <Select value={childDocType} onValueChange={setChildDocType}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="TI">TI — Tarjeta de identidad</SelectItem>
                        <SelectItem value="RC">RC — Registro civil</SelectItem>
                        <SelectItem value="CC">CC — Cédula</SelectItem>
                        <SelectItem value="CE">CE — Cédula de extranjería</SelectItem>
                        <SelectItem value="PAS">PAS — Pasaporte</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Número de documento del menor</Label>
                    <Input
                      value={childDocNumber}
                      inputMode={childDocType === 'PAS' ? 'text' : 'numeric'}
                      onChange={(e) => setChildDocNumber(sanitizeDoc(e.target.value, childDocType))}
                    />
                  </div>
                </div>
                )}
                  </>
                )}

                {data.require_first_payment && (
                  <div className="pt-4 border-t">
                    <Label>Cuota a pagar</Label>
                    <div className="mt-1 text-2xl font-bold" style={{ color: accent }}>
                      {selectedTeamPrice > 0
                        ? fmtCOP(selectedTeamPrice)
                        : preloadedMatch ? 'La de su inscripción actual' : 'La definirá la escuela'}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {preloadedMatch
                        ? 'No se cambia el equipo ni el plan que ya tiene.'
                        : 'Definida por el equipo. Luego serás redirigido al checkout para el primer pago.'}
                    </p>
                  </div>
                )}

                <Button onClick={handleSubmitChild} disabled={submitting} className="w-full gap-2" style={{ backgroundColor: accent }}>
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {data.require_first_payment ? 'Inscribir al menor y continuar al pago' : 'Completar inscripción del menor'}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setStep(preloadedMatch ? 'search' : (user ? 'choose' : 'auth'))}
                  className="w-full"
                >
                  Volver
                </Button>
              </div>
            )}

            {/* PASO 4 — Listo (sin pago requerido) */}
            {step === 'done' && (
              <div className="text-center py-6 space-y-3">
                <CheckCircle2 className="h-14 w-14 text-green-600 mx-auto" />
                <h2 className="text-xl font-bold">¡Inscripción completada!</h2>
                <p className="text-sm text-muted-foreground">
                  La inscripción del menor ya quedó registrada en {data.school?.name}, a tu nombre como acudiente.
                </p>
                <Button onClick={() => navigate('/dashboard')} style={{ backgroundColor: accent }}>
                  Ir a mi panel
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {data.school?.name && (
          <p className="text-center mt-4 text-xs text-muted-foreground flex items-center justify-center gap-1">
            <MapPin className="h-3 w-3" />
            {data.school.name}
          </p>
        )}
      </div>
    </div>
  );
}
