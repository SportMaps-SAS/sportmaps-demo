import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, FileText } from 'lucide-react';
import { SALES_PHONE_TEL, SALES_PHONE_DISPLAY } from '@/lib/salesContact';
import { LEGAL_VERSIONS, LEGAL_FECHAS } from '@/lib/legalVersions';

/**
 * Términos y Condiciones — v3.0 (2026-12-16).
 *
 * v3.0 (reescritura de fondo, revisión «abogado comercial»). La v2.0 (abril 2026) no
 * cubría: suscripción de las escuelas, Mapi/IA y decisiones automatizadas, WhatsApp,
 * SportMaps Pay, conectores MCP, ni el contrato de ENCARGO de datos con las escuelas
 * (Anexo A), y se contradecía con la Política en menores. También se acotó la cláusula de
 * riesgos deportivos (la v2.0 pedía una renuncia «irrevocable» incluso por muerte, que es
 * muy probablemente ineficaz frente al Estatuto del Consumidor y a menores).
 *
 * ANTES DE PUBLICAR confirmar con el abogado:
 *  [ ] NIT/domicilio (hoy «en trámite»).
 *  [ ] Modelo de dinero de SportMaps Pay y de Efipay (§7): si SportMaps llegara a recibir y
 *      dispersar fondos, esa cláusula y el régimen aplicable cambian (captación/agregador).
 *  [ ] Cifra del tope de responsabilidad (§16) y plazo de aviso de incidente (Anexo A).
 *  [ ] Ley 1480 (retracto) frente a la suscripción mensual de las escuelas.
 *  [ ] Que la landing (sportmaps.co) enlace a ESTA versión: hoy hay otra copia de 742 líneas.
 */

const VERSION = LEGAL_VERSIONS.terms;
const FECHA = LEGAL_FECHAS.terms;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-lg font-semibold text-foreground mb-3">{title}</h2>
      {children}
    </section>
  );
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
const P = ({ children }: { children: ReactNode }) => <p className="mt-2">{children}</p>;
const Privacy = () => (
  <Link to="/politica-de-privacidad" className="text-[#248223] hover:underline font-medium">Política de Tratamiento de Datos Personales</Link>
);

