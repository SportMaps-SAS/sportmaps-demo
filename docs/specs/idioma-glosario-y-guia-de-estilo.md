# Idioma: glosario y guía de estilo (es-CO, es-MX, es-PE, pt-BR, en-US)

**Estado:** BORRADOR DE REFERENCIA, sin código. No existen aún archivos de traducción. Esta guía se escribe ANTES de traducir una sola pantalla para que nadie invente vocabulario por su cuenta.
**Fecha:** 2026-12-30
**Complementa:** `i18n-ingles-portugues.md` (plan por fases, D1 a D7) y `expansion-multipais.md` §4.5 (orden: capa de traducción, español neutro, portugués de Brasil, inglés).
**Para quién:** quien traduce, quien revisa como nativo y quien programa las claves.

## 0. Cómo leer esta guía

- Idioma fuente: **es-CO**, con «tú» (ya decidido en D4). Los demás locales se derivan de él.
- Los cinco locales: `es-CO`, `es-MX`, `es-PE`, `pt-BR`, `en-US`. Nunca `pt` a secas, nunca `pt-PT`, nunca `en-GB`.
- **`[REVISAR CON NATIVO]`** marca lo que una persona nativa de ESE país debe confirmar antes de publicar. Donde se duda entre dos términos se dice cuál se eligió y por qué; no se esconde la duda.
- En las tablas del glosario, **`=`** significa «igual que la columna es-CO». Si ves una palabra distinta, esa es la trampa.
- Una palabra por cosa (decisión D-vocabulario único de la spec de i18n §2.4): cada concepto tiene UN término por idioma. Si un texto usa otro sinónimo, es un error aunque suene bien.
- Esta guía no es asesoría legal. Todo lo que toque cobranza, datos personales o facturación por país se marca para revisión legal local.

---

## 1. Reglas de oro por idioma

### 1.1 pt-BR (portugués de Brasil)

**Principio:** el texto tiene que sonar escrito por una escola de esportes de São Paulo, Curitiba o Recife, no por un traductor. Si una frase «suena a Portugal» o «suena a español con ç», está mal.

#### Tratamiento
- **«você»** (y su conjugación en 3.ª persona) en toda la interfaz, correos y WhatsApp. **Jamás «tu»** ni formas de 2.ª persona (`clica`, `envia`, `verifica`, `o teu`). Aunque en el sur de Brasil se use «tu» en el habla, el producto es «você» (es lo que usan todas las apps brasileñas).
- **Botones: infinitivo** («Enviar comprovante», «Baixar extrato», «Salvar»). Es lo más natural y evita elegir entre imperativos.
- **Instrucciones dentro de una frase: imperativo de «você»** («Clique no botão abaixo», «Envie o comprovante», «Confira seus dados»). `Clica`/`Envia`/`Confere` son 2.ª persona: error.
- «O senhor / a senhora»: solo en textos legales o en un registro formal que una escuela active a propósito. Por defecto, no.
- **No** «vc», «blz», «pq», ni emojis de relleno en textos de cobro.

#### Pronombres y colocación
- Brasil usa próclisis en lengua escrita informal-estándar: «me envie», «avisaremos você», «te enviamos» es aceptable; la ênclise de Portugal («envie-me», «avisar-lhe-emos», «enviá-lo») suena a libro. Con infinitivo y «não precisa», prefiere la forma natural: «Não precisa enviar de novo».
- **Gerundio brasileño** («estou enviando», «carregando»). La forma «estou a enviar» / «a carregar» es de Portugal: error.
- «a gente» (= nosotros): evitar en textos de cobro y legales; usar «nós» o la primera persona del plural del verbo («recebemos»).
- `seu/sua` es ambiguo (tu / de él / de ella). Si hay riesgo («o plano dele»), nombra a la persona: «o plano de {{nome}}».

#### Ortografía y léxico (Brasil, después del Acordo Ortográfico de 1990)
- Ortografía post-Acordo **aplicada en Brasil**: `ideia`, `voo`, `frequência` (sin diéresis), `autoescola`, `ação`, `contato`, `fato`, `ótimo`, `projeto`, `direto`, `exato`. Formas pre-Acordo o de Portugal (`acção`, `contacto`, `facto`, `óptimo`, `projecto`, `directo`, `receção`) son error.
- Léxico brasileño, no portugués europeo. Tabla de «marcas de Portugal» que hay que cazar:

| De Portugal (NO) | Brasil (SÍ) | Nota |
|---|---|---|
| ecrã | tela | |
| ficheiro | arquivo | |
| equipa | time (deportes) / equipe (personal) | ver «time vs equipe» abajo |
| telemóvel | celular | |
| utilizador | usuário | |
| palavra-passe | senha | |
| descarregar / transferir | baixar | «transferir» en Brasil es mover dinero o archivos entre cuentas |
| guardar | salvar | «guardar» en pt-BR es «almacenar, reservar», no «save» |
| partilhar | compartilhar | |
| morada | endereço | |
| código postal | CEP | |
| registo | cadastro (alta) / registro (anotación) | |
| desporto | esporte | |
| encarregado de educação | responsável | |
| propina | mensalidade | en Portugal «propina» es la matrícula/mensualidad; en Brasil «propina» es soborno. Error grave |
| balneário | vestiário | |
| relvado | gramado | |
| bilhete | ingresso | entradas a eventos |
| levantamento (de dinheiro) | saque | |
| casa de banho | banheiro | |
| «estou a fazer» | «estou fazendo» | gerundio brasileño |
| «o teu / o seu e-mail» | «seu e-mail» | en Brasil el posesivo va sin artículo |
| Clica / Envia / Verifica | Clique / Envie / Verifique | |

#### Términos de dominio (resumen; el detalle está en el glosario §2)
Usa el término que dice una escola de esportes brasileña: **mensalidade, matrícula, responsável, atleta, treinador, chamada / frequência, cobrança, em atraso, comprovante, extrato, quadra / campo, unidade, turma, aula experimental, carteirinha, declaração, assinatura eletrônica**.

#### Dudas resueltas (dónde dos términos compiten y qué se eligió)

1. **treinador vs professor vs técnico.** En una escolinha de natación, judô o futebol infantil la gente dice «professor» (de aula). En un time competitivo, «treinador» (de modalidad) y «técnico» (el jefe del time) son los de uso. **Se elige «treinador»** para el rol del producto (cubre varios deportes y es neutro entre escolinha y competencia). «Professor» solo en textos que hablen de aulas de una escolinha; «técnico» solo para el jefe del time en torneos. `[REVISAR CON NATIVO]`: si los primeros clientes son escolinhas, quizá convenga «professor» como etiqueta por defecto o un nombre de rol configurable por escuela.
2. **atleta vs aluno.** Los padres de una escolinha dicen «meu filho é aluno da escolinha»; en competencia, «atleta». **Se elige «atleta»** como término único (es el rol del producto y no suena infantil ni fuera de lugar en un torneo). «Aluno» queda para copy comercial dirigido a escolinhas. `[REVISAR CON NATIVO]`.
3. **time vs equipe.** En deportes colectivos, «time» es lo que dicen todos («time sub-13»). «Equipe» se usa para personal («equipe técnica», «equipe da escola») y en deportes individuales/atletismo. **Se elige «time»** para el equipo deportivo y «equipe» para el personal.
4. **cobrança vs fatura vs boleto.** Son tres cosas distintas, y mezclarlas se nota enseguida:
   - **cobrança** = el cobro que la escola genera a la familia (la unidad de dinero del producto). Es la palabra por defecto.
   - **mensalidade** = la cobrança recurrente del plan.
   - **boleto** = un **medio de pago** (el boleto bancário con código de barras / «linha digitável»). Es nombre propio de un instrumento, no se traduce y **no es sinónimo de cobro**. Se escribe en minúscula: «pagar com boleto», «2ª via do boleto».
   - **fatura** = en Brasil es la cuenta agrupada (la fatura del cartão, la fatura de luz) o la factura de un proveedor de servicios. **No** la uses para el cobro de una mensalidade a una familia. Solo es defendible para lo que SportMaps le cobra a la escola (suscripción SaaS) `[REVISAR CON NATIVO]`.
   - La factura fiscal es **nota fiscal** (NF-e / NFS-e, según el caso); no se llama «fatura».
5. **em atraso vs inadimplência.** «Inadimplência» es el concepto abstracto y el indicador de gestión («taxa de inadimplência»); «inadimplente» es la persona. **Hacia la familia nunca se le dice «inadimplente»** (es el lenguaje de un cobrador y puede entenderse como humillación; el Código de Defesa do Consumidor, art. 42, prohíbe exponer al deudor a constrangimento `[REVISAR CON NATIVO]` y legal). Hacia la familia: «em atraso», «em aberto», «pagamento pendente». En reportes de la escuela: «inadimplência» está bien.
6. **extrato vs fatura** para el «estado de cuenta»: en Brasil «extrato» es el listado de movimientos/saldo; **se elige «extrato»**.
7. **quadra vs campo.** «Quadra» (cubierta o de arena: vôlei, basquete, futsal, tênis), «campo» (grama: futebol, rugby). «Cancha» no existe como término general en Brasil. En el producto: «quadra / campo» según el deporte del espacio; si es genérico, «espaço».
8. **sede vs unidade.** «Sede» en Brasil es la oficina central. Una sede deportiva de una escola con varias es una **«unidade»** (o «filial»). Se elige «unidade»; el lugar de un evento es «local».
9. **matrícula vs inscrição.** «Matrícula» = entrar a una escola o programa (y la taxa de matrícula). «Inscrição» = anotarse en un evento, torneio o campeonato. Esto separa dos cosas que en es-CO se llaman ambas «inscripción».
10. **«Status» vs «Situação».** En apps brasileñas «Status» es de uso masivo y suena nativo. Se acepta como encabezado de columna; en documentos formales (extrato, comprovante) «Situação». `[REVISAR CON NATIVO]`.
11. **Concordancia de estados.** Una insignia de estado debe concordar con el sustantivo, y un mismo estado cambia de género (cobrança → «paga», pagamento → «pago»). Regla: **las insignias van en masculino invariable** («Pago», «Pendente», «Vencido», «Recusado», «Cancelado»), que es lo que hacen las apps brasileñas; las frases completas concuerdan («A cobrança está paga», «O pagamento foi recusado»).

#### Estilo
- Tono: caluroso y directo, sin ser coloquial. «Olá, Fernanda!» (con signo de exclamación una vez) es natural en WhatsApp; en la app, saludos mínimos.
- **Sentence case siempre** («Enviar comprovante de pagamento»), nunca Title Case.
- Sin espacio antes de `? ! : ;`. Comillas “ ”. Ordinales `1º`, `2ª`. `nº` (no `n.º`).
- Horas «15h30» en prosa, «15:30» en pantallas. Fechas «5 de fevereiro de 2027», meses y días en minúscula («segunda-feira»).
- `e-mail` con guion. «Pix» (el Banco Central escribe «Pix», no «PIX»); **masculino**: «o Pix».
- Evita anglicismos innecesarios (lista en §6.2).

### 1.2 en-US (inglés de Estados Unidos)

**Principio:** claro, cálido, breve. Debe leerse como escrito por un producto estadounidense de deporte juvenil (tono de TeamSnap o SportsEngine), no como español con palabras inglesas.

