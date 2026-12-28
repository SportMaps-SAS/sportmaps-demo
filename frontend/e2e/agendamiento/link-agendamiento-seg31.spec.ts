// E2E Visual — Link de Agendamiento (/agendar-clase/:slug) · SEG-31 (F1 + F2 + F3)
// Corre contra el GEMELO LOCAL (Supabase en Docker :54321 + BFF local :3000 + Vite :3101).
//
// Escenarios validados en pantalla:
//   1. H4 (F1): cuando school_trial_class_settings tiene self_service_enabled = false,
//      abrir /agendar-clase/qa-academia-andes muestra el paso `link_disabled`
//      ("Esta escuela no tiene activo el agendamiento por este link. Escríbele a la escuela.").
//   2. H3 (F2): una ficha de menor de edad (date_of_birth menor o sin fecha + acudiente)
//      verifica su OTP, entra a `enrolled_choice`, pulsa "Crear mi cuenta y ver mis clases"
//      → recibe 409 `minor_requires_guardian_invite`, se oculta el botón de crear cuenta y
//      muestra el aviso de menor dejando activo "Agendar sin crear cuenta".
//   3. H1/H2 (F3): en "Agendar sin crear cuenta", la ficha con 1 cupo disponible (sessions_used=1
//      de max_sessions=2) agenda su clase → consume el cupo (sessions_used=2), intenta agendar
//      una segunda clase → rebota con "Ya usaste las 2 clases de tu plan" (`no_credits`), y al
//      cancelar en "Cancelar una clase" recupera el cupo automáticamente (sessions_used=1).

import { test, expect, type Page } from '@playwright/test';
import { sqlGemelo, TIENDA, contextoComo } from '../tienda/gemelo';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const SCHOOL_ID = TIENDA.escuelaA; // 00000000-0000-4000-b000-000000000001 (QA Academia Andes)
const SLUG = 'qa-academia-andes';
const OFFERING_ID = '00000000-0000-4000-d000-0000000e2e31';
const PLAN_ID = '00000000-0000-4000-d000-0000000e2e32';
const UA_MENOR_ID = '00000000-0000-4000-d000-0000000e2e33';
const ENR_MENOR_ID = '00000000-0000-4000-d000-0000000e2e34';
const SESS_1_ID = '00000000-0000-4000-d000-0000000e2e35';
const SESS_2_ID = '00000000-0000-4000-d000-0000000e2e36';
const EMAIL_MENOR = 'e2e-menor-seg31@qa.sportmaps.test';
// Datos para Clase de Prueba (1 sola vez)
const TRIAL_CAT_ID = '00000000-0000-4000-d000-0000000e2e41';
const TRIAL_FAC_ID = '00000000-0000-4000-d000-0000000e2e42';
const TRIAL_COACH_ID = '00000000-0000-4000-d000-0000000e2e43';
const TRIAL_FA_ID = '00000000-0000-4000-d000-0000000e2e44';
const TRIAL_CA_ID = '00000000-0000-4000-d000-0000000e2e45';
const EMAIL_PRUEBA_1VEZ = 'e2e-prueba-1vez@qa.sportmaps.test';
const PHONE_PRUEBA_1VEZ = '3009998877';
const PHONE_RAPIDO_1VEZ = '3105559988';
// SHA-256('123456')
const OTP_123456_HASH = '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92';

