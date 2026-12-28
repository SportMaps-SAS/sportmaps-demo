# Batería de pruebas: QA en celular real (lista de chequeo)

Lo que no se puede probar desde la terminal: celular, señal, varias personas a la vez y la vista de la familia.
Ambiente: producción con Monster (la única escuela con `bateria_enabled`). Cuentas: un entrenador de un grupo, Jeffrey (metodólogo), un admin y una cuenta de acudiente de un niño de ese grupo. **Pedir permiso antes de entrar con la sesión de una persona real.**

Datos de prueba: usar la jornada «Convocatoria diciembre 2026 · Suba» y **un aspirante ficticio** («Prueba QA SportMaps»). Al terminar, anular o borrar lo creado: lo hace el usuario, no un agente.

## 1. Entrenador en cancha (celular, una mano)

- [ ] El menú «Más» muestra «Pruebas técnicas y físicas». En otra escuela sin batería no aparece.
- [ ] Abre la jornada, elige «Saque» y ve solo a los deportistas de **sus** grupos.
- [ ] Los contadores − / + se tocan con el pulgar sin errores de toque (44 px). «4/5» no pasa de 5.
- [ ] Al anotar 4·3·2·5 sale al instante «70 % · MEDIO».
- [ ] Deportista sin posición: en «Ataque» sale «Elegir posición»; al elegir «Auxiliar» se habilita y dice «Ataca desde zona 4».
- [ ] Deportista sin sexo: el chip lo pide y, una vez elegido, las físicas muestran nivel (antes «Falta edad/sexo»).
- [ ] Líbero: «Ataque» en gris («No hace esta prueba»). Pasador: «Armado» sí y «Levantada» no.
- [ ] «¿Cómo es?» muestra el instructivo de la prueba.
- [ ] Observación de un toque («repitió») queda guardada.

## 2. Sin señal

- [ ] Con modo avión, anota 3 deportistas: la app dice «3 sin enviar» y no pierde nada al cerrar y abrir la app.
- [ ] Al volver la señal se envían solos (o con «Enviar ahora»), y en el resumen aparecen una sola vez.
- [ ] Un envío rechazado por regla (por ejemplo, el resultado ya cerrado) queda visible con su mensaje y se puede descartar.

## 3. Dos personas a la vez

- [ ] El entrenador anota «Saque» y Jeffrey anota «Abdominales» del mismo deportista al mismo tiempo: quedan las dos.

## 4. Aspirantes (convocatoria)

- [ ] «+ Aspirante» con 5 campos. El mismo teléfono por segunda vez muestra «¿Es la misma persona?».
- [ ] Jeffrey lo marca «Admitido» → «Admitir»: aparece como deportista sin cuenta. Una segunda vez dice «Ya estaba».

## 5. Revisión, cierre y familia

- [ ] El resumen de la jornada muestra técnico y físico separados, con semáforo solo en ALTO, MEDIO y BAJO.
- [ ] El entrenador cierra a su deportista. No puede reabrir; Jeffrey sí, con motivo.
- [ ] La familia del deportista ve el informe **solo después de cerrar**, y no ve el de otro niño.
- [ ] El PDF individual se descarga desde la app de la familia y desde el staff. El borrador sale con marca «BORRADOR» y solo para el staff.

## 6. Importador

- [ ] El Excel real de Jeffrey (con lo anotado desde el 1-dic) importa con **0 diferencias** frente a sus columnas calculadas.
- [ ] Los nombres sin coincidencia se proponen como aspirantes y nada se escribe hasta confirmar.
- [ ] Importar el mismo archivo dos veces no duplica nada.
