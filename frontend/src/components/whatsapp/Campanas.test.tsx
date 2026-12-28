/**
 * WhatsApp › Campañas (plan B5 T5): apagadas = un aviso; borrador = «Lista: N
 * personas · Aprobar y enviar» con la declaración; en curso = avance y Pausar;
 * en pausa = el motivo y Reanudar. BFF moqueado: no sale nada.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const bff = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: bff }));
const toastEstable = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toastEstable }));

import { Campanas, avisoDeAprobacionAdmin, enviadosDe, motivoDePausa, textoCupo, textoLimiteMeta, type CupoCampanas, type ResumenCampanas } from './Campanas';

const avance = (x: Partial<Record<string, number>> = {}) => ({
    total: 0, pendiente: 0, enviando: 0, enviado: 0, incierto: 0, fallido: 0, omitido: 0,
    respondio_si: 0, respondio_luego: 0, baja: 0, ...x,
});

const encendidas = (campanas: any[], extra: Partial<ResumenCampanas> = {}): ResumenCampanas => ({
    disponible: true, habilitadas: true, integracion: 'ok',
    ajustes: { base_consentimiento: 'contacto_previo_declarado', tope_diario: 200, lote_piloto: 50, pausada: false, pausa_motivo: null },
    audiencia: { total: 120, porInteres: { clase_prueba: 70, clinica: 50 }, porSede: {} },
    sedes: [],
    plantillas: [{ nombre: 'monster_cierre_2026', idioma: 'es_CO', estado: 'APPROVED', lista: true, motivo: null, texto: '¡Hola {{1}}!', botones: [] }],
    declaracion: { version: 'contacto_previo_v1', texto: 'Declaro que las personas de esta lista le escribieron a Monster…' },
    campanas,
    ...extra,
});

/** TIER_250: reserva 50, campañas hasta 200; ya salieron 50 plantillas en 24 h. */
const CUPO: CupoCampanas = {
    limite_meta: 250, tier: 'TIER_250', fuente: 'graph', reserva: 50, usados_24h: 50,
    tope_diario: 200, enviados_hoy: 30, cupo_hoy: 200, disponible_hoy: 150,
};

const borrador = {
    id: 'c1', nombre: 'Cierre 2026', plantilla: 'monster_cierre_2026', estado: 'borrador', filtro: {},
    respuesta_si: null, destinatarios: null, aprobada_at: null, vence_at: null, pausa_motivo: null,
    conteo_previsto: 120, avance: null,
};

beforeEach(() => {
    vi.clearAllMocks();
});

describe('puras', () => {
    it('enviados cuenta lo que salió, con o sin respuesta', () => {
        expect(enviadosDe(avance({ enviado: 3, respondio_si: 2, respondio_luego: 1, baja: 1, pendiente: 9, fallido: 4 }))).toBe(7);
        expect(enviadosDe(null)).toBe(0);
    });
    it('el motivo de pausa en palabras de la escuela', () => {
        expect(motivoDePausa('calidad_del_numero')).toBe('Meta bajó la calidad de tu número');
        expect(motivoDePausa('raro')).toBe('revisa la campaña');
    });
    it('el cupo de hoy y el límite de Meta, en palabras de la escuela', () => {
        expect(textoCupo(CUPO)).toBe('Cupo de hoy: 150 de 200 · reserva 50 para interesados y avisos');
        expect(textoLimiteMeta(CUPO)).toBe('Límite de Meta: 250 personas distintas cada 24 h · en las últimas 24 h: 50');
        expect(textoLimiteMeta({ ...CUPO, fuente: 'por_defecto', usados_24h: null }))
            .toBe('Límite de Meta: 250 personas distintas cada 24 h (Meta no lo informó: se asume el más bajo)');
    });
});