- **Voz activa y segunda persona**: «We received your payment», no «Your payment has been received». «You» directo; la escuela es «we» o su nombre.
- **Contracciones permitidas** («you've», «we couldn't», «don't») para calidez. No en textos legales.
- **Sentence case en botones, títulos y encabezados**: «Send proof of payment», no «Send Proof Of Payment». Sin punto final en botones ni títulos; con punto en frases completas.
- Una exclamación como máximo y solo en éxito («Payment received!»). Nunca «Please kindly».
- **Errores**: qué pasó + qué hacer, sin culpar. «That password doesn't match. Try again.», no «You entered an incorrect password».
- «Please» solo cuando se pide un esfuerzo real («Please upload a clearer photo»).
- Ortografía **estadounidense**: `canceled` (una l), `enrollment` (dos l), `color`, `center`, `program`, `check`. Coma de Oxford.
- **Deporte**: «soccer», no «football» (en EE. UU. «football» es el americano). «Practice», no «training»; «game» como regla (ver glosario); «coach», «roster», «tryouts», «season».
- **Atletismo → «track and field»**, no «athletics».
- **Sin calcos del español**: «actually» no significa «actualmente» (es «currently»); «assistance» no es «asistencia» (es «attendance»); «inscription», «matriculation», «quota», «mensuality» no existen en este sentido (ver §6.2).
- Género: sin marcas. «They» singular aceptable.
- Números: cifras en la interfaz («3 payments»). Fecha «Feb 5, 2027» o «February 5, 2027»; **evita `02/05/2027`** (en EE. UU. es 5 de febrero, en el resto del mundo es 2 de mayo).
- Hora: «3:30 PM» (12 h, sin puntos). Unidades: libras, pies y pulgadas, °F **solo en pantallas de mediciones corporales** (almacenar siempre en métrico; mostrar según el idioma/perfil).
- Moneda: «$45.00». Si la escuela cobra en otra moneda, código ISO («MXN 850.00» o «MX$850.00»).
- Teléfono: «(555) 123-4567». «ZIP code».
- Voz del producto: «Sign in» / «Sign out» (no «Log in» ni «Login» como verbo).

### 1.3 es-MX (español de México)

**Principio:** el español de México es el de más hablantes del mundo hispano, y el que más se nota cuando suena colombiano. El lector mexicano detecta «acudiente», «diligenciar» o «cartera» en un segundo.

- **Tratamiento: tuteo** («tú»; verbos en 2.ª persona del singular: «puedes», «tienes»). **Nunca voseo** (`vos`, `podés`, `tenés`) y **nunca «vosotros»**: plural siempre «ustedes». «Usted» queda para textos legales y para una escuela que active el registro formal (a futuro) `[REVISAR CON NATIVO]`: muchas escuelas privadas mexicanas se dirigen a los padres de «usted»; para los cobros por WhatsApp se propone «tú» por la tendencia de fintech/pagos, pero hay que confirmar con la primera escuela.
- **Léxico propio** (frente a es-CO):
  - **tutor** (padre, madre o tutor legal), no «acudiente».
  - **celular** (también «teléfono celular»), **computadora**, **correo electrónico**, **contraseña**, **descargar**, **pantalla**.
  - «**Hacer clic**» o «**dar clic**»; **clic** (RAE), no «click». «Tocar» en pantallas táctiles.
  - **llenar / completar** el formulario, no «diligenciar» (que casi no se entiende en México).
  - **adeudo, pago vencido, estar al corriente** (no «ponerse al día» como fórmula fija, aunque se entiende), **recargos** (término usual para el cargo por pago tardío), **cobranza**.
  - **cédula** de juego / lista de jugadores; **credencial** (no «carnet»); **alberca** (no «piscina»); **playera / jersey**; **balón**; **tachones / zapatos de futbol** (no «guayos»).
  - **fecha límite de pago**; **colegiatura** solo para escuelas formales (para escuelas deportivas, «mensualidad»).
  - **liga de pago** o «enlace de pago» (en México «liga de pago» es de uso común en cobros por internet) `[REVISAR CON NATIVO]`.
  - **fútbol**: en prensa mexicana se ve también «futbol» (sin tilde); ambas formas son válidas (RAE). Se elige «fútbol» por consistencia con el resto `[REVISAR CON NATIVO]`.
- **Trampas de significado:** «boleto» en México es una entrada/ticket (y **en pt-BR es un medio de pago**: no confundir). «Boleta» = entrada o boleta de calificaciones, no recibo. «Cancelar» = anular (no «pagar»). «Mande», «ahorita», «órale»: **no usar** en textos de producto.
- **Ortografía:** «México» con x, «Oaxaca», «Texas»; no «Méjico».
- Hora: «3:30 p. m.» con la norma RAE; los medios mexicanos escriben «3:30 p.m.». Seguir la salida de `Intl`.
- **Fiscal (solo vocabulario, la función no existe):** CFDI, RFC, «constancia de situación fiscal», «uso de CFDI», «régimen fiscal». En México «factura» ya significa el CFDI.

### 1.4 es-PE (español de Perú)

**Principio:** el español peruano es más formal y cortés que el colombiano en lo comercial. «Apoderado» y «voucher» son marcas inmediatas de que el producto «es de aquí».

- **Tratamiento:** interfaz en **tuteo** («tú»), WhatsApp y correos a apoderados en **«usted»** (norma de cortesía con los padres de familia en Perú; se mantiene el registro por canal, sin mezclarlo dentro de un mismo mensaje) `[REVISAR CON NATIVO]`. Nunca voseo, nunca «vosotros».
- **Léxico propio** (frente a es-CO):
  - **apoderado** (padre, madre o tutor), no «acudiente». «Padre de familia» también es natural.
  - **pensión** (mensualidad de un colegio) y **mensualidad** (escuelas deportivas); **matrícula** (la inscripción al año/programa); **cuota** (cada pago de un plan).
  - **voucher** (comprobante de depósito o transferencia que sube la familia) o «constancia de pago». **Cuidado crítico:** en Perú **«comprobante de pago»** es el término fiscal de SUNAT (boleta de venta, factura). Para lo que sube la familia usa «voucher» / «constancia de pago»; para lo fiscal, «comprobante de pago electrónico» `[REVISAR CON NATIVO]`.
  - **cancelar = pagar**: en Perú (como en Colombia) «cancelar la cuota» significa pagarla. Esa polisemia es una trampa (ver glosario).
  - **planilla** en Perú es la **nómina de sueldos**; para «lista» o «registro de asistencia» no uses «planilla».
  - **boleta** = boleta de venta (documento fiscal) o de notas.
  - **abonar / depositar**; **local** = sede; **vóley**; **basquet / básquet**; **loza deportiva** = cancha multideporte; **fulbito**; **chimpunes** = guayos.
  - **tardanza** (en el colegio se registra «tardanza», no «retardo»), **fecha** (de torneo: «fecha 5»).
  - **soles** (moneda): «S/ 120.00».
  - «Yapear / plinear» son coloquiales; en el texto del producto, «pagar con Yape» / «pagar con Plin».
- **Ortografía:** «carné» (RAE), no «carnet».
- **Fiscal (solo vocabulario):** RUC, DNI, SUNAT, boleta electrónica, factura electrónica, «clave SOL».

### 1.5 es-CO (fuente) y cómo escribirlo para que viaje

El español colombiano es la base, así que hay que escribirlo **sin colombianismos** que obliguen a rehacer la frase en México y Perú. Los textos fuente evitan:

| Evitar en el fuente | Por qué | Usar |
|---|---|---|
| diligenciar | no se usa fuera de Colombia | completar / llenar |
| cartera (de cobros) | en MX/PE es otra cosa | cobros pendientes / cuentas por cobrar |
| recaudo | casi solo Colombia | cobro / cobranza |
| plata | informal | dinero / pago |
| «qué pena» (disculpa) | en MX «pena» es vergüenza | «disculpa», «lo sentimos» |
| «cancelar» para pagar | en MX/en/pt = anular | «pagar» |
| «regálame» (por favor, dame) | en MX es un regalo | «compártenos» / «envíanos» |
| vos / tenés / podés | voseo regional (Antioquia) | tú |
| acudiente | solo Colombia | glosario: clave por país |
| cupo | MX: «lugar» | clave por país |
| carnet | MX credencial / PE carné | clave por país |

Regla técnica: las palabras que cambian por país (ver glosario, columna distinta de es-CO) van en **claves de país** (`es-MX`, `es-PE`) que sobrescriben la base. No se resuelven con `if (pais === 'MX')` en el código.

---

## 2. Glosario (es-CO | es-MX | es-PE | pt-BR | en-US)

`=` = igual a es-CO. Las insignias de estado van con mayúscula inicial como se ven en pantalla. Los nombres propios de medios de pago y pasarelas están en §2.9 y no se traducen.

### 2.1 Personas y roles

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G001 | acudiente | tutor | apoderado | responsável | guardian | «Acudiente» solo existe en Colombia. en: «guardian» en la interfaz, «parent or guardian» en textos de ayuda. No «responsible», no «attendant». pt «responsável» es de género común |
| G002 | padre / madre de familia | = | = | pai / mãe (ou responsáveis) | parent | pt: «pais» = padres y madres juntos |
| G003 | deportista | = | = | atleta | athlete | Rol principal. pt «atleta» y no «aluno» `[REVISAR CON NATIVO]` (ver §1.1 duda 2). en «player» solo en contexto de equipo o partido |
| G004 | jugador | = | = | jogador | player | Partidos y convocatorias. pt: «jogador/jogadora» (género) |
| G005 | menor de edad | = | = | menor de idade | minor | Solo en textos legales; en copy cálido, «hijo/hija», «filho/filha», «child» |
| G006 | escuela | = | = | escola | school | Entidad del producto. El **nombre propio** de la entidad no se traduce («Academia Halcones»). pt: «escolinha» solo en habla informal de fútbol infantil |
| G007 | academia | = | = | escola de esportes | academy | **Falso amigo:** en pt-BR «academia» es un gimnasio. No usar «academia» como sinónimo de escola |
| G008 | club | = | = | clube | club | pt «clube» (esportivo/social) |
| G009 | entrenador | = | = (profesor, en academias) | treinador | coach | pt: treinador por defecto; «professor» en aulas de escolinha; «técnico» jefe del time `[REVISAR CON NATIVO]` |
| G010 | cuerpo técnico | = | = | comissão técnica | coaching staff | |
| G011 | director técnico | = | = | técnico | head coach | Jefe del equipo en competencia |
| G012 | administrador | = | = | administrador | admin | Rol de administración de la escuela. Para una sección: «Administración» / «Administração» (evita el género) |
| G013 | propietario | = | dueño / propietario | proprietário | owner | |
| G014 | organizador | = | = | organizador | organizer | Organiza torneos |
| G015 | árbitro | = | = | árbitro | referee | pt-BR: árbitro (no «juiz» en fútbol; «juiz» en otros deportes de tribunal) |
| G016 | profesional de bienestar | = | = | profissional de bem-estar | wellness professional | |
| G017 | encargado de instalaciones | = | = | responsável pelas instalações | facility manager | rol `facility_manager` |
| G018 | dueño de tienda | = | = | lojista | store owner | rol `store_owner` |
| G019 | aspirante | = | postulante | candidato | applicant | Persona en evaluación o batería de pruebas `[REVISAR CON NATIVO]` |
| G020 | usuario | = | = | usuário | user | |

### 2.2 Inscripción, planes y cobros

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G021 | mensualidad | = | = (pensión en colegios) | mensalidade | monthly fee | en «tuition» solo para colegios; «dues» es informal |
| G022 | inscripción (al programa) | = | matrícula | matrícula | registration | pt: «matrícula» = ingresar a la escola o programa. en: «enrollment» solo para el estado «inscrito» |
| G023 | inscripción (a torneo o evento) | = | = | inscrição | registration | pt: «inscrição» se reserva a eventos, torneos y campeonatos |
| G024 | matrícula (pago de ingreso) | cuota de inscripción | matrícula | taxa de matrícula | registration fee | En Colombia «matrícula» es el pago anual/de ingreso. En México «matrícula» es el número de estudiante |
| G025 | renovación (de inscripción) | reinscripción | renovación de matrícula | rematrícula | renewal | |
| G026 | plan | = | = | plano | plan | |
| G027 | cuota (una de varias) | = | = | parcela | installment | pt: **«cota» es «quota/cuota-parte»**, no installment. «Em 3x», «parcelado em 3x» |
| G028 | pago único | = | = | pagamento à vista | one-time payment | |
| G029 | cobro | = | = | cobrança | charge | Unidad de dinero que la escuela genera a la familia. en: «charge» en pantalla de la escuela; hacia la familia, «payment due» / «bill» si «charge» suena duro `[REVISAR CON NATIVO]` |
| G030 | cobranza (proceso) | = | = | cobrança | collections | es: en CO «cobro/recaudo»; en MX y PE «cobranza». pt usa la misma palabra para cobro y proceso. en: «collections» solo en pantallas internas de la escuela |
| G031 | cartera | cuentas por cobrar / cobranza | = | contas a receber | accounts receivable | «Cartera» solo en Colombia en este sentido |
| G032 | pago | = | = | pagamento | payment | pt: **«pago» es el participio (pagado)**, no el sustantivo. «O pagamento», nunca «o pago» |
| G033 | pagar | = | = | pagar | pay | Verbo del botón: «Pagar», «Pagar agora», «Pay now». No «Realizar un pago» (ver §6.2) |
| G034 | cancelar (anular) | cancelar | anular | cancelar | cancel / void | **Trampa:** en es-CO y es-PE «cancelar la cuota» = pagarla. Para anular un cobro: «anular». «Cancelar» solo como botón de cerrar un diálogo |
| G035 | valor / monto | monto | monto / importe | valor | amount | pt «valor» (no «montante», que es financiero) |
| G036 | total | = | = | total | total | |
| G037 | saldo | = | = | saldo | balance | |
| G038 | saldo pendiente | saldo pendiente / adeudo | saldo pendiente / deuda | saldo em aberto | outstanding balance | pt: «em aberto» es el término de cobrança |
| G039 | saldo a favor | = | = | crédito | account credit | pt: «saldo credor» solo en contabilidad. en: no «positive balance» |
| G040 | abono | = | = | pagamento parcial | partial payment | Es: pago parcial a una deuda. **pt: «abono» es bonificación/prima**, falso amigo |
| G041 | recargo | = | recargo / penalidad | acréscimo (multa e juros) | late fee | pt separa «multa» (cargo fijo, ~2 %) y «juros» (por día/mes). No inventar porcentajes: salen de la política de la escuela |
| G042 | mora (situación) | atraso / pago vencido | = | atraso | past due | es-MX no dice «mora» a la familia. pt: «em atraso» |
| G043 | intereses de mora | intereses moratorios | = | juros de mora | late interest | |
| G044 | morosidad (indicador) | = | = | inadimplência | past-due rate | Solo en reportes de la escuela. **Nunca dirigido a la familia** (pt: «inadimplente» ✗) |
| G045 | descuento | = | = | desconto | discount | |
| G046 | beca | = | = | bolsa | scholarship | pt: «bolsa de estudos» / «bolsa atleta» |
| G047 | descuento por hermanos | = | = | desconto para irmãos | sibling discount | |
| G048 | fecha de vencimiento | fecha límite de pago | = | data de vencimento | due date | pt: «data», **no** «fecha» (en pt «fecha» es «cierra») |
| G049 | vigencia | = | = | vigência / validade | validity period | pt: «vigência» para planes; «validade» para documentos y tarjetas. en: «valid through» |
| G050 | período | = | = | período | period | pt con tilde |
| G051 | estado de cuenta | = | = | extrato | account statement | pt «extrato», no «fatura» (ver §1.1 duda 6) |
| G052 | recibo | = | = | recibo | receipt | Documento que emite la escuela/sistema |
| G053 | comprobante de pago (lo sube la familia) | = | voucher / constancia de pago | comprovante de pagamento | proof of payment | **PE:** «comprobante de pago» es término fiscal SUNAT. en: «receipt» es lo que emite la escuela; «proof of payment» es lo que sube la familia `[REVISAR CON NATIVO]` |
| G054 | comprobante recibido | = | voucher recibido | comprovante recebido | proof received | **Regla de producto: «recibido» siempre, nunca «aprobado».** La validación es de la escuela |
| G055 | factura electrónica | factura (CFDI) | comprobante electrónico (boleta o factura) | nota fiscal eletrônica (NFS-e) | e-invoice | No son equivalentes: DIAN, SAT/CFDI, SUNAT y NFS-e son regímenes distintos. Solo vocabulario; la función es solo Colombia hoy |
| G056 | factura (documento de proveedor) | = | = | nota fiscal / fatura | invoice | pt: «fatura» solo para cuenta agrupada o cobro SaaS a la escola |
| G057 | pasarela de pagos | = | = | gateway de pagamento | payment gateway | Jerga técnica: a la familia no se le muestra. Usar «medio de pago» |
| G058 | medio de pago | método de pago | medio de pago | forma de pagamento | payment method | |
| G059 | enlace de pago | liga de pago / enlace de pago | = | link de pagamento | payment link | MX: «liga de pago» `[REVISAR CON NATIVO]`. pt: «link» (no «ligação», que es llamada telefónica) |
| G060 | transferencia bancaria | = | = | transferência | bank transfer | |
| G061 | tarjeta de crédito / débito | = | = | cartão de crédito / débito | credit / debit card | |
| G062 | efectivo | = | = | dinheiro | cash | pt: «dinheiro» (en UI); «em espécie» solo en formal |
| G063 | reembolso | = | = | reembolso | refund | pt: «estorno» es una reversión (tarjeta/pix); «reembolso» devolución de dinero pagado |
| G064 | contracargo | = | = | chargeback | chargeback | pt también «contestação de compra» en bancos |
| G065 | referencia de pago | = | código de pago | referência de pagamento | payment reference | PE: PagoEfectivo usa «CIP» |
| G066 | moneda | = | = | moeda | currency | |
| G067 | cuenta (bancaria) | = | = | conta | account | |
| G068 | titular (de la cuenta) | = | = | titular | account holder | |

### 2.3 Estados de pago (insignias)

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G069 | Pagado | = | = | Pago | Paid | pt: insignia en masculino invariable. En frase: «A cobrança está paga» |
| G070 | Pendiente | = | = | Pendente | Pending | |
| G071 | Aprobado | = | = | Aprovado | Approved | Solo para pagos que aprueba una pasarela. **Nunca** para el comprobante de la familia (ahí: «Recibido» / «En revisión») |
| G072 | Rechazado | = | = | Recusado | Declined | en: «Declined» para tarjeta/pasarela; para comprobante que la escuela no acepta: «Not accepted». pt: «recusado» (pagamento recusado) |
| G073 | En revisión | = | = | Em análise | Under review | pt: **«em análise»**, no «em revisão» (revisão = corrección de un texto) |
| G074 | Vencido | = | = | Vencido | Overdue | en: «Overdue» para cobros; «Past due» solo en suscripciones SaaS de la escuela. Una sola palabra: «Overdue» |
| G075 | Parcial | = | = | Parcial | Partial | Frase: «Pago parcial» / «Pagamento parcial» / «Partially paid» |
| G076 | Anulado | = | = | Cancelado | Voided | pt: «cancelado» (el cobro se anuló). en «Canceled» (una l) si es un plan |
| G077 | Reembolsado | = | = | Reembolsado | Refunded | |
| G078 | No aplica | = | = | Não se aplica | Waived | en: «Waived» si la escuela exonera el cobro; «N/A» solo en tablas. Es la «No aplica automática por grupo» de Monster |

### 2.4 Asistencia

Propuesta de set único (a confirmar en la página «Una palabra por cosa» del rediseño V2): **Presente · Ausente · Tarde · Justificada** (reemplaza la mezcla actual «Presente/Ausente/Tardanza/Justificada» vs «Asistió/Faltó/Llegó tarde/Excusada»).

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G079 | asistencia (módulo) | = | = | frequência | attendance | pt: «frequência» para el módulo y el %; «chamada» para el acto. Sin diéresis |
| G080 | pasar lista | = | = | fazer a chamada | take attendance | pt: «chamada» es el término de una escola/escolinha |
| G081 | Presente | = | = | Presente | Present | pt «presente» también es «regalo», pero en contexto no confunde |
| G082 | Ausente | = | = | Ausente | Absent | |
| G083 | Tarde | Retardo | Tardanza | Atraso | Late | MX escolar: «retardo». PE escolar: «tardanza». pt: sustantivo «Atraso» (neutro de género; «atrasado/atrasada» cambia con el atleta) |
| G084 | Justificada | = | = | Justificada | Excused | Concuerda con «falta». pt: «Falta justificada» en tablas anchas |
| G085 | falta (inasistencia) | = | falta / inasistencia | falta | absence | **«Falta» también es la infracción en un partido** (pt «falta», en «foul»). Nunca «fault» |
| G086 | lista de asistencia | = | = | lista de presença | attendance sheet | |
| G087 | porcentaje de asistencia | = | = | percentual de frequência | attendance rate | |
| G088 | clase | = | clase / sesión | aula | class | |
| G089 | entrenamiento | = | = | treino | practice | **en-US: «practice»**; «training» suena británico o a gimnasio |
| G090 | sesión | = | = | sessão | session | |
| G091 | clase de prueba | clase muestra / clase de prueba | = | aula experimental | trial class | pt: «aula experimental» es lo que dice el mercado |
| G092 | reposición de clase | = | recuperación de clase | reposição de aula | make-up class | |
| G093 | grupo (de entrenamiento) | = | = | turma | group | pt: «turma» (grupo de clase). «Grupo» en pt es un grupo de personas (WhatsApp) |
| G094 | horario | = | = | horário | schedule | |
| G095 | cupo | lugar | cupo / vacante | vaga | spot | «Cupos disponibles» → «vagas disponíveis» / «spots available». MX: «lugares disponibles» |
| G096 | lista de espera | = | = | lista de espera | waitlist | |

### 2.5 Deportes

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G097 | deporte | = | = | esporte | sport | **pt-PT «desporto» ✗** |
| G098 | fútbol | = | = | futebol | soccer | **en-US: «soccer».** «Football» es el americano |
| G099 | baloncesto | basquetbol | básquet / baloncesto | basquete | basketball | |
| G100 | voleibol | = | vóley | vôlei | volleyball | |
| G101 | natación | = | = | natação | swimming | |
| G102 | atletismo | = | = | atletismo | track and field | en-US: «athletics» no se usa |
| G103 | artes marciales | = | = | artes marciais | martial arts | |
| G104 | gimnasia | = | = | ginástica | gymnastics | |
| G105 | tenis | = | = | tênis | tennis | pt con acento |
| G106 | fútbol sala | fútbol rápido | fulbito / futsal | futsal | futsal / indoor soccer | CO también «microfútbol» y «fútbol de salón». `[REVISAR CON NATIVO]` MX/PE |
| G107 | piscina | alberca | piscina | piscina | pool | MX: «alberca» |

### 2.6 Competencia, espacios y equipamiento

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G108 | categoría | = | = | categoria | age group | «Sub-12» en es y pt; **«U12»** en en-US |
| G109 | equipo | = | = | time | team | pt: «time» para deportes; «equipe» para personal |
| G110 | convocatoria | = | = | convocação | call-up | es: ambiguo (llamado a jugadores / convocatoria abierta). pt: «convocação» para llamar jugadores; «inscrições abertas» para convocatoria abierta. en: «open registration» |
| G111 | convocar | = | = | convocar | call up | |
| G112 | torneo | = | = | torneio | tournament | pt: «campeonato» para formatos largos |
| G113 | liga | = | = | liga / campeonato | league | |
| G114 | partido | = | = | jogo | game | pt: «jogo» (uso común), «partida» (formal/arbitral). en: «game» por defecto; «match» solo en fútbol internacional `[REVISAR CON NATIVO]` |
| G115 | jornada (de liga) | = | fecha | rodada | round / matchday | **pt: «jornada» = jornada de trabajo ✗**. PE: «fecha 5» |
| G116 | jornada (de evaluación) | = | = | dia de avaliação | assessment day | Batería de pruebas |
| G117 | calendario de partidos | = | = | tabela de jogos | schedule | |
| G118 | marcador | = | = | placar | score | |
| G119 | tabla de posiciones | = | = | classificação | standings | |
| G120 | cancha | = | = | quadra / campo | court / field | pt: «quadra» (cubierta/arena), «campo» (césped). «Cancha» no es término general. en: «court» (baloncesto, tenis), «field» (fútbol) |
| G121 | sede | = | = (local) | unidade | location | pt: «sede» = oficina central. en: «venue» para eventos |
| G122 | instalación | = | = | instalação / espaço | facility | |
| G123 | reserva (de cancha) | = | = | reserva | booking | |
| G124 | uniforme | = | = | uniforme | uniform / kit | |
| G125 | camiseta | playera / jersey | camiseta | camisa | jersey | pt: «camisa» (de time). «Camiseta» en pt es la de algodón |
| G126 | dorsal | = | = | número da camisa | jersey number | pt «dorsal» se limita a carreras («número de peito») |
| G127 | balón | = | pelota / balón | bola | ball | |
| G128 | guayos | tachones / zapatos de fútbol | chimpunes | chuteiras | cleats | |
| G129 | planilla (de asistencia / jugadores) | cédula / lista | registro / lista | planilha (Excel) / súmula (jogo) | roster / spreadsheet | **PE: «planilla» es nómina**. pt: «súmula» es la planilla oficial de un juego |
| G130 | ficha del jugador | = | = | ficha do atleta | player profile | Scouting |
| G131 | batería de pruebas | = | = | bateria de testes | fitness assessment | `[REVISAR CON NATIVO]` en pt y en |
| G132 | evaluación | = | = | avaliação | assessment | |
| G133 | progreso | = | = | evolução | progress | pt: «evolução» suena más natural para desarrollo del atleta |

### 2.7 Documentos, firmas y legal

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G134 | carnet | credencial | carné | carteirinha | ID card | en: «membership card» si es del club |
| G135 | constancia | = | = | declaração | letter / certificate | «Constancia de inscripción» → pt «declaração de matrícula»; en «enrollment verification letter» |
| G136 | certificado | = | = | certificado | certificate | |
| G137 | firma electrónica | = | = | assinatura eletrônica | e-signature | |
| G138 | autorización del acudiente | autorización del tutor | autorización del apoderado | autorização do responsável | parental consent | en: «permission slip» en eventos escolares |
| G139 | exoneración de responsabilidad | = | = | termo de responsabilidade | liability waiver | |
| G140 | política de privacidad | aviso de privacidad | política de privacidad | política de privacidade | privacy policy | MX: el documento legal se llama «Aviso de Privacidad» `[REVISAR CON NATIVO]` y legal |
| G141 | términos y condiciones | = | = | termos de uso | terms of service | |
| G142 | documento de identidad | identificación oficial | documento de identidad | documento de identificação | ID | |
| G143 | registro civil | acta de nacimiento | partida de nacimiento | certidão de nascimento | birth certificate | |

### 2.8 Sistema, comunicaciones y tienda

| ID | es-CO | es-MX | es-PE | pt-BR | en-US | Nota de uso |
|---|---|---|---|---|---|---|
| G144 | inicio | = | = | início | home | |
| G145 | panel | = | = | painel | dashboard | |
| G146 | reportes | = | = | relatórios | reports | |
| G147 | configuración | = | = | configurações | settings | |
| G148 | perfil | = | = | perfil | profile | |
| G149 | iniciar sesión | = | = (ingresar) | entrar | sign in | `[REVISAR CON NATIVO]` PE «ingresar» |
| G150 | cerrar sesión | = | = (salir) | sair | sign out | |
| G151 | contraseña | = | = | senha | password | pt: «palavra-passe» ✗ |
| G152 | correo electrónico | = | = | e-mail | email | pt con guion |
| G153 | celular | = | = | celular | phone | en: «phone» en UI, «mobile number» en formularios |
| G154 | notificación | = | = | notificação | notification | |
| G155 | recordatorio | = | = | lembrete | reminder | |
| G156 | mensaje | = | = | mensagem | message | |
| G157 | plantilla de mensaje | = | = | modelo de mensagem | message template | Meta usa «modelo» en pt |
| G158 | descargar | = | = | baixar | download | pt: «transferir» ✗ |
| G159 | subir (un archivo) | = | cargar / subir | enviar / anexar | upload | pt: «enviar arquivo» |
| G160 | archivo | = | = | arquivo | file | pt: «ficheiro» ✗ |
| G161 | guardar | = | = | salvar | save | |
| G162 | pantalla | = | = | tela | screen | pt: «ecrã» ✗ |
| G163 | enlace | = | = | link | link | |
| G164 | contacto | = | = | contato | contact | pt: «contacto» ✗ |
| G165 | centro de ayuda | = | = | central de ajuda | help center | |
| G166 | soporte | = | = | suporte | support | |
| G167 | tienda | = | = | loja | store | |
| G168 | pedido | = | = | pedido | order | |
| G169 | suscripción | = | = | assinatura | subscription | pt: «subscrição» ✗ (Portugal) |
| G170 | prueba gratuita | = | = | período de teste | free trial | |

Total del glosario: **170 términos** (G001 a G170).

### 2.9 Nombres propios que NO se traducen

Se escriben **tal cual** en todos los idiomas, con su mayúscula oficial. Si llevan artículo, el género es el del idioma (la nota lo dice). No se les aplica plural ni minúscula, salvo «boleto».

| Nombre | País | Qué es | Reglas de escritura |
|---|---|---|---|
| PSE | CO | Débito bancario en línea | «PSE», mayúsculas. es: «el PSE» |
| Nequi, Daviplata, Bre-B | CO | Billeteras / llaves de pago | Tal cual. «Bre-B» con guion |
| Wompi, Bold, Efipay | CO | Pasarelas | Tal cual; no se muestran como categoría |
| SPEI | MX | Transferencia interbancaria | «SPEI», mayúsculas. «la transferencia SPEI» |
| CLABE | MX | Clave de 18 dígitos | «la CLABE». No traducir a pt/en: «CLABE number» en en |
| OXXO | MX | Pago en efectivo en tienda | «OXXO», mayúsculas. «pagar en OXXO» |
| Yape, Plin | PE | Billeteras | «Yape», «Plin». No «YAPE» |
| PagoEfectivo / CIP | PE | Pago en agentes y bancos | «PagoEfectivo»; el «código de pago (CIP)» |
| CCI | PE | Código de cuenta interbancario | |
| Pix | BR | Pago instantáneo | **«Pix»** (no «PIX»). pt: **«o Pix»** (masculino). «Pix copia e cola» y «chave Pix» |
| boleto | BR | Boleto bancário (código de barras) | minúscula, **masculino**: «o boleto». «Linha digitável», «2ª via do boleto». **Es-MX «boleto» (ticket) y pt «boleto» son homónimos**: nunca se traduce uno por el otro |
| Mercado Pago, Stripe, dLocal, PayPal | multi | Pasarelas | Tal cual, sin traducir ni ajustar mayúsculas |
| QR Code | multi | | pt y en: «QR Code». es: «código QR» |
| CURP, RFC, CFDI | MX | Identificación y fiscal | Mayúsculas. Son siglas, no se traducen |
| DNI, RUC, SUNAT | PE | | idem |
| CPF, CNPJ, CEP, NFS-e | BR | | idem |
| Mapi | multi | Asistente del producto | Tal cual |
| WhatsApp, SportMaps, Meta | multi | Marcas | Tal cual |

---

## 3. Reglas de formato por locale

**Regla madre:** nada se formatea a mano. Todo pasa por el módulo único `formatoFecha / formatoNumero / formatoDinero` (spec de i18n, fase 0) basado en `Intl`. Los ejemplos de abajo son **la salida esperada**; si una versión de Node/ICU difiere, manda `Intl` y se corrige esta tabla. **El idioma de la persona no cambia la moneda de un cobro** (D6): una escuela cobra en SU moneda; el locale solo decide cómo se escribe.

### 3.1 Números y dinero

Ejemplo: 1 234 567,89.

| Locale | Miles | Decimal | Ejemplo en su moneda | Notas |
|---|---|---|---|---|
| es-CO | `.` | `,` | COP: `$ 1.234.568` | Sin decimales (convención del producto; los pesos no se cobran con centavos). Espacio fino tras `$` |
| es-MX | `,` | `.` | MXN: `$1,234,567.89` | **Separadores invertidos respecto a es-CO.** `1.234` es mil doscientos treinta y cuatro en CO y uno coma doscientos treinta y cuatro en MX |
| es-PE | `,` | `.` | PEN: `S/ 1,234,567.89` | Símbolo «S/» + espacio duro |
| pt-BR | `.` | `,` | BRL: `R$ 1.234.567,89` | Espacio duro entre `R$` y la cifra. Siempre dos decimales |
| en-US | `,` | `.` | USD: `$1,234,567.89` | |

- **Monedas extranjeras: código ISO delante** para evitar el «$» ambiguo. Ej.: USD en es-MX `USD 1,234.56`; USD en pt-BR `US$ 1.234,56`; MXN en en-US `MX$1,234.56`; COP fuera de Colombia `COP 1,234,568`. Salida típica de `Intl`, verificar.
- En mensajes donde conviven monedas (WhatsApp de una escuela multimoneda): añadir el código tras la cifra: «$850.00 MXN».
- **Pesos colombianos y otras monedas sin centavos (COP, CLP, PYG):** 0 decimales. Real y sol: 2 decimales siempre («R$ 180,00», «S/ 120.00»), aunque la cifra sea redonda.
- **Negativos:** `-$ 1.234`; pero un saldo a favor **nunca** se muestra como negativo: se muestra como «saldo a favor / crédito / account credit» con valor positivo.
- **Cuotas y redondeo:** «3x de R$ 33,33» deja 1 centavo; la última cuota absorbe el sobrante. Se muestra el total real.
- **Porcentajes:** pt-BR y en-US `15%` sin espacio; es-* según `Intl` (la RAE pide espacio duro: `15 %`).
- **Cantidades grandes en texto**: cifras, no palabras («1.2 M» no se usa en importes).

### 3.2 Fechas, horas y zonas

| | es-CO | es-MX | es-PE | pt-BR | en-US |
|---|---|---|---|---|---|
| Corta | 05/02/2027 | 05/02/2027 | 05/02/2027 | 05/02/2027 | 2/5/2027 (**evitar**) |
| Larga | 5 de febrero de 2027 | 5 de febrero de 2027 | 5 de febrero de 2027 | 5 de fevereiro de 2027 | February 5, 2027 |
| Corta con mes | 5 feb 2027 | 5 feb 2027 | 5 feb 2027 | 5 fev. 2027 | Feb 5, 2027 |
| Día de la semana | viernes | viernes | viernes | sexta-feira | Friday |
| Hora | 3:30 p. m. | 3:30 p. m. | 3:30 p. m. | 15:30 («15h30» en prosa) | 3:30 PM |

- Meses y días **en minúscula** en español y portugués; en inglés, con mayúscula.
- Abreviaturas de mes en pt-BR: `jan., fev., mar., abr., mai., jun., jul., ago., set., out., nov., dez.` (**«set.»** es septiembre, no «sep.»).
- Hora: pt-BR usa 24 h; en-US 12 h; es-CO/MX/PE 12 h con «a. m./p. m.». `[REVISAR CON NATIVO]` MX y PE: muchas escuelas escriben horarios de entrenamiento en 24 h («17:00»); decidir un único formato para horarios de clase.
- **En en-US nunca numérico para fechas de otras personas:** se confunde `05/02` con 2 de mayo.
- **Zona horaria:** se guarda en UTC y se muestra en la **zona de la escuela**, no en la del navegador. México tiene varias (Ciudad de México y Monterrey UTC-6 sin horario de verano desde 2022; Quintana Roo UTC-5; frontera norte con horario de verano de EE. UU.). Perú: UTC-5 sin horario de verano. Brasil: cuatro zonas (Brasília UTC-3; Manaos UTC-4; Acre UTC-5; Fernando de Noronha UTC-2), sin horario de verano desde 2019. Colombia UTC-5. `[REVISAR CON NATIVO]` la lista antes de publicar.
- Primer día de la semana: domingo en los cinco locales según CLDR; leer de `Intl`, no codificar. Verificar.
- **Vencimientos «a final de día»:** un cobro que vence «el 5» vence a las 23:59:59 en la zona de la escuela, no en UTC.
- Cuidado con el 31 de diciembre y el cambio de año (casos de borde de la spec de i18n §5).

### 3.3 Teléfonos

Se **almacenan en E.164** (por ejemplo `+525512345678`, `+5511912345678`, `+51987654321`) y se muestran por locale.

| País | Prefijo | Móvil | Visualización |
|---|---|---|---|
| Colombia | +57 | 10 dígitos, empieza por 3 | `300 123 4567` |
| México | +52 | 10 dígitos (sin el «1» móvil desde 2019) | `55 1234 5678` (CDMX, GDL, MTY) / `442 123 4567` (resto) |
| Perú | +51 | 9 dígitos, empieza por 9 | `987 654 321` |
| Brasil | +55 | DDD de 2 dígitos + 9 dígitos | `(11) 91234-5678` (fijo: `(11) 3456-7890`) |
| EE. UU. | +1 | 10 dígitos | `(555) 123-4567` |

- Un solo campo con selector de país y validación por país; nunca un campo de texto libre.
- **WhatsApp:** `wa_id` de México y Brasil pueden llegar con particularidades históricas (el «1» tras `+52` en México antes de 2019; el noveno dígito en números brasileños antiguos). Normalizar siempre a E.164 antes de comparar o enviar. `[VERIFICAR EN DOCUMENTACIÓN DE META]` el comportamiento vigente.

### 3.4 Documentos de identidad por país

| País | Documento | Formato | Quién lo tiene | Notas |
|---|---|---|---|---|
| Colombia | CC / TI / RC / CE / PPT / NIT | CC: 6 a 10 dígitos | Adultos / menores 7-17 / menores 0-6 | Etiquetas: «Cédula», «Tarjeta de identidad», «Registro civil» |
| México | **CURP** | 18 caracteres, p. ej. `AAAA######HAAAAA##` | Casi todos, **también menores** | Es el identificador natural de un deportista menor. **RFC**: 13 caracteres (personas físicas), 12 (morales); solo para facturar |
| Perú | **DNI** | 8 dígitos | Adultos y menores (DNI de menor desde el nacimiento) | **RUC**: 11 dígitos (empieza por 10, 15, 17 o 20); solo para facturar. **CE** para extranjeros |
| Brasil | **CPF** | 11 dígitos, `123.456.789-09` | Adultos; muchos menores no lo tienen | **CNPJ**: 14 dígitos, `12.345.678/0001-95`. **RG** y **certidão de nascimento** como alternativas para menores. Los dígitos verificadores se validan |
| EE. UU. | — | — | — | **SSN: NUNCA.** No se solicita, no se almacena, no tiene campo. Para facturación, lo resuelve la pasarela. En caso de duda, el campo no existe |

- Un menor puede **no tener** el documento «estándar» de su país: dejar documento alternativo (certidão, partida, acta).
- **Mostrar enmascarado** (`••••••789-09`, últimos 3 a 4 caracteres) salvo para quien tiene la autoridad. Los documentos son datos personales: LGPD (BR), Ley 29733 (PE), LFPDPPP (MX), Ley 1581 (CO) `[REVISAR CON NATIVO]` y legal local.
- Etiquetas del campo en cada idioma, no solo en el país: en una escuela mexicana con interfaz en inglés, el campo se llama «CURP», no «National ID».

### 3.5 Direcciones

| País | Campos y orden | Ejemplo |
|---|---|---|
| Colombia | nomenclatura, barrio, municipio, departamento | `Cra 7 # 12-34, Chapinero, Bogotá, Cundinamarca` |
| México | calle, núm. exterior, núm. interior, colonia, alcaldía/municipio, ciudad, estado, C. P. (5 dígitos) | `Av. Insurgentes Sur 1234, int. 5, Col. del Valle, Benito Juárez, Ciudad de México, CDMX, 03100` |
| Perú | avenida/jirón/calle y número, distrito, provincia, departamento, **referencia** | `Av. Arequipa 1234, Lince, Lima, Lima. Ref.: frente al parque` |
| Brasil | logradouro (rua/avenida), número, complemento, bairro, cidade, UF, **CEP** `01310-100` | `Av. Paulista, 1000, apto 52, Bela Vista, São Paulo, SP, 01310-100` |
| EE. UU. | street, apt, city, state (2 letras), ZIP | `1234 Main St, Apt 5, Austin, TX 78701` |

- Sin asumir que existe «departamento» o «estado» (en Perú es una división, en México es otra, y se llaman distinto).
- **Perú y Colombia** necesitan campo de «referencia» (muchas direcciones se ubican por punto de referencia).
- **Brasil:** el CEP autocompleta logradouro/bairro/cidade (API pública). `[REVISAR CON NATIVO]` el flujo.

### 3.6 Nombres y orden

- México, Perú, Colombia: **dos apellidos**. México: «Nombre(s), Apellido paterno, Apellido materno». No asumir `nombre + apellido`.
- Brasil: «nome completo»; «nome social» existe y es legalmente reconocido: respetarlo en pantallas y mensajes si el campo existe.
- en-US: first name / last name. No exigir segundo nombre.
- Orden alfabético con `Intl.Collator('<locale>')` (no `localeCompare` sin locale, ni `sort()` por defecto): «Ñ», «Ç», tildes. Normalizar a NFC al guardar.

---

## 4. Reglas técnicas de i18n para el equipo

### 4.1 Claves, no texto

- **Nunca texto de interfaz escrito directo** en un archivo migrado (lo caza el lint de la fase 0). Todo texto sale de una clave.
- Convención: `modulo.pantalla.elemento` (por ejemplo `estadoCuenta.pagos.vacio`, `cobros.boton.pagarAhora`). Claves **descriptivas en inglés técnico o español legible**, no el texto como clave (decisión D2).
- **No reutilizar una clave entre dos significados.** «Cancelar» (cerrar un diálogo), «Cancelar cobro» (anular) y «Cancelado» (estado) son tres claves. «Pago» (sustantivo) y «Pagado» (estado) son claves distintas aunque en es compartan raíz.
- **Comentario de traductor obligatorio** en toda clave ambigua: dónde aparece, qué significa y cuánto espacio tiene. Una clave sin comentario no entra a revisión.
- Estructura de archivos: base `es` (fuente, = es-CO) más **sobrescrituras por país** `es-MX` y `es-PE` que solo contienen las claves que cambian; `pt-BR` y `en-US` completos. Cadena de respaldo: `es-MX → es`, `es-PE → es`. La prueba de cobertura exige que **toda clave de una sobrescritura exista en la base** (no huérfanas) y que `pt-BR` y `en-US` tengan **exactamente** las claves del español.
- **No componer texto con vocabulario interpolado** (`"El {{acudiente}} ..."`): artículo, género y número cambian entre idiomas. Se admite solo para vocabulario de igual género y número, y siempre con comentario. Por defecto, **la frase completa en cada clave**.

### 4.2 Plurales

- Usar la API de plurales de la librería (`Intl.PluralRules`), con sufijos de clave (`_one`, `_many`, `_other`); jamás `{{n}} pago(s)` ni añadir «s» a mano.
- **es:** `one` (1), `many` (millones exactos: «1 millón **de** cobros»), `other`. Hay que definir las tres formas aunque `many` casi nunca aparezca.
- **pt-BR:** `one` abarca **0 y 1** (en pt, «0» se trata como singular en CLDR), `many` (millones exactos: «1 milhão **de** reais», «2 milhões **de** reais»), `other`. Resultado típico: «0 cobrança» aunque el hablante diga «0 cobranças». **Solución:** definir una clave `_zero` explícita para los casos en que el cero tiene sentido propio.
- **en-US:** solo `one` / `other`.
- **Casos de cero y uno con sentido propio** (no solo gramatical): «Vence hoy / mañana / en 3 días» → «Vence hoje / amanhã / em 3 dias» → «Due today / tomorrow / in 3 days». Se resuelve con claves distintas, no con plural.
- Ordinales: es y pt «1.º» / «1º»; en «1st». Evitar ordinales en la interfaz.

### 4.3 Género y concordancia

- **pt-BR** concuerda en género con mucha frecuencia (adjetivos, participios, artículos, «obrigado/obrigada»). **es** menos. **en** casi nada.
- Reglas de redacción:
  - Preferir **sustantivos y formas neutras**: «Boas-vindas, Ana!» en vez de «Bem-vinda/o»; «Te damos la bienvenida» en vez de «Bienvenido/a»; «Agradecemos» en vez de «Obrigado/a»; «Responsável» (común) en vez de «Pai/Mãe».
  - **Nada de `@`, `x`, `e`, ni «(a)»** en la interfaz (`todos/as`, `atleta(s)`): es feo, rompe lectores de pantalla y no se traduce. Reformular («todas las personas», «todas as pessoas»). `[REVISAR CON NATIVO]` como política editorial.
  - Si no hay forma neutra y se conoce el género de la persona (campo del perfil), usar contexto (`_female`, `_male`) o ICU `select`. Si no se conoce, la forma masculina plural genérica es la convención más segura en pt-BR, pero se evita con reformulación.
  - **Artículos antes de variables:** nunca pegues `o/a/os/as` ni `do/da/no/na` delante de un nombre variable (nombre de escuela, de deportista). «Em {{escola}}» es seguro; «na {{escola}}» y «a {{escola}}» fallan según el nombre. Ver las plantillas de §5.
- Las **insignias de estado** de pt-BR van en masculino invariable (§1.1 duda 11).

### 4.4 Longitud de los textos

- **pt-BR suele ser un 20 a 30 % más largo que es en frases**; en-US suele ser igual o un poco más corto. Pero **no siempre**: «Estado de cuenta» → «Extrato» es más corto. Se diseña para el caso largo.
- **Presupuesto por defecto:** todo contenedor con texto (botón, columna, pestaña, chip) se dimensiona al **130 % del texto es-CO más largo**, y se prueba con el pseudo-idioma.

| es-CO | caracteres | pt-BR | caracteres | en-US | caracteres |
|---|---|---|---|---|---|
| Aún no tienes pagos pendientes | 30 | Você ainda não tem pagamentos pendentes | 40 (+33 %) | You have no pending payments | 28 |
| Enviar comprobante de pago | 26 | Enviar comprovante de pagamento | 31 (+19 %) | Send proof of payment | 21 |
| Ver detalle del cobro | 21 | Ver detalhes da cobrança | 24 (+14 %) | View charge details | 19 |
| Estado de cuenta | 16 | Extrato | 7 (-56 %) | Account statement | 17 |
| Pagar ahora | 11 | Pagar agora | 11 | Pay now | 7 |

- Los botones de WhatsApp tienen un tope de **25 caracteres** (Meta): «Pagar ahora» y «Pagar agora» caben; «Ver comprobante de pago» (24) justo; «Enviar comprovante de pagamento» (31) **no**. Redactar los botones **para el límite**, no recortar después.
- **Nunca truncar con `...` el texto de un estado, un monto o una fecha.** Si no cabe, se pasa a dos líneas o se cambia la etiqueta.
- Capturas en pt-BR de las pantallas clave (estado de cuenta, pagos, inicio) son parte de la definición de «terminado» (spec de i18n §7).

### 4.5 No concatenar frases

- **Nunca** `"Tienes " + n + " pagos"` ni `"Pagó " + monto + " el " + fecha`. El orden de las palabras cambia entre idiomas («R$ 180,00 em atraso» frente a «Overdue: $45.00» frente a «Vencido: $ 150.000»).
- Una frase = una clave con variables con nombre: `Faltan {{count}} días para el vencimiento de {{monto}}`.
- Para enlaces, negritas o iconos dentro de una frase: componente de la librería (`<Trans>` con marcadores `<1>…</1>`), no tres claves pegadas.

### 4.6 Nombres propios y datos de la base

- **No traducir** nombres de pasarelas ni de medios de pago (§2.9). No tienen clave de traducción: son constantes.
- **El contenido que escribe la escuela** (nombre de un plan, de un grupo, de una categoría, el título de un torneo) **no se traduce** ni se le aplica plural/género. Los textos **del sistema** sí.
- **Valores de base que NUNCA se muestran crudos:** `overdue`, `partial`, `absent`, `bank_transfer`, `school_admin`, `football`, códigos de moneda, de país o de rol. Toda etiqueta de un valor de base sale de **una función** (`etiquetaEstadoPago`, `etiquetaAsistencia`, estados de invitaciones, referidos, torneos, instalaciones: spec de i18n §2.1) que recibe el locale. Un valor desconocido muestra un texto neutro («—» o «Estado desconocido») y **registra el error**: nunca `undefined`, nunca `snake_case`.
- Prueba obligatoria: recorrer **todos** los valores de cada enum de base por cada locale y verificar que ninguno devuelve la clave ni el valor crudo.
- Nombres de país, idioma y moneda: con `Intl.DisplayNames`. El selector de idioma muestra cada idioma **en su propia lengua**: «Español (México)», «Español (Perú)», «Português (Brasil)», «English (US)».

### 4.7 Otras reglas que se olvidan

- **`<html lang>` dinámico** (`es-MX`, `pt-BR`, `en-US`), no el `es` fijo de hoy; también en correos y PDF. Afecta a lectores de pantalla y a la corrección ortográfica del navegador.
- **Fuentes de PDF y correo** con soporte completo de `ã õ ç ñ á é í ó ú ¿ ¡`. Probar un PDF con «Conceição», «Peña» y «Ñuñoa».
- **Mayúsculas:** nada de `text-transform: capitalize` (rompe «de», «e», «do») ni `uppercase` en textos largos. Sentence case en todos los idiomas.
- **Un solo módulo de unidades:** guardar en métrico (kg, cm); mostrar en lb y ft/in solo en en-US.
- **Alfabetizar y buscar** sin distinguir tildes (`Intl.Collator` con `sensitivity: 'base'`): buscar «Joao» debe hallar «João».
- **Moneda y locale son independientes:** un padre con interfaz en inglés ve los montos de su escuela colombiana en pesos, escritos como en-US (`COP 150,000`), no convertidos.
- **Pseudo-idioma** (spec de i18n §5): `[!! Éstä ës lä clävë !!]` con +30 % de longitud, para ver qué quedó sin traducir y qué se desborda.

### 4.8 Microcopy canónico (para que todos digan lo mismo)

| Situación | es-CO | es-MX | es-PE | pt-BR | en-US |
|---|---|---|---|---|---|
| Error genérico | Algo salió mal. Inténtalo de nuevo. | = | = | Algo deu errado. Tente novamente. | Something went wrong. Try again. |
| Sin conexión | Sin conexión. Revisa tu internet. | = | = | Sem conexão. Verifique sua internet. | You're offline. Check your connection. |
| Pago recibido | ¡Listo! Recibimos tu pago. | = | = | Tudo certo! Recebemos seu pagamento. | Done! We received your payment. |
| Vacío de pagos | Aún no tienes pagos pendientes. | = | = | Você ainda não tem pagamentos pendentes. | You have no pending payments. |
| Confirmar anulación | ¿Anular este cobro? No se puede deshacer. | = | = | Cancelar esta cobrança? Não é possível desfazer. | Void this charge? This can't be undone. |
| Archivo muy grande | El archivo es muy pesado. Máximo 5 MB. | = | = | O arquivo é grande demais. Máximo de 5 MB. | That file is too large. The limit is 5 MB. |

Nota: en pt-BR «Cancelar esta cobrança?» se acepta para anular (en pt «cancelar» = anular, a diferencia de es-CO y es-PE).

---

## 5. Plantillas de WhatsApp

### 5.1 Notas de aprobación y de región (Meta)

> Los datos de esta sección son los vigentes a la fecha de redacción; **la política de Meta cambia**. Antes de enviar a aprobación, verificar con la documentación de WhatsApp Business `[VERIFICAR EN DOCUMENTACIÓN DE META]`.

- **Una plantilla por idioma, y cada una se aprueba por separado.** La misma plantilla (mismo nombre) puede tener varias **traducciones**, cada una con su código de idioma y su propia aprobación. No se envía una plantilla `es_MX` a un destinatario que debería recibir `pt_BR`.
- **Códigos de idioma de Meta** a usar: `es_CO`, `es_MX`, `es_PE`, `pt_BR`, `en_US`. Existen también `es` (genérico) y `es_ES`. **Nunca `pt_PT`** ni `en_GB`. Crear versiones por país de español **solo cuando el vocabulario cambia de verdad** (acudiente / tutor / apoderado; ponerse al día / al corriente / regularizar; comprobante / voucher). Si dos países comparten un texto idéntico, usar el mismo cuerpo en ambos códigos o `es`.
- **Meta valida que el texto esté realmente en el idioma declarado.** Un cuerpo en portugués enviado como `en_US`, o con muchos anglicismos y en `pt_BR`, puede rechazarse por desajuste de idioma. No mezclar idiomas dentro de una plantilla.
- **Categoría:** los recordatorios y avisos de cobro sobre una relación existente se registran como `UTILITY`. Cualquier tono de venta («¡Aprovecha!», descuentos, invitaciones) la empuja a `MARKETING` (más cara, con más restricciones). Meta puede **recategorizar** sin aviso previo. Mantener cobros, recordatorios y comprobantes limpios de promoción.
- **Límites habituales:** cuerpo hasta 1024 caracteres; cabecera de texto hasta 60; pie hasta 60; **texto de botón hasta 25**. Los nombres de plantilla van en minúsculas, números y guion bajo. Una variable **no puede ir al inicio ni al final del cuerpo**; los parámetros no admiten saltos de línea ni tabulaciones ni más de 4 espacios seguidos. Demasiadas variables para un texto corto se rechaza.
- **Ejemplos de valores** son obligatorios al enviar (por cada variable). Deben parecer reales y estar **en el idioma y formato del destinatario**.
- **Tiempos de aprobación:** desde minutos hasta varios días (la spec de i18n asume «días» y pide enviarlas desde la fase 1). Rechazos típicos: variables mal puestas, texto ambiguo, tono promocional en `UTILITY`, falta de coherencia entre nombre de plantilla y contenido.
- **Ventana de 24 horas:** fuera de ella, **solo** plantillas aprobadas; dentro, texto libre. El recordatorio de mora casi siempre cae fuera de la ventana.
- **Precio por mensaje según el país del destinatario** (Colombia, México, Perú, Brasil y EE. UU. tienen tarifas distintas) y por categoría. No asumir que el costo de una plantilla colombiana es el mismo en Brasil.
- **Datos formateados ANTES de enviar:** monto y fecha se pasan como **texto ya formateado** en el locale del destinatario y la moneda de la escuela (`R$ 180,00`, `5 de fevereiro`), nunca como números crudos ni en el formato del servidor.
- **Idioma por destinatario:** lo decide la preferencia de la persona (`profiles.preferred_language`), luego el idioma de la escuela (`whatsapp_settings.default_locale`), y por último el del país del teléfono. `user_devices.locale` no manda en WhatsApp.
- **Registro formal vs informal:**
  - es-CO y es-MX: tuteo, cálido, sin emojis en cobros.
  - **es-PE: «usted»** con los apoderados `[REVISAR CON NATIVO]`.
  - **pt-BR: «você»**, saludo informal («Olá, Fernanda!»), cuerpo claro y respetuoso. **No** «Prezado(a)» (carta formal), no «caro cliente».
  - en-US: «Hi {{name}},» y frases cortas.
- **Cobros: nada que humille ni amenace** en ningún idioma: no mencionar a terceros, no «deuda», no plazos con consecuencias, no el nombre del menor delante de otros (un chat con varias personas). En pt-BR, «inadimplente» ✗ (§1.1 duda 5). **Ventana horaria de envío de cobros:** respetar la norma de cada país (Colombia, Ley 2300 de 2023; Brasil, CDC y autorregulación; México y Perú, propias) `[REVISAR CON NATIVO]` y legal local antes de activar el recordatorio automático.
- **Consentimiento de contacto por WhatsApp** (opt-in): el que exige cada país y Meta. No se escribe a familias por heurística (ver regla del proyecto).
- **Botones de URL dinámica:** el enlace de pago va en un botón, no en el cuerpo (el cuerpo no puede terminar en variable).

### 5.2 Variables comunes a las seis plantillas

| Variable | Contenido | Ejemplo (por idioma, mismos datos de muestra) |
|---|---|---|
| `{{1}}` | Nombre de la persona que recibe | Marcela / Carolina / Rosa / Fernanda / Jordan |
| `{{2}}` | Nombre del atleta | Santiago / Diego / Mateo / Lucas / Ava |
| `{{3}}` | Nombre de la escuela | Escuela Deportiva Halcones / Academia Deportiva Águilas / Academia Deportiva Cóndores / Escola de Futebol Tubarões / Westside Youth Soccer |
| `{{4}}` | Monto, ya formateado | `$ 150.000` / `$850.00 MXN` / `S/ 120.00` / `R$ 180,00` / `$45.00` |
| `{{5}}` | Fecha, ya formateada | 5 de febrero / 5 de febrero / 5 de febrero / 5 de fevereiro / February 5 |

Nombres de plantilla (iguales en todos los idiomas; cambia el código de idioma): `cobro_nuevo_mensualidad`, `recordatorio_vencimiento`, `cobro_vencido`, `comprobante_recibido`, `pago_registrado`, `comprobante_con_observaciones`.

Botones (≤ 25 caracteres): «Pagar ahora» / «Pagar ahora» / «Pagar ahora» / «Pagar agora» / «Pay now» (URL dinámica); «Ver recibo» / «Ver recibo» / «Ver recibo» / «Ver recibo» / «View receipt» (URL dinámica).

### 5.3 Los seis mensajes en los cinco idiomas

Notas de construcción: ninguna variable abre ni cierra el cuerpo; no hay artículo delante de una variable de nombre propio (`Foi gerada a cobrança ... em {{3}}`, no `na {{3}}`); en el mensaje 4 y 6 se dice **recibido / no pudimos validar**, nunca «aprobado».

#### M1. Nuevo cobro (UTILITY) · `cobro_nuevo_mensualidad` · botón «Pagar ahora»

| Idioma | Texto |
|---|---|
| es_CO | Hola, {{1}}. {{3}} generó el cobro de la mensualidad de {{2}} por {{4}}. Vence el {{5}}. Puedes pagarlo con el botón de abajo; si ya lo hiciste, ignora este mensaje. |
| es_MX | Hola, {{1}}. {{3}} generó el cobro de la mensualidad de {{2}} por {{4}}. La fecha límite de pago es el {{5}}. Puedes pagar con el botón de abajo; si ya lo hiciste, ignora este mensaje. |
| es_PE | Hola, {{1}}. {{3}} le informa que ya está disponible la mensualidad de {{2}} por {{4}}, con vencimiento el {{5}}. Puede pagarla con el botón de abajo; si ya lo hizo, por favor ignore este mensaje. |
| pt_BR | Olá, {{1}}! Foi gerada a cobrança da mensalidade de {{2}} em {{3}}, no valor de {{4}}, com vencimento em {{5}}. Para pagar, use o botão abaixo. Se você já pagou, é só ignorar esta mensagem. |
| en_US | Hi {{1}}, the monthly fee for {{2}} at {{3}} is ready: {{4}}, due {{5}}. You can pay with the button below. If you've already paid, you can ignore this message. |

#### M2. Recordatorio antes del vencimiento (UTILITY) · `recordatorio_vencimiento` · botón «Pagar ahora»

| Idioma | Texto |
|---|---|
| es_CO | Hola, {{1}}. Te recordamos que la mensualidad de {{2}} en {{3}} por {{4}} vence el {{5}}. Para pagar a tiempo, usa el botón de abajo. ¡Gracias! |
| es_MX | Hola, {{1}}. Te recordamos que el pago de la mensualidad de {{2}} en {{3}} por {{4}} vence el {{5}}. Para pagar a tiempo, usa el botón de abajo. ¡Gracias! |
| es_PE | Hola, {{1}}. Le recordamos que la mensualidad de {{2}} en {{3}}, por {{4}}, vence el {{5}}. Para pagar a tiempo, use el botón de abajo. ¡Gracias! |
| pt_BR | Olá, {{1}}! Passando para lembrar que a mensalidade de {{2}} em {{3}}, no valor de {{4}}, vence em {{5}}. Para pagar em dia, use o botão abaixo. Agradecemos a atenção! |
| en_US | Hi {{1}}, a quick reminder that the monthly fee for {{2}} at {{3}} ({{4}}) is due on {{5}}. Use the button below to pay on time. Thank you! |

#### M3. Cobro vencido (UTILITY) · `cobro_vencido` · botón «Pagar ahora»

| Idioma | Texto |
|---|---|
| es_CO | Hola, {{1}}. Notamos que la mensualidad de {{2}} en {{3}} por {{4}} venció el {{5}} y aún figura pendiente. Puedes ponerte al día con el botón de abajo. Si ya pagaste, envíanos el comprobante por este chat. Gracias por tu atención. |
| es_MX | Hola, {{1}}. Te escribimos de {{3}}: la mensualidad de {{2}} por {{4}} venció el {{5}} y todavía aparece pendiente. Puedes ponerte al corriente con el botón de abajo. Si ya pagaste, envíanos tu comprobante por este chat. Gracias por tu atención. |
| es_PE | Hola, {{1}}. Le escribimos de {{3}}: la mensualidad de {{2}}, por {{4}}, venció el {{5}} y aún figura como pendiente. Puede regularizarla con el botón de abajo. Si ya pagó, envíenos el voucher de su pago por este chat. Gracias por su atención. |
| pt_BR | Olá, {{1}}. Mensagem de {{3}}: a mensalidade de {{2}}, no valor de {{4}}, venceu em {{5}} e ainda consta como em aberto. Você pode regularizar o pagamento pelo botão abaixo. Se já pagou, envie o comprovante por aqui mesmo. Agradecemos a atenção. |
| en_US | Hi {{1}}, a note from {{3}}: the monthly fee for {{2}} ({{4}}) was due on {{5}} and still shows as unpaid. You can pay with the button below. If you've already paid, please send your proof of payment right here in this chat. Thank you. |

#### M4. Comprobante recibido (acuse, sin validar) (UTILITY) · `comprobante_recibido` · sin botón

| Idioma | Texto |
|---|---|
| es_CO | Hola, {{1}}. Recibimos tu comprobante de pago ({{4}}) correspondiente a {{2}}. {{3}} lo revisará y te avisará cuando el pago quede registrado. No necesitas enviarlo de nuevo. |
| es_MX | Hola, {{1}}. Recibimos tu comprobante de pago ({{4}}) correspondiente a {{2}}. {{3}} lo revisará y te avisará cuando el pago quede registrado. No necesitas volver a enviarlo. |
| es_PE | Hola, {{1}}. Recibimos el voucher de su pago ({{4}}) correspondiente a {{2}}. {{3}} lo revisará y le avisará cuando el pago quede registrado. No es necesario que lo envíe nuevamente. |
| pt_BR | Olá, {{1}}! Recebemos o comprovante de pagamento ({{4}}) referente a {{2}}. A análise será feita por {{3}}, e você receberá um aviso assim que o pagamento for registrado. Não precisa enviar de novo. |
| en_US | Hi {{1}}, we received your proof of payment ({{4}}) for {{2}}. {{3}} will review it and let you know once the payment is recorded. You don't need to send it again. |

#### M5. Pago registrado (UTILITY) · `pago_registrado` · botón «Ver recibo»

| Idioma | Texto |
|---|---|
| es_CO | Hola, {{1}}. {{3}} registró tu pago de {{4}} del {{5}} por la mensualidad de {{2}}. ¡Gracias! Puedes consultar tu recibo con el botón de abajo. |
| es_MX | Hola, {{1}}. {{3}} registró tu pago de {{4}} del {{5}} por la mensualidad de {{2}}. ¡Gracias! Puedes consultar tu recibo con el botón de abajo. |
| es_PE | Hola, {{1}}. {{3}} registró su pago de {{4}} del {{5}} correspondiente a la mensualidad de {{2}}. ¡Gracias! Puede consultar su recibo con el botón de abajo. |
| pt_BR | Olá, {{1}}! Pagamento registrado: {{4}}, feito em {{5}}, referente à mensalidade de {{2}} em {{3}}. Agradecemos! Você pode consultar o recibo pelo botão abaixo. |
| en_US | Hi {{1}}, {{3}} has recorded your payment of {{4}} made on {{5}} for {{2}}'s monthly fee. Thank you! You can view your receipt with the button below. |

#### M6. Comprobante con observaciones (UTILITY) · `comprobante_con_observaciones` · sin botón

| Idioma | Texto |
|---|---|
| es_CO | Hola, {{1}}. No pudimos validar el comprobante enviado para la mensualidad de {{2}} en {{3}}. Puede que la imagen no se vea completa o que el valor no coincida con el cobro. ¿Puedes enviarnos uno nuevo por este chat? Si tienes dudas, responde este mensaje. |
| es_MX | Hola, {{1}}. No pudimos validar el comprobante que enviaste para la mensualidad de {{2}} en {{3}}. Puede que la imagen no se vea completa o que el monto no coincida con el cobro. ¿Nos lo puedes enviar de nuevo por este chat? Si tienes dudas, responde este mensaje. |
| es_PE | Hola, {{1}}. No pudimos validar el voucher enviado para la mensualidad de {{2}} en {{3}}. Es posible que la imagen no se vea completa o que el monto no coincida con el cobro. ¿Podría enviarnos uno nuevo por este chat? Si tiene alguna consulta, responda a este mensaje. |
| pt_BR | Olá, {{1}}! Não conseguimos validar o comprovante enviado para a mensalidade de {{2}} em {{3}}. A imagem pode estar cortada ou o valor pode não coincidir com o da cobrança. Você poderia enviar um novo comprovante por aqui? Qualquer dúvida, é só responder esta mensagem. |
| en_US | Hi {{1}}, we couldn't verify the proof of payment sent for {{2}}'s monthly fee at {{3}}. The image may be cut off, or the amount may not match the charge. Could you send a new one in this chat? If you have any questions, just reply to this message. |

### 5.4 Decisiones de redacción que conviene conocer

- **«Ponerte al día» (CO) / «al corriente» (MX) / «regularizar» (PE) / «regularizar o pagamento» (BR):** son el mismo concepto con el verbo que usa cada lector. No cambiar por «saldar» ni «cancelar».
- **Voucher (PE) y comprobante (resto):** sobre el voucher, `[REVISAR CON NATIVO]` con una familia peruana real. Si la escuela usa «constancia de pago», se cambia una sola palabra por plantilla.
- **No «aprobado».** El acuse (M4) dice «lo revisará»; la confirmación (M5) dice «registró». La escuela valida; el sistema no promete aprobación.
- **Montos:** el monto va **ya formateado** en `{{4}}`. En M3 se omite «mora» y «recargo» a propósito; si la escuela cobra recargo, se agrega una **variable de recargo** y una plantilla aparte (otro texto, otra aprobación).
- **Fechas:** `{{5}}` sin año y sin día de la semana en el cuerpo (más corto y menos propenso a errores); si falta el año, el mensaje no cruza año.
- **Cierre de cada mensaje:** el último párrafo siempre es un texto fijo (Meta no acepta variable al final).

---

## 6. Lista de chequeo de calidad y errores típicos

### 6.1 Lista de chequeo para el revisor nativo (antes de publicar un idioma)

Quien revisa es **nativo del país** (no «hablante fluido») y firma el resultado. Cada punto se responde sí/no con captura.

**A. Idioma y registro**
1. ¿El tratamiento es uniforme en toda la interfaz (tú / você / you; usted en WhatsApp PE si se decidió)?
2. ¿Hay alguna forma de otro país (vos, vosotros, tu/clica en pt-BR, pt-PT, británico en en-US)?
3. ¿El tono es cálido y claro, no robótico, no coloquial en exceso, no amenazante en cobros?
4. ¿Suena escrito por una persona del país o hay palabras que delatan que viene del español colombiano?

**B. Terminología**
5. ¿Cada concepto del glosario (§2) usa **un solo** término en todo el producto? (buscar sinónimos: «cobrança/fatura/boleto», «acudiente/tutor/apoderado», «voucher/comprobante»).
6. ¿Los nombres propios (§2.9) están intactos y con su género correcto («o Pix», «o boleto»)?
7. ¿Ninguna etiqueta de estado muestra el valor crudo de la base?
8. ¿No aparece «aprobado» asociado a un comprobante de la familia?
9. ¿Los términos marcados `[REVISAR CON NATIVO]` en esta guía fueron decididos (y se actualizó el glosario)?

**C. Formato**
10. ¿Monedas, miles y decimales correctos por locale (§3.1)? ¿«$» ambiguo resuelto con código?
11. ¿Fechas y horas correctas, sin numérico ambiguo en en-US, con meses en minúscula en es/pt?
12. ¿Teléfonos, documentos, direcciones y orden de nombres correctos por país (§3.3 a §3.6)?
13. ¿No se pide SSN, ni CURP a quien no es de México, ni CPF a quien no es de Brasil?

**D. Gramática y estilo**
14. ¿Concordancia correcta de género y número, sin «(a)», `@`, `x`, `e`?
15. ¿Plurales correctos con 0, 1, 2 y 1.000.000 en pt-BR y es?
16. ¿Sentence case en botones y títulos (nada de Title Case)?
17. ¿Ortografía correcta de cada país (México, carné, ideia, canceled)?
18. ¿Puntuación del idioma (sin espacio antes de `?` en pt, `¿?` y `¡!` en es, coma de Oxford en en)?

**E. Técnico y layout**
19. ¿Ningún texto se desborda o se corta en móvil (320 px de ancho) en pt-BR?
20. ¿Los botones de WhatsApp tienen ≤ 25 caracteres?
21. ¿PDF, correo y página pública (`/e/:token`) en el idioma correcto, con tildes y eñes?
22. ¿`<html lang>` y `Content-Language` correctos?
23. ¿El pseudo-idioma no deja nada sin traducir?
24. ¿Las capturas de las pantallas clave (estado de cuenta, pagos, inicio) en el idioma fueron revisadas?

**F. WhatsApp**
25. ¿Las seis plantillas están aprobadas en su código de idioma exacto (`es_MX`, `es_PE`, `pt_BR`, `en_US`)?
26. ¿Ninguna plantilla con variable al inicio o al final?
27. ¿Los ejemplos de valores están en el formato local?
28. ¿Se respeta la ventana de contacto de cobranza del país `[REVISAR CON NATIVO]` y legal?

**G. Legal y cierre**
29. ¿Textos legales (privacidad, términos) revisados por un abogado local, no solo por un traductor?
30. ¿Se avisa a la escuela qué partes siguen en español si el idioma se publica incompleto (spec de i18n §7)?

### 6.2 Errores típicos de calco que hay que cazar

#### a) Español «de máquina» (en es-CO, es-MX, es-PE)

| Máquina | Natural | Por qué |
|---|---|---|
| Realizar un pago | **Pagar** | calco de «make a payment». El verbo ya está |
| Su pago ha sido procesado exitosamente | **¡Listo! Recibimos tu pago.** | calco de «has been processed successfully» |
| Ha ocurrido un error | **Algo salió mal.** | calco de «an error has occurred» |
| Por favor, haga clic aquí | **Toca aquí** / **Haz clic aquí** | «por favor» y «usted» de ventanilla |
| Contáctenos | **Escríbenos** | |
| Actualmente (todo) | **Ahora** | «actually/currently» en exceso |
| Remover | **Quitar / eliminar** | calco de «remove» |
| Soportar (un formato) | **Admitir / ser compatible** | calco de «support» |
| Aplicar un descuento | **Aplicar descuento** (ok) / **Descontar** | aceptado, pero no abusar |
| Click | **clic** (RAE) | plural «clics» |
| Librería (código) | **Biblioteca** | falso amigo de «library» |
| Compañía (por empresa) | **Empresa** | |
| Disponible para descarga | **Descargable / Puedes descargarlo** | |
| Asistencia (de ayuda) | **Ayuda / soporte** | «asistencia» aquí es «attendance» |
| Matrícula / inscripción en inglés | ver glosario G022-G024 | |
| Cancelar el pago (= pagar) | **Pagar** / **Anular el cobro** | polisemia CO/PE vs MX |

#### b) Falsos amigos entre español y portugués (en pt-BR)

| Español | Falso amigo en pt | pt-BR correcto |
|---|---|---|
| fecha (date) | «fecha» (= él/ella cierra) | **data** |
| apellido | **apelido** (= apodo) | **sobrenome** |
| largo (long) | «largo» (= ancho) | **longo / comprido** |
| exquisito | «esquisito» (= raro) | **delicioso / ótimo** |
| cuota (installment) | «cota» (= cuota-parte, tope) | **parcela** |
| abono (pago parcial) | «abono» (= bono, prima) | **pagamento parcial** |
| carpeta | «carpeta» no existe | **pasta** |
| propina (tip) | «propina» (= soborno, o la matrícula en Portugal) | **gorjeta** |
| todavía | «todavia» (= sin embargo) | **ainda** |
| jornada | «jornada» (= jornada laboral) | **rodada / dia** |
| cancha | no es término general | **quadra / campo** |
| oficina (office) | «oficina» (= taller) | **escritório** |
| boleto (ticket, MX) | «boleto» (= medio de pago) | (no se traduce) |
| factura | «fatura» (cuenta agrupada) | **nota fiscal** |
| pago (payment) | «pago» (= pagado) | **pagamento** |
| embarazada | «embaraçada» (= enredada, avergonzada) | **grávida** |

#### c) Anglicismos innecesarios y calcos en pt-BR

| Evitar | Usar | Nota |
|---|---|---|
| deletar | excluir / apagar | «deletar» se entiende pero suena a jerga de TI |
| resetar | redefinir / restaurar | «resetar a senha» → «redefinir a senha» |
| setar | definir / configurar | |
| performance | desempenho | |
| logar | entrar | «fazer login» es aceptado; «logar» es jerga |
| printar | imprimir / capturar tela | |
| startar | iniciar | |
| checkout | finalizar compra / pagamento | |
| dashboard | painel | |
| download (como acción) | baixar | «download» como sustantivo es aceptable en tecnología |
| upload (como acción) | enviar | |
| feedback | retorno / comentários | «feedback» es de uso masivo; aceptable en marketing |
| ticket (de soporte) | chamado | |
| deadline | prazo | |
| status | situação (formal) / status (UI) | decisión §1.1 duda 10 |
| agendar | agendar (ok) | no calco |
| aplicar para (apply for) | candidatar-se | |
| realizar um pagamento | fazer um pagamento / pagar | «realizar pagamento» sí se oye en bancos, pero «pagar» es más natural |
| tela de erro | mensagem de erro | |

#### d) Calcos del español al inglés (en-US)

| Calco | Natural | Por qué |
|---|---|---|
| Actually (por «actualmente») | Currently | |
| Assistance (por «asistencia») | Attendance | |
| Inscription | Registration | |
| Matriculation | Enrollment | |
| Quota (por «cuota») | Installment / payment | |
| Realize a payment | Make a payment / Pay | |
| Pending balance | Outstanding balance / Balance due | |
| Responsible (por «acudiente») | Guardian | |
| Attendant | Guardian | |
| Eventually (por «eventualmente») | Possibly / Occasionally | |
| Delay (por «mora») | Late / Overdue / Past due | |
| Library (por «librería») | Bookstore (solo si aplica) | |
| Fee charge | Fee / Charge | |
| Football (por «fútbol») | Soccer | |
| Athletics | Track and field | |
| Training | Practice | |
| Sympathetic (por «simpático») | Friendly / Nice | |
| Sensible (por «sensible») | Sensitive | |
| In the weekend | On the weekend / Over the weekend | |
| Do a payment | Make a payment | |
| «Pay the monthly fee» (todo el tiempo) | Pay the monthly fee (ok una vez) | no repetir; usar «pay» |

#### e) Calcos entre variantes del español

| Error | Variante | Por qué |
|---|---|---|
| «tu acudiente» en México/Perú | es-CO → es-MX/es-PE | tutor / apoderado |
| «diligencia el formulario» en MX | es-CO → es-MX | llena / completa |
| «ponte al día» en MX (tolerado), «al corriente» (natural) | es-CO → es-MX | `[REVISAR CON NATIVO]` |
| «cancela tu cuota» en MX | es-CO/PE → es-MX | en MX es anular |
| «planilla de asistencia» en PE | es-CO → es-PE | planilla = nómina |
| «comprobante de pago» (voucher) en PE | es-CO → es-PE | término fiscal de SUNAT |
| «carnet» en MX | es-CO → es-MX | credencial |
| «cupo» en MX | es-CO → es-MX | lugar |
| «qué pena» como disculpa | es-CO → es-MX | en MX «pena» es vergüenza |
| «regálame» | es-CO → es-MX | en MX regalar es obsequiar |
| «guayos» en MX/PE | es-CO → MX/PE | tachones / chimpunes |

---

## 7. Pendientes de revisión nativa (concentrado)

Todo lo marcado `[REVISAR CON NATIVO]` se resuelve con una persona nativa del país **antes de publicar cada idioma**. Resumen por prioridad:

**pt-BR** (se publica; es el mercado de mayor volumen)
1. «Treinador» vs «professor» vs «técnico»; «atleta» vs «aluno»; «time» vs «equipe» (§1.1).
2. «Status» vs «Situação»; «fatura» solo para SaaS a la escola.
3. Insignias de estado en masculino invariable; «Atraso» y «Justificada» en asistencia.
4. «Bateria de testes» como nombre del módulo de pruebas físicas.
5. Seis plantillas de WhatsApp (§5.3), en especial M3 («em aberto») y M6; ventana horaria de cobro (CDC / Febraban).
6. Nombre social, CPF de menores, flujo de CEP.

**en-US**
1. «Game» vs «match»; «charge» hacia la familia; «guardian» vs «parent/guardian» en etiquetas cortas.
2. «Applicant» para aspirante; «fitness assessment».
3. Tono de las seis plantillas.

**es-MX**
1. «Tú» vs «usted» en cobros por WhatsApp.
2. «Liga de pago», «adeudo», «cédula», «fútbol / futbol», «tachones».
3. «Aviso de privacidad» (revisión legal), CFDI y RFC solo como vocabulario.
4. Formato de hora y horarios de entrenamiento (12 h vs 24 h).

**es-PE**
1. «Usted» en WhatsApp, «voucher» vs «constancia de pago», «apoderado», «pensión» vs «mensualidad».
2. «Planilla» (evitar), «tardanza», «fecha» (de torneo), «comprobante de pago» solo como término fiscal.
3. «Ingresar» vs «iniciar sesión»; «chimpunes», «fulbito».

**es-CO**
1. Pasar el español fuente por el filtro del §1.5 (sin «diligenciar», «cartera», «plata», «pena») antes de derivar MX/PE.

**Transversal**
1. Opt-in y ventana horaria de contacto de cobranza por país: revisión **legal**, no solo lingüística.
2. Particularidades de numeración de WhatsApp en México y Brasil (§3.3) `[VERIFICAR EN DOCUMENTACIÓN DE META]`.
3. Política de inclusión de género (§4.3) como decisión editorial.
