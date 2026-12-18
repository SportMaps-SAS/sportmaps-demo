import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Shield } from 'lucide-react';
import { SALES_PHONE_TEL, SALES_PHONE_DISPLAY } from '@/lib/salesContact';
import { LEGAL_VERSIONS, LEGAL_FECHAS } from '@/lib/legalVersions';

/**
 * Política de Tratamiento de Datos Personales — v3.0 (2026-12-16).
 *
 * v3.0 (reescritura de fondo, revisión «abogado comercial»):
 *  - Deslinda ROLES: SportMaps es ENCARGADO de los datos que cada escuela/entrenador/
 *    organizador carga (la escuela es la responsable) y RESPONSABLE de los datos de
 *    cuenta, facturación, seguridad y analítica del producto. La v2.3 decía que
 *    SportMaps era responsable de todo, lo que contradecía cómo opera el producto.
 *  - Quita lo que el código NO hace hoy: «Formulario PQRS dentro de la Plataforma»,
 *    «aceptación auditable con IP y versión», «reaceptar al iniciar sesión» y
 *    «auditoría de accesos privilegiados». Ver plan en docs/plan-v2-mcp-efipay-2026-12-16.md
 *    (§ Cimientos legales): cuando existan, se vuelve a afirmar en v3.x.
 *  - Agrega: Mapi dentro de la app, conectores de IA (MCP), pasarelas (Mercado Pago,
 *    Efipay cuando se habilite), vigencia de las bases (Decreto 1377 art. 13),
 *    transmisión vs transferencia internacional, y plazos de incidente.
 *
 * ANTES DE PUBLICAR confirmar con el abogado y con infraestructura:
 *  [ ] NIT y domicilio de SportMaps Technology S.A.S. (hoy «en trámite»).
 *  [ ] ¿Aplica Registro Nacional de Bases de Datos (SIC)? (activos > 100.000 UVT).
 *  [ ] País real de cada servidor (Supabase São Paulo, Render Oregón según notas; §14).
 *  [ ] Que existan contratos/DPA con cada encargado nombrado en la §8 y §14.
 *  [ ] Que Gemini corra en la modalidad de pago de la API (no se afirma «no entrenar»).
 *  [ ] Que SportMaps no entrene modelos propios con datos personales (se afirma en 8.2).
 */

const VERSION = LEGAL_VERSIONS.privacy;
const FECHA = LEGAL_FECHAS.privacy;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-lg font-semibold text-foreground mb-3">{title}</h2>
      {children}
    </section>
  );
}

function H3({ children }: { children: ReactNode }) {
  return <h3 className="text-base font-semibold text-foreground mt-5 mb-2">{children}</h3>;
}

function Box({ children, tone = 'green' }: { children: ReactNode; tone?: 'green' | 'orange' | 'muted' }) {
  const cls =
    tone === 'orange'
      ? 'bg-orange-50 border border-orange-200 text-[#8a3a00]'
      : tone === 'muted'
        ? 'bg-muted/30'
        : 'bg-[#248223]/5 border border-[#248223]/20';
  return <div className={`rounded-xl p-4 ${cls}`}>{children}</div>;
}

function Ul({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc list-inside mt-2 space-y-1">
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </ul>
  );
}