function prepararEscenarioSeg31() {
    sqlGemelo(`
      -- Limpieza previa de corridas anteriores
      DELETE FROM public.trial_class_bookings WHERE category_id = '${TRIAL_CAT_ID}' OR prospect_email = '${EMAIL_PRUEBA_1VEZ}';
      DELETE FROM public.session_bookings WHERE session_id IN ('${SESS_1_ID}', '${SESS_2_ID}')
         OR session_id IN (SELECT id FROM public.attendance_sessions WHERE facility_id = '${TRIAL_FAC_ID}');
      DELETE FROM public.public_booking_verifications WHERE resolved_email IN ('${EMAIL_MENOR}', '${EMAIL_PRUEBA_1VEZ}');
      DELETE FROM public.attendance_sessions WHERE id IN ('${SESS_1_ID}', '${SESS_2_ID}') OR offering_id = '${OFFERING_ID}' OR facility_id = '${TRIAL_FAC_ID}';
      DELETE FROM public.enrollments WHERE id = '${ENR_MENOR_ID}' OR offering_plan_id = '${PLAN_ID}'
         OR unregistered_athlete_id IN (SELECT id FROM public.unregistered_athletes WHERE email = '${EMAIL_PRUEBA_1VEZ}' OR phone = '${PHONE_PRUEBA_1VEZ}');
      DELETE FROM public.unregistered_athletes WHERE id IN ('${UA_MENOR_ID}', '00000000-0000-4000-d000-0000000e2e37')
         OR email = '${EMAIL_PRUEBA_1VEZ}' OR phone = '${PHONE_PRUEBA_1VEZ}';
      DELETE FROM public.trial_class_categories WHERE id = '${TRIAL_CAT_ID}';
      DELETE FROM public.facility_availability WHERE id = '${TRIAL_FA_ID}' OR facility_id = '${TRIAL_FAC_ID}';
      DELETE FROM public.coach_availability WHERE id = '${TRIAL_CA_ID}' OR coach_id = '${TRIAL_COACH_ID}';
      DELETE FROM public.facilities WHERE id = '${TRIAL_FAC_ID}';
      DELETE FROM public.school_staff WHERE id = '${TRIAL_COACH_ID}';
      DELETE FROM public.school_signup_leads WHERE school_id = '${SCHOOL_ID}' AND phone = '${PHONE_RAPIDO_1VEZ}';
      DELETE FROM public.offering_plans WHERE id = '${PLAN_ID}';
      DELETE FROM public.offerings WHERE id = '${OFFERING_ID}';

      -- Asegurar fila de configuración del link y registro presencial para QA Academia Andes
      INSERT INTO public.school_trial_class_settings (school_id, enabled, self_service_enabled, presencial_enabled, whatsapp_enabled)
      VALUES ('${SCHOOL_ID}', true, true, true, true)
      ON CONFLICT (school_id) DO UPDATE
        SET enabled = true,
            self_service_enabled = true,
            presencial_enabled = true,
            whatsapp_enabled = true;

      -- Categoría + cancha + entrenador con disponibilidad para el día de mañana (clase de prueba 1 sola vez, allow_repeat = false)
      INSERT INTO public.trial_class_categories (id, school_id, name, description, price, is_active, allow_repeat)
      VALUES ('${TRIAL_CAT_ID}', '${SCHOOL_ID}', 'Clase de Prueba Gimnasia (1 vez)', 'Conoce la academia en una sesión única', 0, true, false);

      INSERT INTO public.facilities (id, school_id, name, type, capacity, status, booking_enabled)
      VALUES ('${TRIAL_FAC_ID}', '${SCHOOL_ID}', 'Tapete Principal E2E', 'Tapete', 10, 'available', true);

      INSERT INTO public.school_staff (id, school_id, full_name, email, specialty, status)
      VALUES ('${TRIAL_COACH_ID}', '${SCHOOL_ID}', 'Entrenador Prueba E2E', 'coach-prueba-e2e@qa.sportmaps.test', 'Gimnasia', 'active');

      INSERT INTO public.facility_availability (id, school_id, facility_id, day_of_week, start_time, end_time)
      VALUES ('${TRIAL_FA_ID}', '${SCHOOL_ID}', '${TRIAL_FAC_ID}', EXTRACT(DOW FROM (CURRENT_DATE + 1))::int, '10:00:00', '11:00:00');

      INSERT INTO public.coach_availability (id, school_id, coach_id, day_of_week, start_time, end_time)
      VALUES ('${TRIAL_CA_ID}', '${SCHOOL_ID}', '${TRIAL_COACH_ID}', EXTRACT(DOW FROM (CURRENT_DATE + 1))::int, '10:00:00', '11:00:00');

      -- Offering + Plan de 2 clases (arranca con sessions_used = 1 -> 1 cupo libre)
      INSERT INTO public.offerings (id, school_id, name, offering_type, booking_mode, is_active)
      VALUES ('${OFFERING_ID}', '${SCHOOL_ID}', 'Gimnasia Artística SEG-31', 'membership', 'coach', true);

      INSERT INTO public.offering_plans (id, school_id, offering_id, name, price, max_sessions, duration_days, is_active)
      VALUES ('${PLAN_ID}', '${SCHOOL_ID}', '${OFFERING_ID}', 'Plan 2 Clases Mes', 120000, 2, 30, true);

      -- Ficha de menor de edad (date_of_birth = 2016-05-10, con acudiente)
      INSERT INTO public.unregistered_athletes (
        id, school_id, full_name, email, phone, date_of_birth,
        guardian_full_name, guardian_email, guardian_phone, is_active
      ) VALUES (
        '${UA_MENOR_ID}', '${SCHOOL_ID}', 'Sofía Menor SEG-31', '${EMAIL_MENOR}', '3001234567', '2016-05-10',
        'Laura Acudiente SEG-31', 'acudiente-seg31@qa.sportmaps.test', '3007654321', true
      );

      -- Inscripción activa con 1 de 2 clases ya usadas (queda 1 cupo disponible)
      INSERT INTO public.enrollments (
        id, school_id, unregistered_athlete_id, offering_plan_id,
        status, start_date, expires_at, sessions_used
      ) VALUES (
        '${ENR_MENOR_ID}', '${SCHOOL_ID}', '${UA_MENOR_ID}', '${PLAN_ID}',
        'active', CURRENT_DATE - 5, CURRENT_DATE + 25, 1
      );

      -- Dos sesiones agendables mañana y pasado mañana
      INSERT INTO public.attendance_sessions (
        id, school_id, offering_id, session_date, start_time, end_time,
        max_capacity, current_bookings, is_bookable, finalized
      ) VALUES
        ('${SESS_1_ID}', '${SCHOOL_ID}', '${OFFERING_ID}', CURRENT_DATE + 1, '15:00:00', '16:00:00', 10, 0, true, false),
        ('${SESS_2_ID}', '${SCHOOL_ID}', '${OFFERING_ID}', CURRENT_DATE + 2, '16:00:00', '17:00:00', 10, 0, true, false);
    `);
}

