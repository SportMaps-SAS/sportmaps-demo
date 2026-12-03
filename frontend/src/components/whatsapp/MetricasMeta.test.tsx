/**
 * WhatsApp › Métricas de Meta. BFF moqueado (bff/src/routes/meta.routes.ts):
 * nada sale a Meta. Estados: sin conexión (admin vs CM), no configurado,
 * reconectar, conectada con datos y vacía, embudo apagado, 429 del «Actualizar
 * ahora», vuelta de Meta por la URL. Y que nunca aparezca un monto recaudado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const bff = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: bff }));
const toastEstable = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toastEstable }));
// jsdom no mide: el contenedor de recharts se reemplaza por una caja fija.
vi.mock('recharts', async (original) => {
    const real = await original<typeof import('recharts')>();
    return { ...real, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div style={{ width: 600, height: 200 }}>{children}</div> };
});

import { MetricasMeta } from './MetricasMeta';
import {
    avisoDeRetorno, embudoPorCampana, errorDeRango, formatoDinero, rangoDePreset, textoMotivo,
    type EstadoMeta, type MetricasMeta as Metricas,
} from './metaModelo';

const S = '11111111-1111-1111-1111-111111111111';

const estado = (x: Partial<EstadoMeta> = {}): EstadoMeta => ({
    configurado: true, puede_administrar: true, estado: 'sin_conexion', conectada: false, debe_elegir: false,
    cuenta_publicitaria: null, instagram: null, pagina: null, token_vence_en: null, ultimo_sync: null,
    ultimo_error: null, sync_manual_disponible_en: null, ...x,
});
const conectada = (x: Partial<EstadoMeta> = {}) => estado({
    estado: 'conectada', conectada: true,
    cuenta_publicitaria: { id: 'act_1', nombre: 'Monster Ads', moneda: 'COP' },
    instagram: { id: '9', usuario: 'monstersvolley' }, ultimo_sync: '2026-12-02T11:00:00Z', ...x,
});

const base = { gasto: 0, alcance: 0, impresiones: 0, clics: 0, ctr: null, conversaciones: 0, costo_por_conversacion: null };
const metricas = (x: Partial<Metricas['anuncios']> = {}): Metricas => ({
    rango: { desde: '2026-11-03', hasta: '2026-12-02' },
    anuncios: {
        totales: { moneda: 'COP', gasto: 150000, alcance: 4200, impresiones: 9000, clics: 300, ctr: 3.33, conversaciones: 60, costo_por_conversacion: 2500 },
        por_dia: [
            { fecha: '2026-12-01', ...base, gasto: 70000, conversaciones: 25 },
            { fecha: '2026-12-02', ...base, gasto: 80000, conversaciones: 35 },
        ],
        por_campana: [{ campaign_id: 'C1', campaign_nombre: 'Vacacional diciembre', ...base, gasto: 150000, conversaciones: 60 }],
        por_anuncio: [{
            ad_id: 'A1', ad_nombre: 'Reel cancha', campaign_id: 'C1', campaign_nombre: 'Vacacional diciembre',
            ...base, gasto: 150000, conversaciones: 60, frecuencia: 2.1,
            conversaciones_sportmaps: 40, contestaron: 30, separaron_o_agendaron: 10, pagaron: 6, matriculados: 5, costo_por_inscrito: 15000,
            // Si el BFF llegara a mandar montos recaudados, la pantalla no los pinta.
            ...({ recaudado: 7777777, monto_pagado: 8888888 } as Record<string, number>),
        }],
        embudo_disponible: true,
        ...x,
    },
    instagram: {
        por_dia: [{ fecha: '2026-12-01', alcance: 1200, vistas: 3000, interacciones: 90, visitas_perfil: 40, seguidores_nuevos: 12, seguidores: 5012 }],
        resumen: { seguidores: 5012, variacion_seguidores: 12, alcance: 1200, vistas: 3000, interacciones: 90, visitas_perfil: 40 },
    },
    publicaciones: [{
        media_id: 'm1', permalink: 'https://www.instagram.com/p/abc/', miniatura_url: 'https://cdn.example/m1.jpg',
        texto: 'Inscripciones abiertas para el vacacional', publicado_en: '2026-12-01T15:00:00Z',
        alcance: 900, vistas: 2000, interacciones: 80, me_gusta: 60, comentarios: 10, guardados: 5, compartidos: 5,
    }],
    ultimo_sync: '2026-12-02T11:00:00Z',
});
const vacias = (): Metricas => ({
    anuncios: { totales: { moneda: 'COP', ...base }, por_dia: [], por_campana: [], por_anuncio: [], embudo_disponible: true },
    instagram: { por_dia: [], resumen: { seguidores: null, variacion_seguidores: null, alcance: 0, vistas: 0, interacciones: 0, visitas_perfil: 0 } },
    publicaciones: [], ultimo_sync: null,
});

const errorBff = (status: number, body: Record<string, unknown>) =>
    Object.assign(new Error(String(body.error ?? `Error ${status}`)), { status, body });

function rutear(rutas: Record<string, unknown>) {
    bff.get.mockImplementation(async (path: string) => {
        for (const [k, v] of Object.entries(rutas)) {
            if (path.includes(k)) {
                if (v instanceof Error) throw v;
                return v;
            }
        }
        throw errorBff(404, { error: 'no' });
    });
}

function Ubicacion() {
    const l = useLocation();
    return <div data-testid="ubicacion">{l.pathname}{l.search}</div>;
}
const pintar = (ruta = '/whatsapp?tab=meta') => render(
    <MemoryRouter initialEntries={[ruta]}>
        <MetricasMeta schoolId={S} />
        <Ubicacion />
    </MemoryRouter>,
);

beforeEach(() => { vi.clearAllMocks(); });

describe('modelo', () => {
    it('rangos en hora de Bogotá: a las 2 a. m. UTC todavía es el día anterior', () => {
        const ahora = new Date('2026-12-02T02:00:00Z');
        expect(rangoDePreset('7d', ahora)).toEqual({ desde: '2026-11-25', hasta: '2026-12-01' });
        expect(rangoDePreset('30d', ahora)).toEqual({ desde: '2026-11-02', hasta: '2026-12-01' });
        expect(rangoDePreset('mes', ahora)).toEqual({ desde: '2026-12-01', hasta: '2026-12-01' });
    });
    it('rango personalizado inválido se explica', () => {
        expect(errorDeRango('2026-12-02', '2026-12-01')).toMatch(/antes/);
        expect(errorDeRango('2024-01-01', '2026-12-01')).toMatch(/400 días/);
        expect(errorDeRango('2026-11-01', '2026-12-01')).toBeNull();
    });
    it('pesos colombianos sin decimales', () => {
        expect(formatoDinero(150000, 'COP')).toMatch(/\$\s?150\.000$/);
        expect(formatoDinero(null, 'COP')).toBe('—');
    });
    it('motivos de la vuelta de Meta en palabras simples', () => {
        expect(textoMotivo('cancelado')).toMatch(/Cancelaste/);
        expect(textoMotivo('state_vencido')).toMatch(/venció/);
        expect(textoMotivo('meta_token')).toMatch(/Meta respondió/);
        expect(avisoDeRetorno('ok', null)?.tono).toBe('ok');
        expect(avisoDeRetorno(null, null)).toBeNull();
    });
    it('embudo por campaña: suma conteos de sus anuncios; costo por inscrito = gasto / agendaron', () => {
        const m = metricas();
        const e = embudoPorCampana(m.anuncios.por_campana, m.anuncios.por_anuncio).get('C1')!;
        expect(e).toEqual({ conversaciones_sportmaps: 40, contestaron: 30, separaron_o_agendaron: 10, pagaron: 6, matriculados: 5, costo_por_inscrito: 15000 });
    });
});

describe('MetricasMeta · conexión', () => {
    it('sin conexión, admin: botón «Conectar con Meta», dice que es solo lectura y abre la URL de Meta', async () => {
        rutear({ '/estado': estado(), '/conectar': { url: 'https://www.facebook.com/dialog/oauth?x=1' } });
        const original = window.location;
        const assign = vi.fn();
        Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign } });
        try {
            pintar();
            const caja = await screen.findByTestId('meta-sin-conexion');
            expect(caja.textContent).toMatch(/solo lectura/);
            expect(caja.textContent).toMatch(/anuncios/);
            expect(caja.textContent).toMatch(/Instagram/);
            fireEvent.click(within(caja).getByRole('button', { name: 'Conectar con Meta' }));
            await waitFor(() => expect(assign).toHaveBeenCalledWith('https://www.facebook.com/dialog/oauth?x=1'));
            expect(bff.get).toHaveBeenCalledWith(`/api/v1/meta/${S}/conectar`);
        } finally {
            Object.defineProperty(window, 'location', { configurable: true, value: original });
        }
    });

    it('sin conexión, community manager: le pide a un administrador y no hay botón', async () => {
        rutear({ '/estado': estado({ puede_administrar: false }) });
        pintar();
        const caja = await screen.findByTestId('meta-sin-conexion');
        expect(caja.textContent).toMatch(/Pídele a un administrador que conecte la cuenta de Meta/);
        expect(within(caja).queryByRole('button')).toBeNull();
    });

    it('Meta no habilitada en SportMaps: aviso y sin botón de conectar', async () => {
        rutear({ '/estado': estado({ configurado: false }) });
        pintar();
        expect(await screen.findByText('La conexión con Meta todavía no está habilitada en SportMaps.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Conectar/ })).toBeNull();
    });

    it('token vencido: «un administrador debe reconectar»; el admin tiene el botón, la CM no', async () => {
        rutear({ '/estado': estado({ estado: 'vencida' }) });
        const { unmount } = pintar();
        expect(await screen.findByText(/venció. Un administrador debe volver a conectarla/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Volver a conectar' })).toBeTruthy();
        unmount();

        rutear({ '/estado': estado({ estado: 'revocada', puede_administrar: false }) });
        pintar();
        expect(await screen.findByText(/venció. Un administrador debe volver a conectarla/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Volver a conectar' })).toBeNull();
    });

    it('las métricas responden 409 reconectar: aviso con botón para el admin', async () => {
        rutear({
            '/estado': conectada(),
            '/metricas': errorBff(409, { code: 'reconectar', error: 'Meta ya no acepta la conexión' }),
        });
        pintar();
        expect(await screen.findByText(/venció. Un administrador debe volver a conectarla/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Volver a conectar' })).toBeTruthy();
    });

    it('las métricas responden 503 meta_no_configurado: «todavía no está habilitada»', async () => {
        rutear({
            '/estado': conectada(),
            '/metricas': errorBff(503, { code: 'meta_no_configurado', error: 'x' }),
        });
        pintar();
        expect(await screen.findByText('La conexión con Meta todavía no está habilitada en SportMaps.')).toBeTruthy();
    });

    it('vuelve de Meta con ?meta=error&motivo=cancelado: aviso en palabras simples y limpia la URL', async () => {
        rutear({ '/estado': estado() });
        pintar('/whatsapp?tab=meta&meta=error&motivo=cancelado');
        expect(await screen.findByText(/Cancelaste la conexión en Meta/)).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('ubicacion').textContent).toBe('/whatsapp?tab=meta'));
    });

    it('debe elegir cuentas (admin): selector y POST /seleccion', async () => {
        rutear({
            '/estado': estado({ estado: 'pendiente', debe_elegir: true }),
            '/opciones': {
                cuentas_publicitarias: [{ id: 'act_1', nombre: 'Monster', moneda: 'COP' }, { id: 'act_2', nombre: 'Otra', moneda: 'COP' }],
                instagram: [{ id: '9', usuario: 'monstersvolley', page_id: '77', page_nombre: 'Monster' }],
            },
        });
        bff.post.mockResolvedValue({ ...conectada(), sync: 'en_curso' });
        pintar();
        await screen.findByTestId('meta-selector');
        fireEvent.change(screen.getByLabelText('Cuenta publicitaria'), { target: { value: 'act_2' } });
        fireEvent.click(screen.getByRole('button', { name: /Guardar y traer datos/ }));
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith(`/api/v1/meta/${S}/seleccion`,
            { ad_account_id: 'act_2', ig_user_id: '9', page_id: '77' }));
    });
});

describe('MetricasMeta · tablero', () => {
    it('conectada con datos: totales, gráficas, tablas con embudo, Instagram y publicaciones', async () => {
        rutear({ '/estado': conectada(), '/metricas': metricas() });
        pintar();
        const anuncios = await screen.findByTestId('meta-anuncios');
        expect(anuncios.textContent).toMatch(/Gasto/);
        expect(anuncios.textContent).toMatch(/150\.000/);
        expect(anuncios.textContent).toMatch(/Costo por conversación/);
        expect(anuncios.textContent).toMatch(/2\.500/);
        expect(screen.getByTestId('meta-grafica-gasto')).toBeTruthy();
        expect(screen.getByTestId('meta-grafica-conversaciones')).toBeTruthy();
        const tabla = screen.getByTestId('meta-tabla-anuncios');
        for (const col of ['Chats en SportMaps', 'Contestaron', 'Agendaron o separaron', 'Pagaron', 'Matriculados', 'Costo por inscrito']) {
            expect(within(tabla).getByText(col)).toBeTruthy();
        }
        expect(within(screen.getByTestId('meta-tabla-campanas')).getByText('Vacacional diciembre')).toBeTruthy();

        const ig = screen.getByTestId('meta-instagram');
        expect(ig.textContent).toMatch(/5\.012/);
        expect(ig.textContent).toMatch(/\+12 en el periodo/);
        const pub = screen.getByTestId('meta-publicaciones');
        expect(within(pub).getByRole('link', { name: /Ver en Instagram/ }).getAttribute('href')).toBe('https://www.instagram.com/p/abc/');
        expect(screen.getByTestId('meta-pie').textContent).toMatch(/Última actualización/);
        expect(bff.get).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/api/v1/meta/${S}/metricas\\?desde=\\d{4}-\\d{2}-\\d{2}&hasta=\\d{4}-\\d{2}-\\d{2}$`)));
    });

    it('nunca muestra montos recaudados (aunque llegaran en la respuesta)', async () => {
        rutear({ '/estado': conectada({ puede_administrar: false }), '/metricas': metricas() });
        const { container } = pintar();
        await screen.findByTestId('meta-anuncios');
        const texto = container.textContent ?? '';
        expect(texto).not.toMatch(/7\.777\.777|8\.888\.888/);
        expect(texto).not.toMatch(/recaud/i);
    });

    it('sin embudo: oculta sus columnas y lo explica', async () => {
        rutear({ '/estado': conectada(), '/metricas': metricas({ embudo_disponible: false }) });
        pintar();
        await screen.findByTestId('meta-sin-embudo');
        expect(within(screen.getByTestId('meta-tabla-anuncios')).queryByText('Matriculados')).toBeNull();
        expect(within(screen.getByTestId('meta-tabla-campanas')).queryByText('Pagaron')).toBeNull();
    });

    it('conectada sin datos: «los datos llegan una vez al día; usa Actualizar ahora»', async () => {
        rutear({ '/estado': conectada({ ultimo_sync: null }), '/metricas': vacias() });
        pintar();
        const vacio = await screen.findByTestId('meta-vacio');
        expect(vacio.textContent).toMatch(/una vez al día/);
        expect(vacio.textContent).toMatch(/Actualizar ahora/);
    });

    it('Actualizar ahora con 429: «Podrás actualizar de nuevo a las HH:MM» y el botón queda deshabilitado', async () => {
        rutear({ '/estado': conectada({ puede_administrar: false }), '/metricas': metricas() });
        const reintentar = new Date(Date.now() + 20 * 60 * 1000).toISOString();
        bff.post.mockRejectedValue(errorBff(429, { code: 'espera', reintentar_en: reintentar }));
        pintar();
        await screen.findByTestId('meta-anuncios');
        const boton = screen.getByRole('button', { name: /Actualizar ahora/ }) as HTMLButtonElement;
        fireEvent.click(boton);
        await waitFor(() => expect(bff.post).toHaveBeenCalledWith(`/api/v1/meta/${S}/sincronizar`, {}));
        const hora = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false })
            .format(new Date(reintentar));
        expect((await screen.findAllByText(new RegExp(`Podrás actualizar de nuevo a las ${hora}`))).length).toBeGreaterThan(0);
        expect((screen.getByRole('button', { name: /Actualizar ahora/ }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('el botón llega deshabilitado si el BFF dice que todavía no toca', async () => {
        rutear({
            '/estado': conectada({ sync_manual_disponible_en: new Date(Date.now() + 10 * 60 * 1000).toISOString() }),
            '/metricas': metricas(),
        });
        pintar();
        await screen.findByTestId('meta-anuncios');
        expect((screen.getByRole('button', { name: /Actualizar ahora/ }) as HTMLButtonElement).disabled).toBe(true);
    });
});

afterEach(() => { vi.useRealTimers(); });