const S = ({ children }: { children: ReactNode }) => <strong className="text-foreground">{children}</strong>;
const Mail = ({ to = 'privacidad@sportmaps.co' }: { to?: string }) => (
  <a href={`mailto:${to}`} className="text-[#248223] hover:underline">{to}</a>
);

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-background animate-in fade-in duration-500">
      {/* Header */}
      <div className="bg-gradient-to-br from-primary/15 via-primary/10 to-background border-b border-border/40">
        <div className="max-w-3xl mx-auto px-4 py-10">
          <Link to="/register" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground text-sm mb-6 transition-colors font-medium">
            <ArrowLeft className="w-4 h-4" /> Volver al registro
          </Link>
          <div className="flex items-center gap-3 mb-3">
            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center">
              <Shield className="h-5 w-5 text-primary" />
            </div>
            <h1 className="text-3xl font-bold tracking-tight">Política de Tratamiento de Datos Personales y Aviso de Privacidad</h1>
          </div>
          <p className="text-muted-foreground text-sm">Última actualización: {FECHA} · Versión {VERSION} · Ley 1581 de 2012 (Colombia)</p>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-10 space-y-8 text-sm text-muted-foreground leading-relaxed">

        <Box>
          <p>
            En SportMaps protegemos los datos personales conforme a la <S>Ley Estatutaria 1581 de 2012</S>, el <S>Decreto 1377 de 2013</S>, el <S>Decreto 1074 de 2015</S> y demás normas concordantes de la República de Colombia. Esta Política es, a la vez, la <S>Política de Tratamiento de Información</S> y el <S>Aviso de Privacidad</S> de que tratan los artículos 2.2.2.25.3.1 y 2.2.2.25.3.2 del Decreto 1074 de 2015.
          </p>
          <p className="mt-2">
            Al registrarte y marcar la casilla de aceptación autorizas de manera <S>previa, expresa e informada</S> el tratamiento de tus datos en los términos de este documento. Si registras a un menor, lo haces como su representante legal (Sección 6). Si algo de lo que sigue no te queda claro, escríbenos antes de aceptar a <Mail />.
          </p>
        </Box>

        <Section title="Resumen en lenguaje simple">
          <Ul
            items={[
              <>Usamos tus datos para que la plataforma funcione: tu cuenta, los cobros de tu escuela, la asistencia y la comunicación con tu club.</>,
              <><S>No vendemos datos personales</S> ni los usamos para publicidad de terceros.</>,
              <>Los <S>menores no tienen cuenta propia</S>: sus datos los administra su padre, madre o acudiente.</>,
              <>Algunas funciones usan <S>inteligencia artificial</S> de proveedores fuera de Colombia (Sección 8.2). Tú decides cuáles activar y siempre puedes pedir que una persona revise.</>,
              <>Puedes conocer, corregir, suprimir tus datos o revocar tu autorización escribiendo a <Mail />.</>,
            ]}
          />
        </Section>

        <Section title="1. Quién es quién: Responsable y Encargado">
          <p>
            En SportMaps conviven dos situaciones distintas, y esta Política las separa para que sepas a quién dirigirte:
          </p>
          <div className="mt-3 space-y-3">
            <div className="bg-muted/30 rounded-lg p-4">
              <p className="font-medium text-foreground mb-1">a) SportMaps como RESPONSABLE</p>
              <p>
                Respecto de los datos que SportMaps recoge para sí: la cuenta de cada usuario (registro, autenticación, perfil), los datos de contacto y facturación de las escuelas y demás clientes, la suscripción a la plataforma, el soporte, la seguridad, la prevención de fraude y la analítica de uso del producto.
              </p>
            </div>
            <div className="bg-muted/30 rounded-lg p-4">
              <p className="font-medium text-foreground mb-1">b) SportMaps como ENCARGADO</p>
              <p>
                Respecto de los datos de deportistas, acudientes, familias, entrenadores y demás personas que <S>cada escuela, academia, entrenador u organizador</S> (el <S>«Cliente»</S>) registra, importa o gestiona dentro de la Plataforma (asistencia, evaluaciones, cobros, comprobantes, mensajes, fichas, información médica). En ese caso el <S>Responsable es el Cliente</S>: decide qué datos recoge y para qué, y es quien debe contar con la autorización de los titulares y de los representantes legales de los menores. SportMaps trata esos datos por cuenta y según las instrucciones del Cliente, en los términos del contrato de transmisión de datos incluido en el Anexo A de los{' '}
                <Link to="/terminos-y-condiciones" className="text-[#248223] hover:underline">Términos y Condiciones</Link>.
              </p>
            </div>
          </div>
          <p className="mt-3">
            <S>Datos de SportMaps:</S> SportMaps Technology S.A.S. · NIT: en trámite · Domicilio: Bogotá D.C., Colombia · Correo: <Mail /> · Línea: <a href={SALES_PHONE_TEL} className="text-[#248223] hover:underline">{SALES_PHONE_DISPLAY}</a>. El área encargada de atender consultas y reclamos es el <S>Oficial de Protección de Datos</S> (Sección 16).
          </p>
          <p className="mt-2">
            Si quieres ejercer tus derechos sobre datos que tu escuela registró, puedes dirigirte a la escuela o a SportMaps; si nos escribes a nosotros, trasladaremos tu solicitud al Cliente responsable y te informaremos, o la atenderemos directamente cuando nos corresponda.
          </p>
        </Section>

        <Section title="2. Datos que tratamos">
          <H3>2.1. Datos de la cuenta (todos los usuarios)</H3>
          <Ul
            items={[
              'Nombre completo o razón social, correo electrónico y número de teléfono.',
              'Fecha de nacimiento (personas naturales; el registro solo admite mayores de edad).',
              'Rol dentro de la Plataforma y escuelas o equipos a los que perteneces.',
              'Credenciales de acceso (la contraseña se almacena con hash irreversible; si usas inicio de sesión con Google o Apple, recibimos tu identificador y correo).',
              'Datos técnicos de sesión: dirección IP, tipo de dispositivo y navegador, tokens de notificación push, registros de errores.',
              'Fecha y hora de creación de la cuenta y de la aceptación de estos documentos.',
            ]}
          />

          <H3>2.2. Datos según el rol</H3>
          <div className="space-y-3">
            <div className="bg-muted/30 rounded-lg p-4">
              <p className="font-medium text-foreground mb-2">Escuelas, academias y organizadores</p>
              <Ul
                items={[
                  'Razón social, NIT/RUC, representante legal y, cuando se solicite, certificado de existencia y representación legal.',
                  'Sedes, horarios, programas, equipos, logo e imagen institucional.',
                  'Datos bancarios o de la pasarela para recibir pagos (las llaves se almacenan cifradas).',
                  'Datos de facturación de la suscripción a SportMaps.',
                ]}
              />
            </div>
            <div className="bg-muted/30 rounded-lg p-4">
              <p className="font-medium text-foreground mb-2">Entrenadores, entrenadores personales y profesionales de bienestar</p>
              <Ul
                items={[
                  'Experiencia, especialidad, certificaciones y, para profesionales de salud, registro o tarjeta profesional.',
                  'Disponibilidad, sesiones impartidas, asistencia y planes de entrenamiento creados.',
                  'Aceptación del Código de Conducta, cuando aplique.',
                ]}
              />
            </div>
            <div className="bg-muted/30 rounded-lg p-4">
              <p className="font-medium text-foreground mb-2">Padres y acudientes</p>
              <Ul
                items={[
                  'Relación con el menor y datos de contacto.',
                  'Datos de los menores a su cargo (apartado siguiente).',
                  'Historial de cobros, pagos, comprobantes e inscripciones, y comunicaciones con la escuela.',
                ]}
              />
            </div>
            <div className="bg-muted/30 rounded-lg p-4">
              <p className="font-medium text-foreground mb-2">Deportistas (mayores de edad) y menores a cargo de un acudiente</p>
              <Ul
                items={[
                  'Nombre, fecha de nacimiento y edad, y documento de identidad cuando se requiera para inscripciones o eventos.',
                  'Perfil deportivo: deporte, categoría, posición, nivel, asistencia, evaluaciones, marcas y progreso.',
                  'Información de salud relevante para la práctica deportiva (EPS, tipo de sangre, alergias, condiciones y contacto de emergencia), solo si la escuela o el acudiente la registra. Es dato sensible (Sección 4).',
                  'Fotografías de perfil o de identificación (por ejemplo, carné o eventos), con autorización del acudiente cuando se trate de un menor.',
                  'Reservas de clases y canchas y, cuando la escuela lo active, mediciones o fichas técnicas.',
                ]}
              />
            </div>
          </div>

          <H3>2.3. Datos de pagos y comprobantes</H3>
          <p>
            Registros de cobros, pagos y saldos; comprobantes (imágenes o PDF) que envías a tu escuela por la Plataforma o por WhatsApp; y referencias de transacción. Los datos completos de tarjetas los procesa exclusivamente la pasarela de pagos y <S>no se almacenan en servidores de SportMaps</S>.
          </p>

          <H3>2.4. Mensajes y canales de atención</H3>
          <p>
            Cuando una escuela habilita el canal de WhatsApp o el asistente Mapi: tu número de teléfono, el contenido de los mensajes y los archivos adjuntos (Sección 8.1 y 8.2).
          </p>

          <p className="mt-4 text-xs italic">
            Eres responsable de la veracidad y vigencia de los datos que entregas. SportMaps puede excluir de sus servicios a quien suministre datos falsos o ajenos sin autorización, sin perjuicio de otras acciones legales.
          </p>
        </Section>

        <Section title="3. Finalidades del tratamiento">
          <p className="font-medium text-foreground">Finalidades principales (necesarias para prestar el servicio)</p>
          <Ul
            items={[
              'Crear y administrar tu cuenta, autenticarte y asignar roles y permisos.',
              'Permitir que cada escuela gestione deportistas, equipos, asistencia, evaluaciones, reservas, comunicaciones e inscripciones.',
              'Generar cobros, procesar pagos y recibos, aplicar comprobantes y conciliar saldos.',
              'Enviar avisos transaccionales (cobros, confirmaciones, recordatorios, resultado de la validación de un comprobante).',
              'Gestionar eventos, delegaciones e inscripciones y compartir los datos estrictamente necesarios con el organizador del evento en que te inscribes.',
              'Generar reportes operativos, financieros y de rendimiento para los usuarios autorizados.',
              'Facturar la suscripción a SportMaps y cumplir obligaciones tributarias, contables y regulatorias (DIAN, SIC, SARLAFT).',
              'Atender soporte, peticiones, quejas y reclamos; prevenir fraude y proteger la seguridad de la Plataforma.',
            ]}
          />

          <p className="font-medium text-foreground mt-4">Finalidades derivadas del uso entre roles</p>
          <Ul
            items={[
              <><S>Vinculación entre roles:</S> un padre queda vinculado a la escuela donde inscribe a su hijo; un deportista es visible para el entrenador de su equipo.</>,
              <><S>Roles adicionales:</S> si agregas un rol, los datos ya entregados pueden reutilizarse para pre-llenar el nuevo perfil.</>,
              <><S>Historial unificado:</S> asistencia, pagos e inscripciones quedan asociados a la cuenta y se ven desde cualquier rol activo, solo por quien tenga permiso.</>,
              <><S>Directorio deportivo:</S> los perfiles de escuelas, entrenadores y organizadores pueden aparecer en «Explorar» solo con la información que cada uno decida hacer visible.</>,
            ]}
          />

          <p className="font-medium text-foreground mt-4">Finalidades secundarias (opcionales; puedes oponerte sin perder el servicio)</p>
          <Ul
            items={[
              'Comunicaciones promocionales y novedades de SportMaps, con consentimiento previo y revocable.',
              'Mejorar la Plataforma con análisis agregado y anonimizado de uso.',
              'Encuestas de satisfacción y recomendaciones de contenido, escuelas o eventos según tu actividad.',
            ]}
          />
          <p className="mt-3 text-[#8a3a00] bg-orange-50 border border-orange-200 rounded-lg p-3">
            <strong>SportMaps no vende, alquila ni comercializa datos personales, no los usa para publicidad de terceros y no los entrega a centrales de riesgo.</strong>
          </p>
        </Section>

        <Section title="4. Datos sensibles">
          <p>
            Conforme al artículo 5 de la Ley 1581 de 2012, la información sobre salud (alergias, condiciones médicas, EPS, tipo de sangre, limitaciones físicas, valoraciones clínicas o de bienestar) y los datos biométricos son datos sensibles. Ningún dato sensible es obligatorio: <S>puedes no suministrarlo</S>; la omisión solo puede limitar la capacidad de la escuela para actuar con seguridad ante una emergencia.
          </p>
          <p className="mt-2">
            Solo se tratan con autorización <S>expresa, previa e informada</S> del titular o, tratándose de menores, de su representante legal; para las finalidades de seguridad y salud en la práctica deportiva, y con acceso restringido por rol. No se usan para publicidad, perfilamiento comercial ni se comparten con terceros distintos de los encargados descritos en la Sección 8 y los estrictamente necesarios para atender una emergencia.
          </p>
          <p className="mt-2">
            SportMaps <S>no recolecta huellas dactilares ni plantillas biométricas</S> en el estado actual de la Plataforma. Si en el futuro se habilitara un lector biométrico, se informará previamente y se pedirá una autorización específica.
          </p>
        </Section>

        <Section title="5. Cómo obtenemos y conservamos tu autorización">
          <Ul
            items={[
              <><S>Al registrarte:</S> mediante la casilla obligatoria de aceptación de esta Política y de los Términos y Condiciones. Conservamos la evidencia de la aceptación asociada a tu cuenta (marca de la casilla en el registro y fecha de creación de la cuenta).</>,
              <><S>Inscripciones a eventos:</S> al confirmar, autorizas compartir tus datos con el organizador.</>,
              <><S>SportMaps Pay y pasarelas:</S> las escuelas aceptan condiciones adicionales al activarlas y queda registro de quién y cuándo.</>,
              <><S>WhatsApp:</S> la conversación la inicia el titular, o la escuela cuenta con su consentimiento para los avisos; el titular puede escribir <S>STOP</S> para dejar de recibir mensajes automatizados.</>,
              <><S>Datos de menores y datos sensibles:</S> autorización del representante legal (Sección 6), solicitada por la escuela o por SportMaps al momento de registrar al menor.</>,
              <><S>Comunicaciones promocionales:</S> consentimiento separado, opcional y revocable.</>,
            ]}
          />
          <p className="mt-2">
            Puedes solicitar prueba de tu autorización escribiendo a <Mail />. Cuando modifiquemos de manera sustancial las finalidades, te pediremos una nueva autorización por aviso en la Plataforma o por correo.
          </p>
        </Section>

        <Section title="6. Niñas, niños y adolescentes">
          <p>
            Conforme al artículo 7 de la Ley 1581 de 2012 y el artículo 12 del Decreto 1377 de 2013, el tratamiento de datos de menores es excepcional: debe responder y respetar su <S>interés superior</S> y asegurar el respeto de sus derechos fundamentales, y se hace con autorización de su representante legal, escuchando la opinión del menor según su madurez.
          </p>
          <Box>
            <p>
              <S>Los menores no tienen cuenta propia en SportMaps.</S> La Plataforma no está dirigida a niños: el registro exige fecha de nacimiento y solo admite mayores de edad. Los menores existen como deportistas a cargo del perfil de su padre, madre o acudiente, quien inicia sesión, consulta la información, autoriza su tratamiento y paga a la escuela. El menor no recibe credenciales ni comunicaciones directas de SportMaps.
            </p>
          </Box>
          <p className="mt-3">Al registrar a un menor, el acudiente declara bajo la gravedad del juramento que:</p>
          <Ul
            items={[
              'Es padre, madre o representante legal del menor y tiene facultad para autorizar el tratamiento de sus datos.',
              'Ha escuchado la opinión del menor cuando su edad y madurez lo permiten.',
              'Autoriza de forma expresa el tratamiento descrito en esta Política, incluidos los datos sensibles de salud que decida registrar.',
            ]}
          />
          <p className="mt-3 font-medium text-foreground">Qué hacemos y qué no hacemos con datos de menores</p>
          <Ul
            items={[
              <>Los usamos para: asistencia y rendimiento deportivo, reportes para el acudiente y la escuela, inscripción a eventos, cobros a cargo del acudiente y atención en emergencias.</>,
              <><S>No</S> los usamos para publicidad, perfilamiento comercial, venta ni para entrenar modelos de IA.</>,
              <>Se muestran solo a quienes tienen permiso por rol: el acudiente, el personal de la escuela y los entrenadores de su equipo. La información de salud se restringe a quien la necesita.</>,
              <>Las funciones de IA reciben el mínimo de datos necesario (Sección 8.2). Las integraciones con asistentes externos (Sección 8.3) <S>no exponen fichas individuales de menores</S> en su primera fase.</>,
              <>Los datos de menores en eventos se comparten con el organizador solo en lo necesario para inscribirlos y verificar su identidad.</>,
            ]}
          />
          <p className="mt-3">
            <S>Responsabilidad de la escuela:</S> cuando la escuela registra o importa deportistas menores (por ejemplo, desde una hoja de matrícula), ella es la responsable y debe contar con la autorización del representante legal antes de cargar los datos. El representante legal puede revocar la autorización o pedir la supresión en cualquier momento escribiendo a <Mail /> o a su escuela.
          </p>
        </Section>

        <Section title="7. Con quién compartimos los datos">
          <p>Compartimos datos personales únicamente en los siguientes casos:</p>

          <div className="mt-3 space-y-3">
            <div className="bg-muted/30 rounded-lg p-3">
              <p className="font-medium text-foreground">Dentro de la Plataforma (entre usuarios, según su rol)</p>
              <Ul
                items={[
                  'Las escuelas ven los datos de los deportistas inscritos y de sus acudientes.',
                  'Los entrenadores ven los de los deportistas de sus equipos.',
                  'Los acudientes ven los de sus hijos y de las escuelas donde están inscritos.',
                  'Los organizadores ven los de los deportistas y delegaciones inscritos en sus eventos.',
                  'Los perfiles públicos de escuelas y organizadores son visibles en «Explorar».',
                ]}
              />
            </div>

            <div className="bg-muted/30 rounded-lg p-3">
              <p className="font-medium text-foreground">Proveedores que tratan datos por cuenta de SportMaps (subencargados)</p>
              <Ul
                items={[
                  <><S>Supabase:</S> base de datos, autenticación y almacenamiento de archivos.</>,
                  <><S>Vercel</S> y <S>Render:</S> alojamiento de la aplicación web y de los servicios de backend.</>,
                  <><S>Resend:</S> correos transaccionales.</>,
                  <><S>Sentry:</S> monitoreo de errores técnicos (con datos minimizados).</>,
                  <><S>Google Firebase:</S> notificaciones push.</>,
                  <><S>Meta Platforms:</S> WhatsApp Business Platform, cuando la escuela habilita el canal.</>,
                  <><S>Anthropic (Claude), Google (Gemini), Groq y OpenAI:</S> inteligencia artificial para leer comprobantes y hojas de matrícula y para Mapi (Sección 8.2).</>,
                ]}
              />
            </div>

            <div className="bg-muted/30 rounded-lg p-3">
              <p className="font-medium text-foreground">Pasarelas de pago</p>
              <p className="mt-1">
                <S>Wompi (Bancolombia), Mercado Pago</S> y las demás pasarelas que la escuela active (por ejemplo, <S>Efipay</S>, cuando se habilite) procesan los pagos como responsables o encargados independientes, según sus propios términos. SportMaps no recibe los datos completos de tu tarjeta. A la pasarela se le transmiten los datos mínimos para procesar el cobro (monto, referencia, datos de contacto del pagador).
              </p>
            </div>

            <div className="bg-muted/30 rounded-lg p-3">
              <p className="font-medium text-foreground">Por obligación legal</p>
              <Ul
                items={[
                  'Autoridades judiciales o administrativas colombianas cuando la ley lo exija.',
                  'La Superintendencia de Industria y Comercio (SIC) en ejercicio de sus funciones.',
                  'La DIAN para efectos tributarios y la UIAF en el marco del SARLAFT, cuando corresponda.',
                ]}
              />
            </div>
          </div>

          <p className="mt-3">
            Cada proveedor está sujeto a obligaciones de confidencialidad, seguridad y uso restringido de los datos a la prestación del servicio. Cuando hay un cambio relevante en los proveedores, actualizamos esta lista.
          </p>

          {/* 8.1 Canal de WhatsApp */}
          <H3>8.1. Canal de atención por WhatsApp</H3>
          <p>
            Cuando una escuela habilita el canal de WhatsApp, la atención se presta sobre la <S>WhatsApp Business Platform de Meta Platforms, Inc.</S> Funciona así:
          </p>
          <Ul
            items={[
              <><S>La conversación la inicia el titular.</S> SportMaps responde dentro de la ventana de servicio de 24 horas definida por Meta. Fuera de esa ventana solo se envían plantillas aprobadas por Meta y de contenido transaccional (avisos de cobro, confirmaciones de pago, resultado de la validación de un comprobante).</>,
              <><S>Qué se conserva:</S> el número de teléfono, el contenido de los mensajes y los archivos adjuntos (imágenes o PDF de comprobantes), para que la escuela revise, valide y deje trazabilidad del pago.</>,
              <><S>Lectura automatizada:</S> los comprobantes se procesan con los proveedores de IA de la Sección 8.2 para extraer monto, fecha y referencia y contrastarlos con el cobro.</>,
              <><S>Revocatoria:</S> escribe <S>STOP</S> en cualquier momento. La solicitud queda como estado permanente de la cuenta y se respeta en envíos posteriores.</>,
              <><S>Costos:</S> el costo de los mensajes corre por cuenta de la escuela y de su operador; SportMaps no cobra al titular por mensaje.</>,
              <><S>Cobranza:</S> los mensajes de cobro respetan las restricciones de horario y frecuencia que la ley impone a la gestión de cobro (Ley 2300 de 2023). La escuela es responsable de su uso.</>,
            ]}
          />

          {/* 8.2 Asistente con IA — agregado en la v2.2 (2026-10-04) porque el bot
              empezó a enviar al proveedor de IA el historial reciente de la
              conversación, incluido lo que la escuela escribió desde su celular.
              Eso es una transmisión de datos a un encargado fuera de Colombia y la
              Ley 1581 exige informarla de forma previa y expresa.
              Fuente de verdad técnica: bff/src/services/llm.service.ts (chat),
              ocr.service.ts (comprobantes) y enrollment-ocr.service.ts (matrículas).
              Si cambia un proveedor allá, cambia este texto.
              Lo de «no entrenar» se afirma SOLO de Anthropic, Groq y OpenAI porque sus
              términos de API lo garantizan (Groq y OpenAI verificados 2026-10-04;
              Anthropic agregado en la v2.3, 2026-10-29). De Google NO se afirma: sus
              términos solo lo garantizan en la modalidad PAGA de la API de Gemini y no
              está confirmado que la cuenta de SportMaps lo sea (v3.0: sigue sin afirmarse;
              si se confirma, agregar a Google). */}
          <H3>8.2. Mapi, el asistente automático con inteligencia artificial</H3>
          <p>
            Cuando una escuela activa a Mapi, algunas respuestas las redacta un sistema de <S>inteligencia artificial (IA)</S> y no una persona. Mapi siempre se presenta como <S>«asistente automático»</S> de la escuela. Mapi puede atender por WhatsApp y, para usuarios autenticados, <S>dentro de la Plataforma</S>, con acceso limitado a lo que el rol del usuario puede ver. La IA también se usa para leer comprobantes de pago y, cuando la escuela lo utiliza, fotos de hojas de matrícula.
          </p>

          <p className="font-medium text-foreground mt-3">Qué datos recibe el proveedor de IA</p>
          <Ul
            items={[
              <><S>Tu mensaje y el contexto reciente:</S> el mensaje que escribes y hasta los ocho mensajes anteriores de esa conversación en las últimas 24 horas, incluidos los que la escuela te haya escrito desde su teléfono.</>,
              <><S>La información que Mapi consulta para responderte:</S> el nombre de los deportistas a tu cargo, el estado de sus cobros (concepto, periodo, valor, vencimiento y pagos registrados), la información de la escuela (sedes, horarios, contacto) y los medios de pago publicados. Solo se consultan datos asociados al teléfono verificado con el que escribes o al rol con el que inicias sesión.</>,
              <><S>Comprobantes de pago:</S> la imagen o el PDF, para extraer valor, fecha, banco, referencia y cuenta de destino.</>,
              <><S>Hojas de matrícula:</S> la imagen se procesa para leer los datos del deportista y del acudiente. Puede contener <S>datos de menores y datos sensibles de salud</S> (EPS y tipo de sangre), que se tratan conforme a las Secciones 4 y 6.</>,
            ]}
          />

          <p className="font-medium text-foreground mt-3">Para qué se usan</p>
          <Ul
            items={[
              'Responder consultas sobre pagos, horarios y medios de pago de la escuela.',
              'Leer comprobantes y aplicarlos al cobro que corresponde.',
              'Pre-llenar la inscripción del deportista a partir de la hoja de matrícula, para que la escuela la revise.',
              'Enviar avisos relacionados con tus cobros y pagos.',
            ]}
          />
          <p className="mt-2">
            Estos datos no se usan para publicidad, no se venden, no se usan para crear perfiles distintos de tu relación con la escuela y <S>SportMaps no entrena modelos de IA con ellos</S>.
          </p>

          <p className="font-medium text-foreground mt-3">Proveedores de IA y procesamiento fuera de Colombia</p>
          <p>
            Usamos <S>Anthropic (Claude)</S>, <S>Google (Gemini)</S>, <S>Groq</S> y <S>OpenAI</S>, con conmutación automática: si uno no está disponible, la solicitud pasa al siguiente. Actúan como <S>encargados</S> y procesan los datos en servidores <S>fuera de Colombia</S>, principalmente en Estados Unidos. Es una transmisión internacional de datos (Sección 14). Mapi también responde a personas sin cuenta que escriben a la escuela para pedir información; en su primer mensaje se presenta como asistente automático y enlaza esta Política.
          </p>
          <p className="mt-2">
            Anthropic, Groq y OpenAI establecen en los términos de sus servicios de API que no usan los datos que reciben para entrenar ni mejorar sus modelos, salvo que el cliente lo autorice, y SportMaps no lo ha autorizado. Cada proveedor puede conservar temporalmente las solicitudes según sus términos para detectar abusos y garantizar el servicio (Groq y OpenAI declaran hasta 30 días). Respecto de Google no afirmamos esa garantía.
          </p>

          <p className="font-medium text-foreground mt-3">Decisiones automatizadas</p>
          <p>
            Si la escuela activó la <S>aprobación automática de comprobantes</S>, un comprobante cuyo valor no supere el tope definido por la escuela puede quedar aprobado sin revisión humana, siempre que la lectura coincida con el cobro. Si no coincide o hay dudas, queda para revisión de la escuela. Puedes pedir en cualquier momento que una persona de la escuela revise un pago o una respuesta de Mapi. Las respuestas de Mapi son informativas y pueden contener errores: el estado de cuenta que registra la escuela es el que vale.
          </p>

          <p className="font-medium text-foreground mt-3">Cómo hablar con una persona y ejercer tus derechos</p>
          <Ul
            items={[
              <>Toca <S>«Hablar con alguien»</S> o escribe que quieres hablar con una persona: la conversación pasa al equipo de la escuela.</>,
              <>Escribe <S>STOP</S> para dejar de recibir mensajes automatizados.</>,
              'Si no quieres que tus comprobantes pasen por lectura automática, pide a la escuela que registre tu pago manualmente.',
              <>Para conocer, actualizar, rectificar o suprimir tus datos o revocar la autorización, escribe a <Mail /> (Sección 11).</>,
            ]}
          />

          {/* 8.3 Conectores de IA (MCP) — v3.0. Aplica cuando se publique el conector. */}
          <H3>8.3. Conectores con asistentes de IA externos (MCP)</H3>
          <p>
            SportMaps puede ofrecer a las escuelas un conector para consultar su club desde asistentes de IA de terceros (por ejemplo, ChatGPT o Claude). Es <S>opcional</S> y solo lo activa el administrador de la escuela. Condiciones:
          </p>
          <Ul
            items={[
              <><S>Solo administradores.</S> El conector actúa con los permisos del administrador que lo autoriza, nunca con más; no hay acceso para padres, deportistas ni entrenadores.</>,
              <><S>Primera fase: solo lectura y datos agregados</S> (recaudo, cartera, asistencia por grupo). No expone fichas individuales de menores, información de salud, documentos de identidad ni teléfonos de acudientes. Donde sea necesario identificar a una persona, se devuelve el acudiente y no los datos del menor, y se enmascaran los datos de contacto.</>,
              <><S>Escrituras en fases posteriores</S> (por ejemplo registrar un pago o enviar un recordatorio), siempre con confirmación expresa del administrador.</>,
              <><S>Auditoría y control:</S> cada llamada queda registrada por escuela (quién, cuándo y qué herramienta) y el administrador puede revocar la conexión en cualquier momento.</>,
              <><S>Salida de datos:</S> la información que el conector entrega pasa al asistente de IA del administrador y queda sujeta a los términos de ese proveedor, sobre el cual SportMaps no tiene control. Recomendamos usar cuentas empresariales del proveedor con compromiso de no entrenamiento y no conectar cuentas personales de terceros.</>,
              <><S>Responsabilidad de la escuela:</S> la escuela, como responsable, decide si activa el conector y debe informar a su personal; SportMaps lo hace disponible como un servicio técnico bajo las instrucciones de la escuela.</>,
            ]}
          />
        </Section>

        <Section title="9. Seguridad de los datos y notificación de incidentes">
          <p>SportMaps aplica medidas técnicas, administrativas y organizativas razonables según el riesgo, entre ellas:</p>
          <Ul
            items={[
              'Cifrado en tránsito (TLS/HTTPS) en todas las comunicaciones.',
              'Almacenamiento en Supabase, infraestructura con certificaciones ISO 27001 y SOC 2 Type II declaradas por el proveedor.',
              'Control de acceso por roles con seguridad a nivel de fila (RLS): cada usuario solo ve la información que le corresponde.',
              'Contraseñas almacenadas con hash irreversible; llaves de pasarelas almacenadas cifradas.',
              'Datos de tarjetas procesados únicamente por la pasarela y nunca almacenados por SportMaps.',
              'Separación de credenciales de servicio, revisión de seguridad de cambios de permisos y pruebas periódicas de las reglas de acceso.',
              'Copias de respaldo gestionadas por el proveedor de base de datos y monitoreo de errores y eventos técnicos.',
            ]}
          />
          <p className="mt-2">
            Ningún sistema es infalible. Si ocurre un incidente que comprometa gravemente datos personales, SportMaps lo informará al Cliente responsable <S>sin demora injustificada y, como regla, dentro de las 72 horas siguientes a que lo confirme</S>, y a los titulares afectados y a la Superintendencia de Industria y Comercio (SIC) en los términos de la normativa vigente, indicando qué ocurrió, qué datos se afectaron y qué medidas se tomaron. Los incidentes se reportan al Registro Nacional de Bases de Datos cuando esta obligación aplique.
          </p>
        </Section>

        <Section title="10. Derechos del titular">
          <p>Como titular de datos personales tienes derecho a:</p>
          <Ul
            items={[
              <><S>Conocer</S> los datos que tratamos y su finalidad.</>,
              <><S>Actualizar</S> y <S>rectificar</S> datos inexactos o incompletos.</>,
              <><S>Solicitar prueba</S> de la autorización otorgada.</>,
              <><S>Ser informado</S> sobre el uso que se da a tus datos.</>,
              <><S>Revocar</S> la autorización y/o <S>solicitar la supresión</S> cuando no se respeten los principios o no sean necesarios, salvo deber legal o contractual de conservarlos.</>,
              <><S>Acceder gratuitamente</S> a tus datos al menos una vez al mes calendario o cuando haya cambios sustanciales de esta Política.</>,
              <><S>Presentar quejas</S> ante la Superintendencia de Industria y Comercio (SIC).</>,
              <><S>Oponerte</S> a las finalidades secundarias y a recibir comunicaciones promocionales.</>,
            ]}
          />
          <p className="mt-2">
            El representante legal de un menor ejerce estos derechos en su nombre. La revocatoria de la autorización y la supresión no proceden cuando exista un deber legal o contractual de conservar los datos (por ejemplo, registros contables, Sección 12).
          </p>
        </Section>

        <Section title="11. Procedimiento para consultas y reclamos">
          <p>Puedes presentar tu solicitud, personalmente o por medio de un representante acreditado, por estos canales:</p>
          <Ul
            items={[
              <>Correo electrónico: <Mail /></>,
              <>Línea de atención: <a href={SALES_PHONE_TEL} className="text-[#248223] hover:underline">{SALES_PHONE_DISPLAY}</a></>,
              'Comunicación escrita dirigida a SportMaps Technology S.A.S., Bogotá D.C.',
            ]}
          />
          <p className="mt-2">La solicitud debe incluir como mínimo:</p>
          <Ul
            items={[
              'Nombre completo del titular y documento de identidad (y, si actúa un representante, documento que acredite la representación).',
              'Correo o teléfono registrados en la Plataforma y medio para recibir respuesta.',
              'Descripción clara del derecho que se ejerce y de los hechos que lo motivan, con los documentos de soporte si los hay.',
            ]}
          />
          <p className="mt-3 font-medium text-foreground">Plazos (artículos 14 y 15 de la Ley 1581 de 2012)</p>
          <Ul
            items={[
              <><S>Consultas</S> (conocer o acceder a los datos): máximo <S>10 días hábiles</S>, prorrogables por 5 días hábiles más, con aviso de los motivos.</>,
              <><S>Reclamos</S> (corrección, actualización, supresión o revocatoria): máximo <S>15 días hábiles</S>, prorrogables por 8 días hábiles más. Si el reclamo está incompleto, te pediremos lo que falta dentro de los 5 días hábiles siguientes; transcurridos 2 meses sin respuesta tuya, se entenderá desistido.</>,
            ]}
          />
          <p className="mt-2">
            Solo podrás acudir a la SIC después de haber agotado este trámite ante SportMaps o ante el Cliente responsable.
          </p>
        </Section>

        <Section title="12. Conservación, vigencia de las bases de datos y eliminación">
          <p>
            Las bases de datos de SportMaps tienen una vigencia igual al tiempo que dure la relación con el titular o con el Cliente, más los plazos que exija la ley. Conservamos los datos mientras la cuenta esté activa. Tras eliminarla:
          </p>
          <Ul
            items={[
              <>Los datos personales se eliminan o anonimizan en un plazo de <S>30 días hábiles</S>, salvo que la ley exija conservarlos.</>,
              <>Los registros contables, financieros y fiscales se conservan por <S>10 años</S> (Código de Comercio y Estatuto Tributario).</>,
              'Los registros de aceptación se conservan durante el término de prescripción de las acciones correspondientes.',
              'Los datos anonimizados, sin posibilidad de reidentificación, pueden conservarse para fines estadísticos.',
              'Los datos requeridos por orden de autoridad se conservan por el término que esta disponga.',
              <>Cuando una <S>escuela</S> termina su suscripción, mantiene acceso para exportar sus datos durante 30 días; después, SportMaps elimina o devuelve los datos que trató como encargado, según las instrucciones de la escuela, salvo obligación legal de conservarlos.</>,
            ]}
          />
          <p className="mt-2">
            En los proveedores de IA se aplican los plazos de la Sección 8.2. Los mensajes, comprobantes y hojas de matrícula se conservan junto con la conversación y el pago para trazabilidad de la escuela.
          </p>
          <Box>
            <p className="font-medium text-foreground">Cómo pedir la eliminación de tu cuenta</p>
            <p className="mt-2">
              Desde la aplicación: <S>Ajustes → Seguridad → Zona de peligro → Eliminar cuenta</S>. Al confirmar, cancelamos de inmediato tus cobros recurrentes y desactivamos tus medios de pago; el borrado se ejecuta a los 30 días y puedes cancelar la solicitud dentro de ese plazo. Sin instalar la aplicación:{' '}
              <Link to="/eliminar-cuenta" className="text-[#248223] hover:underline">sportmaps.co/eliminar-cuenta</Link>.
            </p>
          </Box>
        </Section>

        <Section title="13. Cookies y tecnologías de rastreo en la aplicación">
          <Ul
            items={[
              <><S>Cookies y tokens de sesión:</S> estrictamente necesarios para autenticarte; se eliminan al cerrar sesión.</>,
              <><S>Almacenamiento local:</S> preferencias como tema e idioma, en tu dispositivo.</>,
              <><S>Monitoreo técnico:</S> registros de errores y rendimiento con datos minimizados.</>,
            ]}
          />
          <p className="mt-2">
            En la aplicación <S>no utilizamos</S> cookies de rastreo publicitario ni píxeles de redes publicitarias. El sitio público <span className="text-foreground">sportmaps.co</span> puede usar herramientas de analítica propias, que se describen en su propio aviso de cookies.
          </p>
        </Section>

        <Section title="14. Transmisión y transferencia internacional de datos">
          <p>
            Los proveedores de la Sección 8 tienen servidores fuera de Colombia, principalmente en <S>Estados Unidos</S> y <S>Brasil</S> y, para algunos servicios, en la <S>Unión Europea</S>. Cuando SportMaps envía datos a un proveedor para que los trate por su cuenta se trata de una <S>transmisión</S> (artículo 2.2.2.25.5.2 del Decreto 1074 de 2015), amparada en el contrato con cada encargado y en tu autorización expresa e informada, que otorgas al aceptar esta Política. Si un tercero los recibe como responsable propio (por ejemplo, una pasarela de pagos), se trata de una <S>transferencia</S> y se rige por el artículo 26 de la Ley 1581 de 2012.
          </p>
          <p className="mt-2">
            Cuando el país de destino no figura entre los que la SIC considera con nivel adecuado de protección, la operación se ampara en tu autorización expresa e informada, en la ejecución del contrato en que eres parte y en cláusulas contractuales con el proveedor que restringen el uso de los datos a prestar el servicio. Lo que cada proveedor de IA garantiza sobre entrenamiento y conservación está en la Sección 8.2.
          </p>
        </Section>

        <Section title="15. Cambios en esta Política">
          <p>
            Podemos actualizar esta Política. Informaremos los cambios relevantes por correo electrónico al email registrado y con un aviso visible en la Plataforma, y actualizaremos la fecha y la versión de este documento. Si cambian sustancialmente las finalidades, solicitaremos una nueva autorización. La versión vigente siempre está en{' '}
            <Link to="/politica-de-privacidad" className="text-[#248223] hover:underline">app.sportmaps.co/politica-de-privacidad</Link>. Conservamos las versiones anteriores y la fecha en que estuvieron vigentes.
          </p>
        </Section>

        <Section title="16. Contacto y autoridad de control">
          <p>
            <S>Oficial de Protección de Datos — SportMaps Technology S.A.S.</S><br />
            Bogotá D.C., Colombia<br />
            <Mail /><br />
            Línea de atención: <a href={SALES_PHONE_TEL} className="text-[#248223] hover:underline">{SALES_PHONE_DISPLAY}</a>
          </p>
          <p className="mt-3">
            Si consideras que se vulneraron tus derechos, puedes presentar una queja ante la <S>Superintendencia de Industria y Comercio (SIC)</S>, autoridad de protección de datos personales en Colombia:{' '}
            <a href="https://www.sic.gov.co" target="_blank" rel="noopener noreferrer" className="text-[#248223] hover:underline">www.sic.gov.co</a>.
          </p>
        </Section>

        <div className="border-t pt-6 text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} SportMaps Technology S.A.S. · Política de Tratamiento de Datos Personales conforme a la Ley 1581 de 2012 · Colombia<br />
          Versión {VERSION} · {FECHA}
        </div>
      </div>
    </div>
  );
}