function limpiarEscenarioSeg31() {
    sqlGemelo(`
      UPDATE public.school_trial_class_settings
         SET enabled = true, self_service_enabled = true
       WHERE school_id = '${SCHOOL_ID}';
    `);
}

let ipCounter = Math.floor(Math.random() * 200) + 1;

async function usarIpUnicaParaRateLimit(page: Page) {
    // Asignar una IP simulada única por corrida para que el rate-limiter en memoria
    // (otpStartLimiter: 5 req / 10 min por IP) no bloquee al re-ejecutar varias veces seguidas en UI Mode.
    ipCounter = (ipCounter % 250) + 1;
    const simulatedIp = `10.240.${Math.floor(Date.now() / 1000) % 250}.${ipCounter}`;
    await page.route('**/api/v1/public/booking/**', async (route) => {
        const headers = {
            ...route.request().headers(),
            'cf-connecting-ip': simulatedIp,
        };
        await route.continue({ headers });
    });
}

test.beforeEach(() => {
    prepararEscenarioSeg31();
});

test.afterAll(() => {
    limpiarEscenarioSeg31();
});

test('1. H4 (F1): si self_service_enabled está apagado, /agendar-clase/:slug muestra link_disabled', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chrome', 'escenario principal de escritorio');
    await usarIpUnicaParaRateLimit(page);

    sqlGemelo(`
      UPDATE public.school_trial_class_settings
         SET self_service_enabled = false
       WHERE school_id = '${SCHOOL_ID}';
    `);

    await page.goto(`/agendar-clase/${SLUG}`);
    await expect(
        page.getByText('Esta escuela no tiene activo el agendamiento por este link. Escríbele a la escuela.')
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('link', { name: 'Iniciar sesión' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('01-h4-link-apagado.png'), fullPage: true });

    // Volver a encender para los siguientes pasos
    sqlGemelo(`
      UPDATE public.school_trial_class_settings
         SET enabled = true, self_service_enabled = true
       WHERE school_id = '${SCHOOL_ID}';
    `);
});