describe('Campanas', () => {
    it('apagadas: la escuela las activa sola aceptando la declaración (ya no «escríbele a SportMaps»)', async () => {
        bff.get.mockResolvedValue({
            disponible: true, habilitadas: false,
            activacion: { version: 'activacion_v1', texto: 'En nombre de Monster declaro que el contenido será verídico…' },
        });
        bff.post.mockResolvedValue({});
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText(/En nombre de Monster declaro/)).toBeTruthy();
        expect(screen.queryByText(/Escríbele a SportMaps/)).toBeNull();
        expect(screen.queryByText(/Aprobar y enviar/)).toBeNull();
        expect(bff.get).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas');

        const activar = screen.getByRole('button', { name: 'Aceptar y activar campañas' }) as HTMLButtonElement;
        expect(activar.disabled).toBe(true);
        fireEvent.click(screen.getByLabelText('Acepto la declaración de responsabilidad'));
        expect(activar.disabled).toBe(false);
        fireEvent.click(activar);
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas/activar', { declaracion_aceptada: true }));
    });

    it('sin la migración: «todavía no están disponibles», sin botón de activar', async () => {
        bff.get.mockResolvedValue({ disponible: false });
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText(/Todavía no están disponibles/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Aceptar y activar campañas' })).toBeNull();
    });

    it('prendidas sin declaración de activación: no deja aprobar hasta aceptarla', async () => {
        bff.get.mockResolvedValue(encendidas([borrador], {
            falta_activacion: true, activacion: { version: 'activacion_v1', texto: 'En nombre de Monster declaro…' },
        }));
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByTestId('falta-activacion')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Aprobar y enviar' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('freno global de SportMaps: aviso y no se puede aprobar', async () => {
        bff.get.mockResolvedValue(encendidas([borrador], { pausa_global: true }));
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText(/detenidas por SportMaps/)).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Aprobar y enviar' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('borrador: «Lista: 120 personas»; aprobar exige la declaración y manda declaracion_aceptada', async () => {
        bff.get.mockResolvedValue(encendidas([borrador]));
        bff.post.mockResolvedValue({ destinatarios: 120 });
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText('Lista: 120 personas')).toBeTruthy();
        expect(screen.getByText(/120 personas te escribieron/)).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar' }));
        const enviar = screen.getByRole('button', { name: /Aprobar y enviar a 120 personas/ }) as HTMLButtonElement;
        expect(enviar.disabled).toBe(true);
        fireEvent.click(screen.getByLabelText('Confirmo la declaración'));
        expect(enviar.disabled).toBe(false);
        fireEvent.click(enviar);
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas/c1/aprobar', { declaracion_aceptada: true }));
        await waitFor(() => expect(toastEstable.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Aprobada para 120 personas' })));
    });

    it('con base de opt-in no hay declaración que aceptar', async () => {
        bff.get.mockResolvedValue(encendidas([borrador], { declaracion: null }));
        bff.post.mockResolvedValue({ destinatarios: 120 });
        render(<Campanas schoolId="s1" />);
        fireEvent.click(await screen.findByRole('button', { name: 'Aprobar y enviar' }));
        expect(screen.queryByLabelText('Confirmo la declaración')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Aprobar y enviar a 120 personas/ }));
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas/c1/aprobar', { declaracion_aceptada: false }));
    });

    it('en curso: avance, respuestas y Pausar', async () => {
        bff.get.mockResolvedValue(encendidas([{
            ...borrador, estado: 'enviando', conteo_previsto: null, destinatarios: 120,
            avance: avance({ total: 120, enviado: 40, respondio_si: 6, respondio_luego: 3, baja: 1, pendiente: 70 }),
        }]));
        bff.post.mockResolvedValue({});
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText('Enviados 50 de 120')).toBeTruthy();
        expect(screen.getByText('70 por enviar')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: /Pausar/ }));
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas/c1/pausar', {}));
    });

    const pausada = {
        ...borrador, estado: 'pausada', pausa_motivo: 'numero_marcado', conteo_previsto: null, destinatarios: 120,
        avance: avance({ total: 120, enviado: 20 }),
    };
    const ajustesEnPausa = (x: Record<string, unknown>) => ({
        base_consentimiento: 'contacto_previo_declarado', tope_diario: 200, lote_piloto: 50, pausada: true,
        pausa_motivo: 'numero_marcado', ...x,
    }) as ResumenCampanas['ajustes'];

    it('en pausa por el freno: se ve el motivo y la escuela la levanta ACEPTÁNDOLO; la campaña no se reanuda antes', async () => {
        bff.get.mockResolvedValue(encendidas([pausada], {
            ajustes: ajustesEnPausa({ pausa_origen: 'freno', aceptacion: 'Vi que mis campañas se pausaron porque Meta marcó tu número… acepto reanudarlas.' }),
        }));
        bff.post.mockResolvedValue({});
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText(/Tus campañas están en pausa/)).toBeTruthy();
        expect(screen.getAllByText(/Meta marcó tu número/).length).toBeGreaterThan(0);
        // Con la escuela en pausa, «Reanudar» de la campaña está apagado.
        expect((screen.getByRole('button', { name: 'Reanudar' }) as HTMLButtonElement).disabled).toBe(true);

        const levantar = screen.getByRole('button', { name: /Levantar la pausa/ }) as HTMLButtonElement;
        expect(levantar.disabled).toBe(true);
        fireEvent.click(screen.getByLabelText('Vi el motivo de la pausa'));
        expect(levantar.disabled).toBe(false);
        fireEvent.click(levantar);
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas/reanudar-escuela', { acepto_motivo: true }));
    });

    it('pausa de plataforma (emergencia o freno repetido): la escuela no tiene botón para levantarla', async () => {
        bff.get.mockResolvedValue(encendidas([pausada], { ajustes: ajustesEnPausa({ pausa_origen: 'plataforma', aceptacion: null }) }));
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText(/solo la puede levantar SportMaps/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Levantar la pausa/ })).toBeNull();
        expect((screen.getByRole('button', { name: 'Reanudar' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('campaña en pausa con la escuela activa: Reanudar llama al BFF', async () => {
        bff.get.mockResolvedValue(encendidas([{ ...pausada, pausa_motivo: 'manual' }]));
        bff.post.mockResolvedValue({});
        render(<Campanas schoolId="s1" />);
        fireEvent.click(await screen.findByRole('button', { name: 'Reanudar' }));
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas/c1/reanudar', {}));
    });

    it('cupo de hoy: «X de Y · reserva Z» y el límite de Meta; sin dato del BFF no se muestra', async () => {
        bff.get.mockResolvedValue(encendidas([borrador], { cupo: CUPO }));
        const { unmount } = render(<Campanas schoolId="s1" />);
        expect(await screen.findByText('Cupo de hoy: 150 de 200 · reserva 50 para interesados y avisos')).toBeTruthy();
        expect(screen.getByText(/Límite de Meta: 250 personas distintas cada 24 h/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar' }));
        expect(screen.getByText(/siempre dejando 50 para los avisos a los interesados/)).toBeTruthy();
        unmount();

        bff.get.mockResolvedValue(encendidas([borrador], { cupo: null }));
        render(<Campanas schoolId="s1" />);
        expect(await screen.findByText('Lista: 120 personas')).toBeTruthy();
        expect(screen.queryByTestId('cupo-campanas')).toBeNull();
    });

    it('crear: nombre, mensaje aprobado e intereses', async () => {
        bff.get.mockResolvedValue(encendidas([]));
        bff.post.mockResolvedValue({ campana: { id: 'n1' } });
        render(<Campanas schoolId="s1" />);
        fireEvent.click(await screen.findByRole('button', { name: /Nueva campaña/ }));
        fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Clínica noviembre' } });
        fireEvent.change(screen.getByLabelText(/Mensaje/), { target: { value: 'monster_cierre_2026' } });
        fireEvent.click(screen.getByRole('button', { name: 'Clínica / vacacional' }));
        fireEvent.click(screen.getByRole('button', { name: 'Crear borrador' }));
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith('/api/v1/whatsapp/s1/campanas', {
            nombre: 'Clínica noviembre', plantilla: 'monster_cierre_2026', filtro: { intereses: ['clinica'] }, respuesta_si: null,
            servicio_id: null, vence_at: null,
        }));
    });
});

describe('community manager: aprobación de un administrador', () => {
    const errorCM = (error?: string) => Object.assign(new Error(error ?? 'Error 403'), {
        status: 403, body: { code: 'requiere_aprobacion_admin', ...(error !== undefined ? { error } : {}) },
    });

    it('reconoce el 403 requiere_aprobacion_admin y devuelve su texto; lo demás no', () => {
        expect(avisoDeAprobacionAdmin(errorCM('Un administrador tiene que aprobarla.'))).toBe('Un administrador tiene que aprobarla.');
        expect(avisoDeAprobacionAdmin(errorCM())).toMatch(/administrador apruebe/);
        expect(avisoDeAprobacionAdmin({ status: 403, body: { error: 'solo_la_escuela' } })).toBeNull();
        expect(avisoDeAprobacionAdmin({ status: 400, body: { code: 'requiere_aprobacion_admin' } })).toBeNull();
        expect(avisoDeAprobacionAdmin(null)).toBeNull();
    });

    it('al aprobar: muestra el mensaje del BFF como aviso, no como error genérico', async () => {
        bff.get.mockResolvedValue(encendidas([borrador], { declaracion: null }));
        bff.post.mockRejectedValue(errorCM('Las campañas de la community manager las aprueba un administrador.'));
        render(<Campanas schoolId="s1" />);
        fireEvent.click(await screen.findByRole('button', { name: 'Aprobar y enviar' }));
        fireEvent.click(screen.getByRole('button', { name: /Aprobar y enviar a 120 personas/ }));
        const aviso = await screen.findByTestId('aviso-aprobacion-admin');
        expect(aviso.textContent).toMatch(/Las campañas de la community manager las aprueba un administrador\./);
        expect(toastEstable.toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
    });
});
