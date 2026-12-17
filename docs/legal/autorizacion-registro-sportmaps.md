# Autorización en el registro de SportMaps (cuenta y datos sensibles opcionales)

> **BORRADOR. REQUIERE REVISIÓN DE ABOGADO ANTES DE PUBLICARSE.** No es asesoría jurídica. Las referencias legales salen de conocimiento general y el abogado debe confirmarlas (tareas 0.1 y 0.3 del plan V2).

*Versión del texto: 0.1 (borrador) · Alineado con Política y Términos de SportMaps v3.0.*

## Para qué sirve este documento y para qué no

SportMaps tiene **dos papeles** y cada uno necesita su propia autorización. No se mezclan:

| Qué datos | SportMaps es | Quién recoge la autorización | Texto |
|---|---|---|---|
| Datos de **tu cuenta** en SportMaps (acceso, soporte, seguridad, analítica del producto) | **Responsable** | SportMaps, en el registro | **Este documento** (sección 1) |
| Datos de **atletas, menores, asistencia y cobros** que carga la escuela | **Encargado** (la escuela es Responsable) | La escuela, al matricular | `docs/legal/plantilla-autorizacion-acudientes.md` |

**No usar este texto para autorizar el tratamiento de los datos de los atletas por parte de SportMaps.** Eso volvería a SportMaps Responsable de esos datos y contradiría el Anexo A de los Términos v3.0.

## Datos que debes completar antes de publicar

- **NIT:** [NIT]
- **Domicilio:** [DIRECCIÓN, CIUDAD]
- **Enlace a la política:** `https://app.sportmaps.co/politica-de-privacidad` (confirmar que sea la v3.0 ya publicada)
- **Enlace a los términos:** `https://app.sportmaps.co/terminos-y-condiciones`

---

## 1. Texto del registro (cuenta SportMaps)

Va en el registro de todos los roles de adultos (escuela, entrenador, acudiente, atleta mayor de edad, etc.). Cada aceptación es **una casilla propia**, sin premarcar.

> **Autorización de tratamiento de datos de tu cuenta**
>
> SportMaps Technology S.A.S., NIT [NIT], domicilio [DIRECCIÓN, CIUDAD], correo contacto@sportmaps.co, tratará los datos de tu cuenta (nombre, correo, teléfono, rol, y el uso que haces de la plataforma) para crear y mantener tu cuenta, darte soporte, mantener la seguridad del servicio y mejorar el producto.
>
> Los datos de deportistas, menores, asistencia y cobros que cargue tu escuela los trata SportMaps **como encargado y por cuenta de esa escuela**, que es la Responsable. La autorización para esos datos la recoge la escuela.
>
> Para prestar el servicio usamos proveedores (alojamiento, correo, mensajería y, si tu escuela lo activa, inteligencia artificial) que pueden tratar datos fuera de Colombia, principalmente en Estados Unidos y Brasil, bajo contrato. Los datos completos de tu tarjeta los procesa la pasarela de pagos y no se guardan en los servidores de SportMaps.
>
> Tienes derecho a conocer, actualizar y rectificar tus datos, pedir prueba de esta autorización, revocarla y solicitar la supresión de tus datos cuando no exista un deber legal de conservarlos, y a presentar quejas ante la Superintendencia de Industria y Comercio. Cómo ejercerlos y las finalidades completas están en la [Política de Privacidad](https://app.sportmaps.co/politica-de-privacidad).
>
> ☐ He leído y acepto el tratamiento de los datos de mi cuenta según la Política de Privacidad.
>
> ☐ He leído y acepto los [Términos y Condiciones](https://app.sportmaps.co/terminos-y-condiciones).

## 2. Datos de salud (casilla opcional, aparte)

Aparece **solo cuando se registran datos de salud**: EPS, tipo de sangre, alergias, condiciones médicas o contacto de emergencia. Es **opcional** y no condiciona la matrícula ni el uso de la plataforma.

**Para un adulto sobre sus propios datos:**

> ☐ Autorizo el tratamiento de mis datos de salud (EPS, tipo de sangre, alergias, condiciones médicas y contacto de emergencia), únicamente para mi seguridad en la práctica deportiva y para atender emergencias. Son datos sensibles: no estoy obligado a suministrarlos.

**Para un acudiente sobre un menor:**

> ☐ Autorizo el tratamiento de los datos de salud del menor que registre (EPS, tipo de sangre, alergias, condiciones médicas y contacto de emergencia), únicamente para su seguridad en la práctica deportiva y para atender emergencias. Son datos sensibles y de un menor: no estoy obligado a suministrarlos y no condiciona su matrícula.

## 3. Foto de perfil o de carné (casilla opcional, aparte)

> ☐ Autorizo el uso de mi foto [o la del menor] para mi perfil y mi carné dentro de la plataforma.

Notas: en la ley colombiana lo **sensible** es la salud y los datos biométricos. Las fotos de menores no son «sensibles» por definición, pero requieren autorización expresa del acudiente y un trato reforzado. Si la escuela quiere usar imágenes para redes o promoción, eso es una autorización **distinta, de la escuela** (sección 8 de la plantilla de acudientes).

## 4. Qué se guarda de cada aceptación

Cada casilla marcada genera **un registro propio** (tabla `legal_acceptances`, ver `docs/specs/legal-acceptances-plan.md`):

- usuario, documento aceptado y **versión del texto**,
- fecha y hora, y la IP de la sesión donde se aceptó,
- si se aceptó **como acudiente** (`as_guardian`).

Mientras esa tabla no esté en producción, la Política **no puede afirmar** que SportMaps guarda esta evidencia. Hoy las casillas de registro solo validan en pantalla.

## 5. Puntos abiertos para el abogado

1. **NIT y domicilio** de SportMaps Technology S.A.S. y si el texto debe incluir inscripción en el RNBD.
2. **Acudiente que crea a su hijo sin escuela:** si un acudiente registra un menor por su cuenta, sin que una escuela lo haya matriculado, ¿quién es Responsable de esos datos? Hoy eso puede dejar a SportMaps como Responsable de datos de menores y exige una autorización propia.
3. **Pasarelas de pago:** este texto las trata como proveedor que procesa por cuenta de la escuela y de SportMaps. El plan V2 §2.5 las ve como **responsables independientes** de los datos del pagador. Hay que decidir una sola redacción.
4. **Conservación de la IP** y si se guarda un hash del texto además de la versión.
5. **Revocación:** canal y plazo para revocar cada casilla, y qué pasa con la cuenta si se revoca la de cuenta.
6. **Adolescentes de 12 años o más** que tengan cuenta propia, si aplica, y cómo se escucha su opinión.
7. Confirmar que **«SportMaps Technology S.A.S.»** es la razón social exacta en el certificado de existencia y representación legal.
