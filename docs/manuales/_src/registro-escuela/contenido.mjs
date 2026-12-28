// Contenido del manual del registro de escuelas (2026-11-23). Una sola fuente para la
// guía interactiva (index.html) y el PDF. `foto` = número de paso del video (video.mjs):
// la foto limpia shots-*/paso-NN.png y el clip de ese tramo salen de la misma grabación.
//
// `rama`: { via: 'correo'|'google' } o { modelo: ['teams','both'] … }. Sin rama = todos.

export const PORTADA = {
  titulo: 'Registro de escuelas',
  sub: 'Cómo crea una escuela su cuenta en SportMaps y deja lista su academia: la cuenta, el asistente de configuración paso a paso y qué hacer si quieres terminar después.',
  fecha: 'noviembre 2026',
};

export const CAPITULOS = [
  {
    id: 'cuenta', titulo: 'Crea tu cuenta', ruta: 'sportmaps.co → Registrarse',
    intro: 'La cuenta es de la persona que administra la escuela. Al crearla también nace tu academia, con un mes de prueba gratis. No necesitas tarjeta.',
    pasos: [
      { foto: 1, rama: { via: 'correo' }, titulo: 'Entra y toca «Registrarse»',
        texto: 'Abre <b>sportmaps.co</b> y toca <b>«Registrarse»</b>, arriba a la derecha. Llegas a la pantalla <b>«Crear cuenta»</b>.' },
      { foto: 2, rama: { via: 'correo' }, titulo: 'Correo y contraseña',
        texto: 'Escribe el correo con el que vas a entrar y una contraseña de <b>al menos 8 caracteres</b>. Las cuatro barritas debajo muestran qué tan segura es: suben con más largo, mayúsculas, números y símbolos.' },
      { foto: 3, rama: { via: 'correo' }, titulo: 'Tu nombre y tu WhatsApp',
        texto: 'Escribe tu <b>nombre completo</b>. El <b>WhatsApp</b> es opcional para una escuela, pero te sirve para que el equipo de SportMaps te contacte.' },
      { foto: 4, rama: { via: 'correo' }, titulo: 'En «Soy…», elige «Escuela»',
        texto: 'De las tarjetas de <b>«Soy…»</b> toca <b>«Escuela»</b>. Debajo aparecen tres datos de tu academia.' },
      { foto: 5, rama: { via: 'correo' }, titulo: 'Nombre, tipo y deporte de tu academia',
        texto: 'Escribe el <b>nombre de la academia</b>, elige el <b>tipo de organización</b> (Escuela Deportiva, Club Deportivo, Academia o Gimnasio/Fitness) y busca tu <b>deporte principal</b>. El deporte llega ya elegido cuando crees tu primer equipo.',
        aviso: { tipo: 'tip', tag: 'Si te falta un dato', html: 'El formulario te dice qué falta: «Elige el tipo de organización», «El deporte es requerido para academias», «El nombre es requerido».' } },
      { foto: 6, rama: { via: 'correo' }, titulo: 'Acepta los términos y toca «Crear mi cuenta»',
        texto: 'Marca la casilla de <b>Términos y Condiciones</b> y toca <b>«Crear mi cuenta»</b>. Entras de una vez: <b>no tienes que confirmar ningún correo</b>. Sale el aviso <b>«¡Registro exitoso!»</b> y empieza el asistente.',
        aviso: { tipo: 'warn', tag: 'Si el correo ya tiene cuenta', html: 'Aparece «Cuenta registrada — Este correo ya tiene un perfil». Toca «Ir al inicio de sesión» y entra con tu contraseña.' } },
      { foto: 18, rama: { via: 'google' }, titulo: '«Registrarme con Google»',
        texto: 'En <b>«Crear cuenta»</b> toca <b>«Registrarme con Google»</b> y elige tu cuenta de Google. No escribes contraseña.' },
      { foto: 19, rama: { via: 'google' }, titulo: '«¿Cómo usarás SportMaps?» → «Escuela / Centro»',
        texto: 'Al volver de Google, SportMaps te pregunta cómo la vas a usar. Toca <b>«Escuela / Centro — Administro mi academia»</b> y <b>«Continuar»</b>.' },
      { foto: 20, rama: { via: 'google' }, titulo: '«Registra tu Academia»',
        texto: 'Escribe el <b>nombre de la academia</b>, elige el <b>tipo de organización</b> y busca tu <b>deporte principal</b>. Toca <b>«Continuar al Dashboard»</b>: se crea la academia y empieza el mismo asistente.' },
    ],
  },
  {
    id: 'asistente', titulo: 'Configura tu academia', ruta: 'Asistente «Configura tu academia»',
    intro: 'Un asistente te lleva por lo básico para empezar a operar. Los pasos obligatorios van primero; los opcionales los puedes saltar o dejar para después.',
    pasos: [
      { foto: 7, titulo: 'Cómo se lee el asistente',
        texto: 'Arriba dice <b>«Paso N de M»</b> y qué toca ahora. Las píldoras muestran todos los pasos: las que tienen <b>chulo</b> ya están hechas y puedes tocar cualquiera para ir a ella. Abajo tienes <b>«Anterior»</b>, <b>«Saltar»</b> (solo en pasos opcionales) y <b>«Siguiente»</b>, que se activa cuando el paso está completo.' },
      { foto: 8, titulo: 'Tu Sede: dirección y ciudad',
        texto: 'Escribe la <b>dirección</b> de tu sede principal y elige la <b>ciudad</b>. El teléfono es opcional. Toca <b>«Confirmar Sede»</b>. Sin dirección y ciudad el paso no queda hecho: sale «Ingresa la dirección y la ciudad de tu sede».' },
      { foto: 9, titulo: 'Modelo: ¿cómo organizas a tus deportistas?',
        texto: 'Elige una de tres tarjetas. <b>«Equipos / grupos»</b>: fútbol sub-15, natación intermedia… <b>«Planes / membresías»</b>: mensualidad de gimnasio, paquete de 10 clases… <b>«Ambos»</b>: tienes equipos y también planes libres. Esto decide los siguientes pasos y lo puedes cambiar después en Configuraciones.' },
      { foto: 10, rama: { modelo: ['teams', 'both'] }, titulo: 'Primer Equipo',
        texto: 'Escribe el <b>nombre del equipo</b> (por ejemplo «Fútbol Sub-12»). El <b>deporte</b> ya viene con el que elegiste al registrarte; si es fútbol, también eliges la modalidad. Revisa el <b>precio mensual</b> y toca <b>«Crear Equipo»</b>.' },
      { foto: 11, rama: { modelo: ['plans', 'both'] }, titulo: 'Primer Plan',
        texto: 'Escribe el <b>nombre del plan</b> (por ejemplo «Mensualidad ilimitada»), el <b>precio</b>, <b>cada cuánto se cobra</b> (mes, trimestre o año) y las <b>sesiones</b> (vacío = ilimitado). Toca <b>«Crear Plan»</b>. Con este plan inscribes a tus deportistas.',
        aviso: { tipo: 'tip', tag: 'Inscripción o seguro no son planes', html: 'Si escribes un nombre como «Inscripción» o «Seguro», el asistente te avisa «Ese nombre no es un plan»: esos son cobros únicos y se crean aparte.' } },
      { foto: 12, titulo: 'Entrenador (opcional)',
        texto: 'Escribe el <b>nombre</b> y el <b>correo</b> de tu entrenador principal y toca <b>«Invitar Entrenador»</b>. Queda en tu staff y le llega una <b>invitación</b> para crear su cuenta ya unido a tu academia. Sale «Entrenador contratado».' },
      { foto: 13, titulo: 'Primer deportista (opcional)',
        texto: 'Escribe el <b>nombre del deportista</b>. Si es <b>menor de edad</b>, agrega el correo o el teléfono de su acudiente para invitarlo; si es mayor, marca <b>«El atleta es mayor de edad»</b>. Toca <b>«Registrar Atleta»</b>, o sigue sin hacerlo.' },
    ],
  },
  {
    id: 'despues', titulo: 'Termina cuando quieras', ruta: 'Panel de Escuela → «Te falta»',
    intro: 'No tienes que hacerlo todo de una vez. Lo que dejes pendiente queda a la vista en tu panel, y lo retomas con un clic.',
    pasos: [
      { foto: 14, titulo: '«Terminar después» y la lista «Te falta»',
        texto: 'Cuando los pasos obligatorios están hechos aparece <b>«Terminar después»</b>. Te lleva al <b>Panel de Escuela</b>, donde arriba queda <b>«Te falta»</b>: el avance en porcentaje, el siguiente paso y la lista de lo pendiente.' },
      { foto: 15, titulo: 'Retoma un paso desde «Te falta»',
        texto: 'Toca cualquier paso pendiente de la lista y el asistente se abre <b>justo en ese paso</b>. Por ejemplo, <b>«Cobros»</b>.' },
      { foto: 16, titulo: 'Cobros: cómo te pagan las familias',
        texto: 'Agrega al menos un método: <b>número Nequi</b>, <b>llave Bre-B</b> (celular, correo, NIT, cédula o un alias) o <b>cuenta bancaria</b> (banco, número y tipo). Puedes sumar un WhatsApp de contacto. Toca <b>«Guardar y Finalizar»</b>.',
        aviso: { tipo: 'tip', tag: 'Con un método basta', html: 'Nequi solo, o Bre-B sola, ya cuenta como paso hecho. Si no pones ninguno, sale «Necesitas al menos un método de cobro».' } },
      { foto: 17, titulo: 'Academia lista y tu prueba gratis',
        texto: 'Cuando ya no falta nada, la lista desaparece. Arriba verás <b>«Tu periodo de prueba termina en N días»</b>: tienes <b>un mes gratis</b>. Si termina sin un plan activo, la cuenta pasa a solo lectura: <b>tu información no se borra</b>, pero no podrás registrar nueva hasta activar un plan.' },
      { foto: 21, titulo: 'Si sales a mitad del camino',
        texto: 'Si cierras el navegador a mitad del asistente, al volver a entrar llegas <b>al primer paso que te falta</b>, con lo que ya guardaste. Lo que escribiste en un paso sin guardarlo no se conserva.' },
    ],
  },
];