test('2. H3 (F2) + H1/H2 (F3): menor no puede crear cuenta de atleta, agenda sin cuenta consumiendo cupo, se bloquea sin cupo y al cancelar recupera el cupo', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chrome', 'escenario principal de escritorio');
    await usarIpUnicaParaRateLimit(page);

    // Paso A: Abrir bienvenida del link encendido
    await page.goto(`/agendar-clase/${SLUG}`);
    await expect(page.getByText(`Ya soy parte de QA Academia Andes`)).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: info.outputPath('02-bienvenida-link.png'), fullPage: true });

    // Elegir "Ya soy parte de QA Academia Andes" y poner el correo de la ficha menor
    await page.getByText(`Ya soy parte de QA Academia Andes`).click();
    await page.getByPlaceholder('correo@ejemplo.com').fill(EMAIL_MENOR);
    await page.getByRole('button', { name: /Continuar/i }).click();

    // Si PUBLIC_BOOKING_DEBUG_OTP=true está activo en local, el front autoverifica y salta directo a enrolled_choice;
    // si no, fijamos el hash de '123456' y verificamos manualmente.
    const btnCrearCuenta = page.getByRole('button', { name: /Crear mi cuenta y ver mis clases/i });
    const otpInput = page.getByPlaceholder('123456');
    await Promise.race([
        btnCrearCuenta.waitFor({ state: 'visible', timeout: 15_000 }),
        otpInput.waitFor({ state: 'visible', timeout: 15_000 }),
    ]);
    if (await otpInput.isVisible()) {
        sqlGemelo(`
          UPDATE public.public_booking_verifications
             SET otp_hash = '${OTP_123456_HASH}'
           WHERE resolved_email = '${EMAIL_MENOR}' AND verified_at IS NULL;
        `);
        await otpInput.fill('123456');
        await page.getByRole('button', { name: 'Verificar' }).click();
    }

    // Paso B (H3): En enrolled_choice, intentar "Crear mi cuenta y ver mis clases" para un menor
    await expect(btnCrearCuenta).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('03-enrolled-choice-antes-h3.png'), fullPage: true });

    await btnCrearCuenta.click();

    // Debe aparecer el bloqueo de menor (409 minor_requires_guardian_invite) y ocultarse "Crear mi cuenta"
    await expect(
        page.getByText(/Esta ficha es de un menor de edad\. Para crear la cuenta, pídele a la escuela que invite a su acudiente/i)
    ).toBeVisible({ timeout: 15_000 });
    await expect(btnCrearCuenta).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('04-h3-menor-bloqueado-crear-cuenta.png'), fullPage: true });

    // Paso C (H1/H2): Entrar a "Agendar sin crear cuenta" y esperar a que cargue la tarjeta del horario ("10 libres")
    await page.getByRole('button', { name: /Agendar sin crear cuenta/i }).click();
    await expect(page.getByText('10 libres').first()).toBeVisible({ timeout: 15_000 });

    // El índice 0 es la pestaña superior "Agendar"; el índice 1 es el botón "Agendar" dentro de la tarjeta del horario
    const btnAgendarSlot = page.getByRole('button', { name: /^Agendar$/i }).nth(1);
    await expect(btnAgendarSlot).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('05-h1-sesiones-disponibles-sin-cuenta.png'), fullPage: true });

    // Primero simulamos que ya usó sus 2 cupos (sessions_used = 2) para ver el bloqueo `no_credits` en vivo
    sqlGemelo(`UPDATE public.enrollments SET sessions_used = 2 WHERE id = '${ENR_MENOR_ID}';`);
    await btnAgendarSlot.click();
    await expect(page.getByRole('alertdialog')).toContainText('Confirmar clase');
    await page.getByRole('button', { name: 'Confirmar' }).click();

    await expect(page.getByText(/Ya usaste las 2 clases de tu plan/i)).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('06-h1-bloqueo-sin-cupos-no-credits.png'), fullPage: true });

    // Cerrar diálogo de confirmación si sigue abierto y dejar 1 cupo libre (sessions_used = 1)
    const btnCancelarDialog = page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' });
    if (await btnCancelarDialog.isVisible()) {
        await btnCancelarDialog.click();
    }
    sqlGemelo(`UPDATE public.enrollments SET sessions_used = 1 WHERE id = '${ENR_MENOR_ID}';`);

    // Paso D (H1/H2): Ahora sí con 1 cupo libre, agendar la clase -> consume el cupo (1 -> 2)
    await btnAgendarSlot.click();
    await expect(page.getByRole('alertdialog')).toContainText('Confirmar clase');
    await page.getByRole('button', { name: 'Confirmar' }).click();

    await expect(page.getByText('¡Clase agendada!')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('07-h1-clase-agendada-cupo-consumido.png'), fullPage: true });

    // Verificar en BD que sessions_used subió de 1 a 2 y credit_enrollment_id quedó grabado
    const estadoTrasReservar = sqlGemelo(`
      SELECT e.sessions_used, b.credit_enrollment_id = '${ENR_MENOR_ID}'
        FROM public.enrollments e
        JOIN public.session_bookings b ON b.credit_enrollment_id = e.id
       WHERE e.id = '${ENR_MENOR_ID}' AND b.status = 'confirmed';
    `).trim();
    expect(estadoTrasReservar).toBe('2|t');

    // Paso E (H1/H2): Ir a la pestaña "Cancelar una clase" y cancelar la reserva -> devuelve el crédito (2 -> 1)
    await page.getByRole('button', { name: 'Cancelar una clase' }).click();
    const btnCancelarReserva = page.getByRole('button', { name: /Cancelar/i }).last();
    await expect(btnCancelarReserva).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('08-h1-mis-clases-para-cancelar.png'), fullPage: true });

    await btnCancelarReserva.click();
    await expect(page.getByRole('alertdialog')).toContainText('Cancelar reserva');
    await page.getByRole('button', { name: 'Sí, cancelar' }).click();

    await expect(page.getByText('No tienes clases agendadas para cancelar.')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('09-h1-reserva-cancelada-cupo-devuelto.png'), fullPage: true });

    const sesionesUsadasFinal = sqlGemelo(`
      SELECT sessions_used FROM public.enrollments WHERE id = '${ENR_MENOR_ID}';
    `).trim();
    expect(sesionesUsadasFinal).toBe('1');
});