export default function TermsPage() {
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
              <FileText className="h-5 w-5 text-primary" />
            </div>
            <h1 className="text-3xl font-bold tracking-tight">Términos y Condiciones de Uso</h1>
          </div>
          <p className="text-muted-foreground text-sm">Última actualización: {FECHA} · Versión {VERSION}</p>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-10 space-y-8 text-sm text-muted-foreground leading-relaxed">

        <Box>
          <p>
            Estos Términos y Condiciones (los <S>«Términos»</S>) son un contrato entre tú (el <S>«Usuario»</S>) y <S>SportMaps Technology S.A.S.</S> (<S>«SportMaps»</S>) que regula el acceso y uso de <a href="https://sportmaps.co" target="_blank" rel="noopener noreferrer" className="text-[#248223] hover:underline">sportmaps.co</a>, de app.sportmaps.co y de las aplicaciones móviles asociadas (la <S>«Plataforma»</S>). Al registrarte, marcar la casilla de aceptación o usar la Plataforma declaras que los leíste, los entendiste y los aceptas, junto con la <Privacy /> (la <S>«Política»</S>).
          </p>
          <p className="mt-2">
            Si usas la Plataforma en nombre de una escuela, academia, club, organizador u otra entidad (un <S>«Cliente»</S>), declaras que tienes autoridad para obligarla.
          </p>
        </Box>

        <Section title="1. Documentos que forman parte del contrato">
          <Ul
            items={[
              'Estos Términos, incluido el Anexo A (contrato de transmisión de datos entre SportMaps y los Clientes).',
              <>La <Privacy />, que explica qué datos tratamos y por qué.</>,
              'Las condiciones del plan contratado por el Cliente y de las funciones opcionales que active (por ejemplo SportMaps Pay, WhatsApp, Mapi o conectores de IA), que se aceptan al activarlas.',
            ]}
          />
          <P>
            Si hay contradicción, prevalece el Anexo A en lo que se refiere al tratamiento de datos personales que el Cliente carga en la Plataforma, y la Política en lo demás sobre datos personales.
          </P>
        </Section>

        <Section title="2. Capacidad y aceptación">
          <Ul
            items={[
              <>Para crear una cuenta debes ser <S>mayor de 18 años</S> o actuar como representante legal de una persona jurídica.</>,
              <><S>Los menores de edad no tienen cuenta propia.</S> Existen en la Plataforma únicamente como deportistas a cargo del perfil de su padre, madre o acudiente, que es quien los registra, autoriza el tratamiento de sus datos y paga (Política, Sección 6).</>,
              'La aceptación es obligatoria, expresa, previa e informada. SportMaps conserva evidencia de ella asociada a tu cuenta. Si publicamos una versión nueva con cambios sustanciales, podremos pedirte que la aceptes de nuevo para seguir usando la Plataforma.',
            ]}
          />
        </Section>

        <Section title="3. Qué es SportMaps y qué no es">
          <p>
            SportMaps es una plataforma tecnológica de gestión deportiva que conecta escuelas, academias, entrenadores, familias, deportistas, organizadores de eventos, profesionales de bienestar y tiendas. Según el rol, ofrece, entre otras, funciones de gestión de deportistas, equipos y sedes; cobros y conciliación; asistencia; evaluaciones y reportes; comunicaciones; reservas; eventos y directorio deportivo.
          </p>
          <Box tone="orange">
            <p>
              <S>SportMaps es un proveedor de tecnología.</S> No presta servicios de entrenamiento ni de salud, no es una escuela ni un organizador de eventos, no vende los servicios de los Clientes y <S>no es una entidad financiera</S>. La relación deportiva, de matrícula y de cobro es entre cada familia y su escuela.
            </p>
          </Box>
          <P>
            SportMaps puede agregar, modificar o retirar funciones, y no garantiza la disponibilidad permanente de ninguna escuela, entrenador, evento o tercero que aparezca en la Plataforma.
          </P>
        </Section>

        <Section title="4. Cuenta, roles y seguridad">
          <Ul
            items={[
              'Entrega información veraz, completa y actualizada, y selecciona el rol que corresponde a tu actividad real.',
              'Eres responsable de tu contraseña y de lo que ocurra bajo tu cuenta, y debes avisarnos de inmediato si sospechas un uso no autorizado.',
              'No compartas tu cuenta ni crees cuentas duplicadas. Podemos fusionar o suspender cuentas duplicadas o fraudulentas.',
              'Los roles institucionales (escuela, organizador, tienda) implican que declaras tener autoridad legal para representar a la entidad.',
              'Al elegir un rol aceptas que tus datos se traten según las funciones de ese rol (Política, Sección 3), incluida la visibilidad de tu perfil para usuarios autorizados.',
            ]}
          />
          <P>
            SportMaps puede pedir comprobantes adicionales, rechazar o cancelar registros y suspender cuentas que incumplan estos Términos, entreguen información falsa o presenten actividad fraudulenta, aplicando el procedimiento de la Sección 17.
          </P>
        </Section>

        <Section title="5. Obligaciones del Cliente (escuelas, academias, entrenadores y organizadores)">
          <p>El Cliente es el <S>responsable del tratamiento</S> de los datos que carga en la Plataforma y se obliga a:</p>
          <Ul
            items={[
              <><S>Contar con autorización válida</S> de los titulares o, tratándose de menores, de sus representantes legales, antes de registrarlos o importarlos, incluida la autorización específica para datos sensibles (salud) y para el uso de imagen. Debe poder demostrarlo a SportMaps y a la autoridad si se lo piden.</>,
              <>Cargar solo los datos necesarios para la gestión deportiva y no usarlos para fines distintos, ni venderlos, ni usarlos para publicidad de terceros.</>,
              <>Tener su propia política de tratamiento de datos, atender las consultas y reclamos de sus titulares y trasladar a SportMaps las instrucciones necesarias.</>,
              <>Asignar permisos por rol con criterio de mínimo acceso, especialmente sobre datos de menores y de salud, y retirar el acceso de quien deje de trabajar con él.</>,
              <>Aplicar medidas de protección infantil en su operación (verificación del personal que trabaja con menores, supervisión y canales de reporte) y cumplir las normas deportivas, de salud y seguridad que le sean aplicables.</>,
              <>Cumplir, en el cobro de cartera por la Plataforma o por WhatsApp, las reglas de gestión de cobro, incluidos los horarios y la frecuencia de contacto permitidos (Ley 2300 de 2023), y no amenazar ni exponer a deudores o a menores.</>,
              <>Fijar sus propios precios, reglamentos, políticas de cancelación, reposición, mora y reembolsos, informarlos a las familias y cumplirlos. SportMaps solo ofrece las herramientas para aplicarlos.</>,
              <>Responder por sus obligaciones tributarias, de facturación y laborales, incluida la facturación electrónica de los servicios que presta.</>,
            ]}
          />
          <P>
            Si el Cliente carga datos sin autorización, SportMaps podrá suspender el tratamiento y el Cliente responderá frente a los titulares, a las autoridades y a SportMaps por los perjuicios que ello cause.
          </P>
        </Section>

        <Section title="6. Planes, suscripción y facturación (Clientes)">
          <Ul
            items={[
              <><S>Planes y precios:</S> los vigentes se publican en sportmaps.co. Los planes limitan el número de deportistas activos y las funciones incluidas. Los precios se expresan en pesos colombianos y pueden no incluir IVA ni impuestos.</>,
              <><S>Plan gratuito:</S> puede tener límites de deportistas y funciones y modificarse con aviso previo.</>,
              <><S>Cobro:</S> la suscripción se cobra por adelantado, mensual o anualmente, según el plan. La suscripción anual se paga en una sola cuota con el descuento publicado.</>,
              <><S>Cambio de plan:</S> puedes subir de plan en cualquier momento; bajar o cancelar aplica al siguiente periodo de facturación. Si superas el límite de deportistas de tu plan, podremos pedir el cambio de plan o limitar el alta de nuevos deportistas.</>,
              <><S>Mora:</S> si el pago de la suscripción falla, te avisaremos y podremos suspender funciones de pago o de comunicaciones tras el plazo que se te informe. No borramos tus datos por mora; los conservamos según la Sección 17.</>,
              <><S>Cambios de precio:</S> los comunicaremos con al menos 30 días de anticipación y se aplicarán desde el siguiente periodo.</>,
              <><S>Reembolsos:</S> los pagos de suscripción no son reembolsables por periodos parcialmente usados, salvo lo que la ley reconozca o lo que SportMaps acuerde por escrito.</>,
              <><S>Facturación:</S> el Cliente entrega datos fiscales correctos; SportMaps factura electrónicamente conforme a la ley.</>,
            ]}
          />
        </Section>

        <Section title="7. Pagos, SportMaps Pay y pasarelas">
          <Ul
            items={[
              <>Los pagos en línea los procesan <S>pasarelas de pago de terceros</S> (por ejemplo, Wompi, Mercado Pago y, cuando se habilite, Efipay) y los medios que ellas soportan (tarjetas, PSE, Nequi, Bre-B, efectivo, etc.). Se rigen por los términos de cada pasarela.</>,
              <>SportMaps <S>no almacena</S> datos completos de tarjetas. SportMaps actúa como proveedor tecnológico que conecta la cuenta de la escuela con la pasarela; el modelo de abono de fondos es el de la pasarela y la cuenta que la escuela haya configurado.</>,
              <>El Cliente es responsable de abrir y mantener su cuenta ante la pasarela (incluido el proceso de conocimiento del cliente que esta exija), de sus llaves y de sus comisiones con ella.</>,
              <>Si la Plataforma aplica un recargo o comisión por el pago en línea (por ejemplo, un porcentaje de SportMaps Pay), el Cliente define quién lo asume dentro de lo que permita la ley, y el valor se muestra a quien paga <S>antes</S> de confirmar el pago.</>,
              <>Los pagos manuales (transferencias, consignaciones, efectivo) quedan sujetos a validación por la escuela. Los comprobantes pueden leerse con IA (Sección 9), pero el estado de cuenta que registra la escuela es el que vale.</>,
              <>Los reembolsos, devoluciones y contracargos de mensualidades, inscripciones o eventos son responsabilidad de la escuela u organizador y se rigen por sus políticas y por la pasarela. Algunas pasarelas solo permiten reversar ciertos medios de pago.</>,
              <>Si un cobro automático falla por causas imputables al pagador (vencimiento, fondos insuficientes), este sigue debiendo el valor.</>,
              <>El Cliente es responsable de la facturación y de los impuestos de sus cobros. SportMaps podrá facturar por separado sus propias comisiones o servicios.</>,
            ]}
          />
        </Section>

        <Section title="8. WhatsApp y otras comunicaciones">
          <Ul
            items={[
              <>El canal de WhatsApp usa la <S>WhatsApp Business Platform de Meta</S>, sujeta a las políticas de Meta (plantillas aprobadas, ventana de 24 horas y límites de calidad). Meta puede limitar o suspender números que reciban reportes.</>,
              <>El Cliente es responsable de tener el consentimiento de sus contactos para los avisos que envíe, de respetar la solicitud <S>STOP</S> y de que el contenido sea veraz y lícito.</>,
              <>El costo de los mensajes de WhatsApp lo asume el Cliente según el plan y las tarifas de Meta, salvo que su plan indique que los incluye.</>,
              <>Los avisos transaccionales (cobros, confirmaciones, resultado de un comprobante) y las comunicaciones promocionales se tratan por separado, y estas últimas solo con consentimiento.</>,
              <>También aceptas recibir avisos de la Plataforma por correo, notificación push, SMS o WhatsApp, según los datos que registraste.</>,
            ]}
          />
        </Section>

        <Section title="9. Inteligencia artificial: Mapi, lectura de comprobantes y decisiones automatizadas">
          <Ul
            items={[
              <><S>Qué es:</S> Mapi es un asistente automático con IA que responde a familias y a usuarios autenticados, y la IA también lee comprobantes de pago y hojas de matrícula. La Política (Sección 8.2) explica qué datos recibe y qué proveedores se usan.</>,
              <><S>Es informativa y puede equivocarse.</S> Las respuestas de Mapi y las lecturas de comprobantes pueden contener errores. No sustituyen el estado de cuenta oficial de la escuela ni son asesoría médica, legal o financiera.</>,
              <><S>Aprobación automática:</S> es opcional y la activa el Cliente, que define el tope de valor. El Cliente asume la responsabilidad de los pagos aprobados dentro de esa regla y debe revisar las excepciones. SportMaps responde por el correcto funcionamiento técnico de la regla, no por la veracidad de un comprobante falso o alterado.</>,
              <><S>Supervisión humana:</S> toda persona puede pedir que un humano de la escuela revise un pago o una respuesta de Mapi.</>,
              <><S>Uso permitido:</S> no intentes manipular a Mapi, extraer datos de otros usuarios ni usarla para fines ilícitos. No subas a la IA contenidos que no tengas derecho a tratar.</>,
              <><S>Proveedores externos:</S> la IA depende de terceros fuera de Colombia; su disponibilidad no está garantizada y podemos cambiar de proveedor informándolo en la Política.</>,
            ]}
          />
        </Section>

        <Section title="10. Conectores con asistentes de IA externos (MCP) e integraciones por API">
          <Ul
            items={[
              <>Son <S>funciones opcionales</S> que solo puede activar el administrador de la escuela, y actúan con los permisos de quien las autoriza.</>,
              <>La primera fase es de <S>solo lectura y datos agregados</S> y no expone fichas individuales de menores, datos de salud ni documentos de identidad. Las funciones de escritura, cuando existan, requieren confirmación expresa antes de cada cambio.</>,
              <>La información entregada al asistente de IA queda sujeta a los términos de su proveedor, que SportMaps no controla. El administrador debe usar cuentas empresariales del proveedor, no compartirlas y revocar la conexión cuando deje de necesitarla.</>,
              <>SportMaps puede registrar cada llamada (quién, cuándo y qué herramienta), limitar la frecuencia de uso y suspender una conexión que represente riesgo.</>,
              <>No puedes usar conectores o la API para extracción masiva de datos, para construir bases de datos paralelas ni para eludir los permisos por rol.</>,
            ]}
          />
        </Section>

        <Section title="11. Reservas, cancelaciones y asistencia">
          <P>
            Cada escuela o entrenador define sus políticas de reserva, cancelación, inasistencia y reposición, y las aplica con las herramientas de la Plataforma. SportMaps no es responsable de su contenido ni de las consecuencias de aplicarlas. Cualquier cargo por cancelación tardía o inasistencia lo define la escuela, debe estar publicado previamente y solo se cobra con la forma de pago que el usuario haya autorizado. Si una clase se cancela por fuerza mayor o causas ajenas a SportMaps, no hay reposición económica a cargo de SportMaps.
          </P>
        </Section>

        <Section title="12. Eventos deportivos">
          <p>Los organizadores que publican eventos se obligan a:</p>
          <Ul
            items={[
              'Entregar información veraz (fecha, sede, categorías, precios, reglamento) y contar con permisos, licencias y seguros.',
              'Usar los datos de los inscritos solo para la gestión y logística del evento, sin marketing directo, reventa ni otros fines.',
              'Atender directamente las solicitudes, quejas y reembolsos de los participantes.',
            ]}
          />
          <P>
            Quienes se inscriben aceptan que sus datos y documentos de identidad se compartan con el organizador, deben cumplir el reglamento y son responsables de verificar que tienen condiciones físicas y médicas adecuadas. SportMaps no responde por la cancelación o modificación de eventos de terceros.
          </P>
        </Section>

        <Section title="13. Propiedad intelectual y datos">
          <Ul
            items={[
              <><S>De SportMaps:</S> la Plataforma, su software, diseño, marcas y contenidos son de SportMaps o de sus licenciantes. Te concedemos una licencia limitada, no exclusiva, intransferible y revocable para usarla según tu rol. No puedes copiarla, descompilarla, revenderla, hacer scraping ni crear obras derivadas.</>,
              <><S>Del Cliente:</S> los datos y contenidos que el Cliente carga (listados, fotos, logos, evaluaciones, comprobantes) siguen siendo suyos. Nos otorga la licencia necesaria para alojarlos y tratarlos como encargado para prestar el servicio (Anexo A).</>,
              <><S>Datos agregados:</S> SportMaps puede generar estadísticas agregadas y anonimizadas, sin posibilidad de identificar a personas ni a escuelas, para mejorar el producto y publicar indicadores generales.</>,
              <><S>Sugerencias:</S> las ideas que nos envíes pueden usarse sin obligación de compensación.</>,
            ]}
          />
        </Section>

        <Section title="14. Uso aceptable y conductas prohibidas">
          <p>No puedes usar la Plataforma para:</p>
          <Ul
            items={[
              'Publicar contenido falso, ilícito, ofensivo, discriminatorio o que viole derechos de terceros, en especial de menores.',
              'Acosar, amenazar o suplantar a otras personas o entidades.',
              'Acceder o intentar acceder a cuentas, datos o funciones que no te corresponden, eludir los controles de acceso por rol o probar vulnerabilidades sin autorización escrita de SportMaps.',
              'Introducir código malicioso, sobrecargar la infraestructura o interferir con otros usuarios.',
              'Enviar spam o usar datos de otros usuarios para fines no autorizados (marketing directo, reventa de bases de datos).',
              'Ceder, revender o transferir cuentas, cupos, reservas o inscripciones, salvo lo que el reglamento de la escuela permita.',
              'Usar la Plataforma para fines distintos de la gestión deportiva y educativa, o para actividades contrarias a la ley.',
            ]}
          />
          <P>
            La vulneración de seguridad puede dar lugar a responsabilidad civil y penal; SportMaps cooperará con las autoridades que lo requieran. Eres responsable de los daños que cause tu conducta o la de los menores y acompañantes a tu cargo mientras uses la Plataforma o instalaciones de terceros aliados.
          </P>
        </Section>

        <Section title="15. Riesgos deportivos">
          <Box tone="orange">
            <p>
              <strong>Lee esta sección con atención.</strong> La actividad física implica riesgos inherentes. SportMaps no presta la actividad: la prestan las escuelas, entrenadores y organizadores.
            </p>
          </Box>
          <P>
            Al participar en una actividad física, entrenamiento, clase o evento coordinado por medio de la Plataforma (la <S>«Actividad»</S>), el Usuario reconoce que existen riesgos inherentes a la práctica deportiva, incluidas lesiones. Declara que está en condiciones de participar o, tratándose de un menor, que su representante legal lo ha evaluado, que consultó un profesional de la salud cuando correspondía y que informó a la escuela las condiciones médicas relevantes. Los representantes legales supervisan a los menores a su cargo según las reglas de la escuela y mantienen actualizada su información de salud y de emergencia.
          </P>
          <P>
            En consecuencia, y <S>en la medida que la ley lo permite</S>, el Usuario acepta que SportMaps no responde por lesiones, daños o enfermedades derivados de la Actividad ni por la calidad, seguridad o idoneidad de las instalaciones o servicios de terceros, que son de exclusiva responsabilidad de quien los presta.
          </P>
          <P>
            Nada en estos Términos exonera ni limita la responsabilidad de SportMaps o de un tercero por <S>dolo o culpa grave</S>, ni los derechos irrenunciables de los consumidores y de los menores, ni la responsabilidad que la ley no permita excluir. Esta cláusula no es una renuncia general a reclamar los daños que la ley protege.
          </P>
        </Section>

        <Section title="16. Disponibilidad, garantías y limitación de responsabilidad">
          <Ul
            items={[
              <>La Plataforma se ofrece <S>«según disponibilidad»</S>. Hacemos esfuerzos razonables para mantenerla operativa, sin garantizar un servicio ininterrumpido ni libre de errores. Puede haber mantenimientos y fallas de terceros (Supabase, Vercel, Render, pasarelas, Meta, proveedores de IA, operadores de internet).</>,
              <>SportMaps no responde por: errores en la información que ingresan los usuarios o las escuelas; decisiones de escuelas, entrenadores, organizadores o acudientes; lucro cesante o daño emergente indirecto; productos o servicios de terceros; contenido de sitios enlazados; ni por incidentes de seguridad que no le sean atribuibles.</>,
              <>La responsabilidad total de SportMaps frente a un Cliente por un hecho relacionado con la Plataforma se limita, en la medida que la ley lo permita, al <S>valor efectivamente pagado por la suscripción en los 12 meses anteriores</S> al hecho que da lugar al reclamo. Este límite no aplica a dolo o culpa grave, a las obligaciones que la ley no permite limitar ni a los derechos de los consumidores.</>,
              <>Los casos de <S>fuerza mayor o caso fortuito</S> (desastres, pandemias, actos de autoridad, fallos masivos de internet, ciberataques que no sean atribuibles a una falta de diligencia de SportMaps, fallos de proveedores críticos) eximen de responsabilidad por el retraso o incumplimiento que causen, y SportMaps informará oportunamente y hará esfuerzos razonables para restablecer el servicio.</>,
            ]}
          />
        </Section>

        <Section title="17. Suspensión, terminación y datos al terminar">
          <Ul
            items={[
              <>SportMaps puede suspender o cancelar una cuenta por incumplimiento de los Términos, actividad fraudulenta, suplantación, documentos falsos, riesgo de seguridad u orden de autoridad. Cuando sea razonable, avisará antes y permitirá corregir.</>,
              <>Puedes cancelar tu cuenta en cualquier momento desde Ajustes o escribiendo a <a href="mailto:soporte@sportmaps.co" className="text-[#248223] hover:underline">soporte@sportmaps.co</a>. Al cancelar una suscripción, esta sigue activa hasta el final del periodo pagado.</>,
              <>Si el Cliente termina su suscripción o SportMaps la termina, el Cliente mantiene acceso por <S>30 días</S> para exportar sus datos. Después, SportMaps elimina o devuelve los datos tratados como encargado según el Anexo A, salvo lo que deba conservar por ley.</>,
              <>En una cancelación por incumplimiento grave no hay reembolso. En una cancelación decidida por SportMaps sin incumplimiento del Usuario, SportMaps podrá reembolsar proporcionalmente el servicio no usado.</>,
              <>La eliminación de datos personales se rige por la Política (Sección 12).</>,
            ]}
          />
        </Section>

        <Section title="18. Prevención de lavado de activos y cumplimiento">
          <P>
            Cuando la ley lo exija (Ley 1121 de 2006 y normas SARLAFT), el Usuario se obliga a entregar información veraz para el conocimiento del cliente, autoriza las verificaciones razonables y declara que el origen de los recursos que usa en la Plataforma es lícito. SportMaps puede reportar operaciones sospechosas a la UIAF o a las autoridades y abstenerse de ejecutarlas, sin responsabilidad por ello.
          </P>
        </Section>

        <Section title="19. Comunicaciones electrónicas">
          <P>
            El correo electrónico registrado, las notificaciones dentro de la Plataforma, los mensajes SMS, de WhatsApp y otros medios electrónicos son medios válidos para comunicaciones y notificaciones entre el Usuario y SportMaps (Ley 527 de 1999). Debes mantener actualizados tus datos de contacto; las notificaciones enviadas a los datos registrados se entienden realizadas.
          </P>
        </Section>

        <Section title="20. Modificaciones">
          <P>
            Podemos actualizar estos Términos. Los cambios relevantes se notificarán por correo electrónico o por aviso visible en la Plataforma con anticipación razonable (al menos 15 días cuando perjudiquen a un Cliente de suscripción), y la nueva versión indicará su fecha. Si no estás de acuerdo, puedes cancelar tu cuenta antes de que entre en vigor. Si sigues usando la Plataforma después, o cuando te pidamos aceptarlos, se entenderá que los aceptas. La versión vigente está en{' '}
            <Link to="/terminos-y-condiciones" className="text-[#248223] hover:underline">app.sportmaps.co/terminos-y-condiciones</Link>.
          </P>
        </Section>

        <Section title="21. Disposiciones generales">
          <Ul
            items={[
              <><S>Acuerdo completo:</S> estos Términos, el Anexo A, la Política y las condiciones de planes y funciones activadas reemplazan acuerdos previos sobre el mismo objeto.</>,
              <><S>Separabilidad:</S> si una cláusula se declara inválida, las demás siguen vigentes.</>,
              <><S>No renuncia:</S> no ejercer un derecho no implica renunciar a él.</>,
              <><S>Cesión:</S> SportMaps puede ceder el contrato a una sociedad afiliada o sucesora en una reorganización, sin afectar los derechos del Usuario; el Usuario no puede cederlo sin autorización escrita.</>,
              <><S>Idioma:</S> la versión en español es la que prevalece.</>,
            ]}
          />
        </Section>

        <Section title="22. Ley aplicable y solución de controversias">
          <P>
            Estos Términos se rigen por las leyes de la <S>República de Colombia</S>. Antes de acudir a la vía judicial, las partes intentarán una solución directa por los canales de soporte durante 30 días y, si no hay acuerdo, podrán acudir a conciliación. Las controversias serán resueltas por los jueces competentes de <S>Bogotá D.C.</S>, salvo que la ley disponga otro fuero. Esto no limita los derechos de los consumidores ante la Superintendencia de Industria y Comercio ni el derecho del titular de datos a presentar queja ante la SIC.
          </P>
        </Section>

        <Section title="23. Contacto">
          <p>
            <S>SportMaps Technology S.A.S.</S><br />
            Bogotá D.C., Colombia<br />
            <a href="mailto:legal@sportmaps.co" className="text-[#248223] hover:underline">legal@sportmaps.co</a> (asuntos legales) ·{' '}
            <a href="mailto:privacidad@sportmaps.co" className="text-[#248223] hover:underline">privacidad@sportmaps.co</a> (datos personales) ·{' '}
            <a href="mailto:soporte@sportmaps.co" className="text-[#248223] hover:underline">soporte@sportmaps.co</a> (soporte)<br />
            Línea de atención: <a href={SALES_PHONE_TEL} className="text-[#248223] hover:underline">{SALES_PHONE_DISPLAY}</a>
          </p>
        </Section>

        {/* ───────────────────────── ANEXO A ───────────────────────── */}
        <Section title="Anexo A. Contrato de transmisión de datos personales (SportMaps como Encargado)">
          <Box tone="muted">
            <p>
              Este Anexo se aplica a los datos personales que el Cliente (Responsable) carga, importa o genera en la Plataforma, y que SportMaps trata como <S>Encargado</S> (artículo 2.2.2.25.5.2 del Decreto 1074 de 2015). Se entiende aceptado por el Cliente al aceptar los Términos.
            </p>
          </Box>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.1. Objeto, duración y naturaleza</h3>
          <P>
            SportMaps trata los datos para prestar la Plataforma contratada: alojar, organizar, mostrar y respaldar la información del Cliente; procesar cobros y comprobantes; enviar comunicaciones que el Cliente ordene; y generar los reportes del Cliente. Dura mientras esté vigente la relación, más los plazos de devolución o eliminación de la Sección A.8. El tipo de datos y de titulares es el descrito en la Política (Sección 2): deportistas, acudientes, entrenadores, personal y contactos del Cliente, incluidos datos de menores y datos sensibles de salud cuando el Cliente los registre.
          </P>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.2. Instrucciones del Cliente</h3>
          <P>
            SportMaps trata los datos solo según los Términos, la configuración de la Plataforma y las instrucciones documentadas del Cliente, y no los usa para sus propios fines comerciales, no los vende ni los combina con datos de otros Clientes. Si una instrucción puede violar la ley, SportMaps se lo informará. Lo dispuesto en la Política sobre datos de la cuenta y analítica del producto, donde SportMaps es Responsable, no se ve afectado.
          </P>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.3. Obligaciones del Cliente como Responsable</h3>
          <Ul
            items={[
              'Tener una base legal y autorización válida para cada dato que carga, incluida la autorización de los representantes legales de menores y la específica para datos sensibles.',
              'Informar a los titulares el tratamiento, incluido que usa SportMaps como encargado y los proveedores de IA y de mensajería, y atender sus derechos.',
              'Configurar los permisos de su personal y no cargar más datos de los necesarios.',
              'Responder por la veracidad de los datos y por los usos que haga de ellos fuera de la Plataforma.',
            ]}
          />

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.4. Obligaciones de SportMaps como Encargado</h3>
          <Ul
            items={[
              'Confidencialidad: el personal con acceso a los datos está sujeto a deber de confidencialidad y accede solo cuando es necesario para prestar el servicio o dar soporte.',
              'Seguridad: aplicar las medidas descritas en la Política (Sección 9), adecuadas al riesgo y a la naturaleza de los datos, y mejorarlas con el estado de la técnica.',
              'Asistencia: ayudar razonablemente al Cliente a atender consultas, reclamos y solicitudes de los titulares y trasladarle las que reciba directamente.',
              'Incidentes: avisar al Cliente <S>sin demora injustificada y, como regla, dentro de las 72 horas</S> siguientes a que confirme un incidente de seguridad que afecte sus datos, con la información disponible, y cooperar para contenerlo.',
              'Auditoría: poner a disposición del Cliente información razonable que demuestre el cumplimiento de este Anexo y permitir revisiones razonables, con aviso previo, en horario hábil y sin afectar a otros clientes.',
            ]}
          />

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.5. Subencargados y proveedores</h3>
          <P>
            El Cliente autoriza el uso de los subencargados listados en la Política (Sección 8 y 14), que están obligados por escrito a condiciones de protección de datos no menos estrictas que las de este Anexo. SportMaps responde frente al Cliente por sus subencargados. Los cambios que agreguen o reemplacen un subencargado se publican en la Política; el Cliente que se oponga por una razón fundada de protección de datos puede terminar su suscripción sin penalidad.
          </P>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.6. Transmisiones internacionales</h3>
          <P>
            Los subencargados pueden tratar datos fuera de Colombia, principalmente en Estados Unidos y Brasil. El Cliente autoriza estas transmisiones, que SportMaps realiza bajo contrato con cada subencargado y con las garantías indicadas en la Política (Sección 14).
          </P>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.7. Datos de menores y sensibles</h3>
          <P>
            SportMaps aplica un tratamiento reforzado a los datos de menores y de salud: acceso por rol, minimización en las funciones de IA y de conectores, y no uso para publicidad ni para entrenar modelos. El Cliente es quien debe haber obtenido la autorización del representante legal antes de cargar esos datos.
          </P>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.8. Devolución y eliminación</h3>
          <P>
            Al terminar el servicio, SportMaps permite al Cliente exportar sus datos durante 30 días y luego los elimina o los anonimiza, según la instrucción del Cliente, en un plazo de 30 días hábiles, salvo los que deba conservar por ley (por ejemplo, registros contables). Los respaldos se eliminan en su ciclo normal.
          </P>

          <h3 className="text-base font-semibold text-foreground mt-5 mb-2">A.9. Responsabilidad</h3>
          <P>
            Cada parte responde por el incumplimiento de sus obligaciones conforme a la ley y a los Términos (Sección 16). El Cliente mantiene indemne a SportMaps frente a reclamaciones de titulares o autoridades que se deriven de datos cargados sin la autorización exigida o de instrucciones ilícitas del Cliente.
          </P>
        </Section>

        <div className="border-t pt-6 text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} SportMaps Technology S.A.S. Todos los derechos reservados · Colombia<br />
          Versión {VERSION} · {FECHA}
        </div>
      </div>
    </div>
  );
}