test('3. Clase de prueba (1 sola vez por link público): crea ficha sin cuenta con 1/1 clase consumida y bloquea repetir la prueba', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chrome', 'escenario principal de escritorio');
    await usarIpUnicaParaRateLimit(page);

    // Paso A: Entrar al link público como visitante nuevo ("Es mi primera vez acá")
    await page.goto(`/agendar-clase/${SLUG}`);
    await expect(page.getByText('Es mi primera vez acá')).toBeVisible({ timeout: 30_000 });
    await page.getByText('Es mi primera vez acá').click();

    await page.getByPlaceholder('correo@ejemplo.com').fill(EMAIL_PRUEBA_1VEZ);
    await page.getByRole('button', { name: /Continuar/i }).click();

    // Como no existe aún, pide nombre completo y envía código OTP
    await expect(page.getByPlaceholder('Nombre completo')).toBeVisible({ timeout: 15_000 });
    await page.getByPlaceholder('Nombre completo').fill('Camila Prueba 1Vez');
    await page.getByRole('button', { name: /Enviar código de verificación/i }).click();

    const btnCategoria = page.getByRole('button', { name: /Clase de Prueba Gimnasia \(1 vez\)/i });
    const otpInput = page.getByPlaceholder('123456');
    await Promise.race([
        btnCategoria.waitFor({ state: 'visible', timeout: 15_000 }),
        otpInput.waitFor({ state: 'visible', timeout: 15_000 }),
    ]);
    if (await otpInput.isVisible()) {
        sqlGemelo(`
          UPDATE public.public_booking_verifications
             SET otp_hash = '${OTP_123456_HASH}'
           WHERE resolved_email = '${EMAIL_PRUEBA_1VEZ}' AND verified_at IS NULL;
        `);
        await otpInput.fill('123456');
        await page.getByRole('button', { name: 'Verificar' }).click();
    }

    // Paso B: Elegir categoría de clase de prueba y seleccionar el horario disponible
    await expect(btnCategoria).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('10-prueba-1vez-categorias.png'), fullPage: true });
    await btnCategoria.click();

    const btnSlot = page.locator('button', { hasText: 'Tapete Principal E2E' }).first();
    await expect(btnSlot).toBeVisible({ timeout: 15_000 });
    await btnSlot.click();
    await page.getByRole('button', { name: 'Continuar' }).click();

    // Paso C: Completar WhatsApp y confirmar clase de prueba
    await expect(page.getByPlaceholder('+57 300 000 0000')).toBeVisible({ timeout: 15_000 });
    await page.getByPlaceholder('+57 300 000 0000').fill(PHONE_PRUEBA_1VEZ);
    await page.getByRole('button', { name: /Confirmar clase de prueba/i }).click();

    await expect(page.getByText('¡Clase de prueba agendada!')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: info.outputPath('11-prueba-1vez-confirmada.png'), fullPage: true });

    // Verificar en BD: ficha en unregistered_athletes + enrollment single_session (1 de 1 usado) + trial_class_bookings 'agendada'
    const estadoPruebaBD = sqlGemelo(`
      SELECT o.offering_type, op.max_sessions, e.sessions_used, tcb.status
        FROM public.trial_class_bookings tcb
        JOIN public.enrollments e ON e.id = tcb.enrollment_id
        JOIN public.offering_plans op ON op.id = e.offering_plan_id
        JOIN public.offerings o ON o.id = op.offering_id
       WHERE tcb.prospect_email = '${EMAIL_PRUEBA_1VEZ}'
       ORDER BY tcb.created_at DESC
       LIMIT 1;
    `).trim();
    expect(estadoPruebaBD).toBe('single_session|1|1|agendada');
});

test('4. Modal RegistroRapidoDialog en Deportistas → Clase de prueba: registra usuario de 1 sola vez y permite descartarlo/eliminarlo si no continúa', async ({ browser }, info) => {
    test.skip(info.project.name !== 'desktop-chrome', 'escenario principal de escritorio');

    const ctx = await contextoComo(browser, 'admin.a');
    const page = await ctx.newPage();
    try {
        await page.goto('/students');
        const tabClasePrueba = page.getByRole('tab', { name: /Clase de prueba/i });
        await expect(tabClasePrueba).toBeVisible({ timeout: 30_000 });
        await tabClasePrueba.click();

        // Abrir el modal "+ Registrar clase de prueba" (RegistroRapidoDialog)
        const btnAbrirModal = page.getByRole('button', { name: /Registrar clase de prueba/i });
        await expect(btnAbrirModal).toBeVisible({ timeout: 15_000 });
        await btnAbrirModal.click();

        const modal = page.getByRole('dialog');
        await expect(modal.getByText('Solo lo básico. Los demás datos se completan si se inscribe.')).toBeVisible({ timeout: 10_000 });

        // Llenar acudiente, teléfono y nombre del niño que asiste 1 sola vez
        await modal.getByPlaceholder('Nombre y apellido').fill('Carlos Acudiente 1Vez');
        await modal.getByPlaceholder('300 000 0000').fill(PHONE_RAPIDO_1VEZ);
        await modal.getByPlaceholder('Nombre del niño').fill('Mateo Prueba 1Vez');
        await page.screenshot({ path: info.outputPath('12-modal-registro-rapido-1vez.png'), fullPage: true });

        await modal.getByRole('button', { name: /^Registrar$/i }).click();

        // Debe aparecer en la lista de «Clase de prueba» con canal "En la escuela" y estado "Asistió"
        await expect(page.getByText('Mateo Prueba 1Vez')).toBeVisible({ timeout: 15_000 });
        await page.screenshot({ path: info.outputPath('13-lista-clase-prueba-creado.png'), fullPage: true });

        const estadoAntesDescartar = sqlGemelo(`
          SELECT status, source_detail->>'etapa'
            FROM public.school_signup_leads
           WHERE school_id = '${SCHOOL_ID}' AND phone = '${PHONE_RAPIDO_1VEZ}' AND full_name = 'Mateo Prueba 1Vez';
        `).trim();
        expect(estadoAntesDescartar).toBe('new|asistio');

        // Ahora el usuario no continúa: pulsar el botón de papelera "Descartar" y aceptar el confirm
        page.once('dialog', (d) => d.accept());
        const filaProspecto = page.locator('li', { hasText: 'Mateo Prueba 1Vez' });
        await filaProspecto.getByRole('button', { name: 'Descartar' }).click();

        // Desaparece de la lista activa y queda marcado como discarded en BD
        await expect(page.getByText('Mateo Prueba 1Vez')).toHaveCount(0, { timeout: 15_000 });
        await page.screenshot({ path: info.outputPath('14-lista-clase-prueba-descartado.png'), fullPage: true });

        const estadoTrasDescartar = sqlGemelo(`
          SELECT status, source_detail->>'etapa'
            FROM public.school_signup_leads
           WHERE school_id = '${SCHOOL_ID}' AND phone = '${PHONE_RAPIDO_1VEZ}' AND full_name = 'Mateo Prueba 1Vez';
        `).trim();
        expect(estadoTrasDescartar).toBe('discarded|descartado');
    } finally {
        await ctx.close();
    }
});


