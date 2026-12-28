import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const bff = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const toastEstable = vi.hoisted(() => ({ toast: () => {} }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: bff }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toastEstable }));

const bffClient = bff;
import { PorClasificarCard, explicarErrorDeCreacion, explicarErrorDeAplicar, explicarErrorDeRepartir, explicarErrorDeVincular, diasEsperando, quienEnvio } from './PorClasificarCard';

const fila = (o: Record<string, unknown> = {}) => ({
    id: 'f1', contacto: '573001234567', contacto_nombre: 'Isaac Zaidman', monto: 150000, referencia: 'M20540656',
    fecha_comprobante: '2026-11-15', banco: 'Nequi', etiqueta: 'servicio_nuevo', propuesta: { texto: 'Isaac zaidman' },
    created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), archivo_url: null, ...o,
});

describe('PorClasificarCard', () => {
    it('no pinta nada si no hay comprobantes por clasificar', async () => {
        (bffClient.get as any).mockResolvedValueOnce({ filas: [], servicios: [] });
        const { container } = render(<PorClasificarCard schoolId="s1" />);
        await waitFor(() => expect(bffClient.get).toHaveBeenCalled());
        expect(container.querySelector('[data-testid="por-clasificar"]')).toBeNull();
    });

    it('no pinta nada ni se rompe si el BFF falla (sin permiso o sin migración)', async () => {
        (bffClient.get as any).mockRejectedValueOnce(new Error('403'));
        const { container } = render(<PorClasificarCard schoolId="s1" />);
        await waitFor(() => expect(bffClient.get).toHaveBeenCalled());
        expect(container.querySelector('[data-testid="por-clasificar"]')).toBeNull();
    });

    it('lista cada comprobante con monto, etiqueta y las tres salidas', async () => {
        (bffClient.get as any).mockResolvedValueOnce({ filas: [fila()], servicios: [] });
        render(<PorClasificarCard schoolId="s1" />);
        expect(await screen.findByText('Comprobantes por clasificar')).toBeTruthy();
        expect(screen.getByText('Servicio nuevo')).toBeTruthy();
        expect(screen.getByText('hace 3 días')).toBeTruthy();
        for (const t of ['Crear cobro', 'Aplicar a un cobro', 'Descartar']) expect(screen.getByRole('button', { name: t })).toBeTruthy();
    });
});

describe('quienEnvio', () => {
    const base = { contacto: '573001234567', contacto_nombre: null, chat_nombre: null, prospecto: null, propuesta: null };
    it('muestra el teléfono COMPLETO y el enlace al chat, no los cuatro últimos dígitos', () => {
        const q = quienEnvio(base);
        expect(q.telefono).toBe('+57 300 123 4567');
        expect(q.enlace).toBe('https://wa.me/573001234567');
    });
    it('toma el nombre del chat o del prospecto cuando la fila no lo trae', () => {
        expect(quienEnvio({ ...base, chat_nombre: 'Paola Aguirre' }).nombre).toBe('Paola Aguirre');
        const p = quienEnvio({ ...base, prospecto: { id: 'l1', nombre: 'Paola A.' } });
        expect(p.nombre).toBe('Paola A.');
        expect(p.esProspecto).toBe(true);
        expect(quienEnvio({ ...base, propuesta: { pagador: 'Quien pagó' } }).nombre).toBe('Quien pagó');
        expect(quienEnvio(base).nombre).toBe('Sin nombre');
    });
    it('un contacto sin teléfono (usuario de Meta) no inventa un número', () => {
        const q = quienEnvio({ ...base, contacto: 'wau-CO.-b-c-d' });
        expect(q.telefono).toBeNull();
        expect(q.enlace).toBeNull();
    });
    it('la tarjeta pinta el teléfono completo', async () => {
        (bffClient.get as any).mockResolvedValueOnce({ filas: [fila({ contacto_nombre: null, chat_nombre: 'Paola Aguirre' })], servicios: [] });
        render(<PorClasificarCard schoolId="s1" />);
        expect(await screen.findByText('Paola Aguirre')).toBeTruthy();
        expect(screen.getByText('+57 300 123 4567')).toBeTruthy();
    });
});

describe('helpers', () => {
    it('explica por qué la base no creó el cobro, con los números', () => {
        // Intl es-CO pone un espacio entre «$» y la cifra según la versión de ICU de Node: se compara sin espacios.
        const t = explicarErrorDeCreacion({ error: 'monto_no_coincide', precio: 350000, abono_minimo: 175000 }, 150000).replace(/\s/g, '');
        expect(t).toContain('$150.000');
        expect(t).toContain('$350.000');
        expect(t).toContain('$175.000');
    });
    it('cuenta los días de espera', () => {
        expect(diasEsperando('2026-11-15T12:00:00Z', Date.parse('2026-11-18T12:00:00Z'))).toBe(3);
        expect(diasEsperando('2026-11-18T12:00:00Z', Date.parse('2026-11-18T13:00:00Z'))).toBe(0);
    });
});

describe('Repartir comprobante entre cobros', () => {
    const cobros = [
        { id: 'p1', concepto: 'Mensualidad 12/2026', monto: 165000, saldo: 165000, estado: 'pending', vence: '2026-12-30', dueno: 'child:a' },
        { id: 'p2', concepto: 'Copa Navidad U17', monto: 85000, saldo: 85000, estado: 'overdue', vence: '2026-11-01', dueno: 'child:a' },
        { id: 'p3', concepto: 'Copa Navidad mixto', monto: 85000, saldo: 85000, estado: 'pending', vence: '2026-12-01', dueno: 'child:a' },
        { id: 'p4', concepto: 'Mensualidad 12/2026 otra', monto: 100000, saldo: 100000, estado: 'pending', vence: null, dueno: 'child:b' },
    ];
    const abrir = async (montoComprobante = 335000) => {
        (bffClient.get as any).mockReset(); (bffClient.post as any).mockReset();
        (bffClient.get as any).mockImplementation(async (url: string) =>
            url.includes('cobros-abiertos') ? { resultados: cobros } : { filas: [fila({ monto: montoComprobante })], servicios: [] });
        (bffClient.post as any).mockResolvedValue({ ok: true, aplicados: [], sobrante: 0 });
        render(<PorClasificarCard schoolId="s1" />);
        fireEvent.click(await screen.findByRole('button', { name: 'Aplicar a un cobro' }));
        fireEvent.change(screen.getByLabelText('Buscar cobro'), { target: { value: 'shara' } });
        await screen.findByLabelText(/Mensualidad 12\/2026 \$/);
    };
    const marcar = (re: RegExp) => fireEvent.click(screen.getAllByRole('checkbox').find((c) => re.test(c.getAttribute('aria-label') ?? ''))!);
    const boton = () => screen.getByTestId('pc-reparto-confirmar') as HTMLButtonElement;
    const monto = (id: string) => (screen.getByTestId(`pc-reparto-monto-${id}`) as HTMLInputElement).value;

    it('ya no exige suma exacta: reparte en orden (vencido primero) y muestra el sobrante', async () => {
        await abrir(300000);
        marcar(/^Mensualidad 12\/2026 \$/); marcar(/Copa Navidad U17/); marcar(/Copa Navidad mixto/);
        // orden: p2 (vencido), p3, p1 → 85.000 + 85.000 + 130.000
        const ids = Array.from(screen.getByTestId('pc-reparto-lista').children).map((li) => li.getAttribute('data-testid'));
        expect(ids).toEqual(['pc-reparto-p2', 'pc-reparto-p3', 'pc-reparto-p1']);
        expect([monto('p2'), monto('p3'), monto('p1')]).toEqual(['85000', '85000', '130000']);
        expect(screen.getByTestId('pc-reparto-contador').textContent).toMatch(/Sobrante\s*\$\s*0/);
        expect(boton().disabled).toBe(false);
        fireEvent.click(boton());
        await waitFor(() => expect(bffClient.post).toHaveBeenCalled());
        const [url, body] = (bffClient.post as any).mock.calls[0];
        expect(url).toContain('/repartir');
        expect(body).toEqual({ allocations: [{ payment_id: 'p2', monto: 85000 }, { payment_id: 'p3', monto: 85000 }, { payment_id: 'p1', monto: 130000 }] });
    });

    it('un monto editado a mano se respeta y el sobrante pasa a saldo a favor', async () => {
        await abrir(335000);
        marcar(/Copa Navidad U17/); marcar(/^Mensualidad 12\/2026 \$/);
        expect(screen.getByTestId('pc-reparto-contador').textContent).toMatch(/saldo a favor/);
        fireEvent.change(screen.getByTestId('pc-reparto-monto-p1'), { target: { value: '100000' } });
        expect(monto('p1')).toBe('100000');
        expect(monto('p2')).toBe('85000');
        expect(boton().disabled).toBe(false);
        fireEvent.change(screen.getByTestId('pc-reparto-monto-p1'), { target: { value: '200000' } });
        expect(boton().disabled).toBe(true); // pasa del saldo del cobro
    });

    it('no deja mezclar cobros de personas distintas', async () => {
        await abrir();
        marcar(/^Mensualidad 12\/2026 \$/); marcar(/otra/);
        expect(screen.getByTestId('pc-marcados').textContent).toMatch(/personas distintas/);
        expect(boton().disabled).toBe(true);
    });

    it('con un solo cobro que cubre justo el comprobante usa /aplicar como siempre', async () => {
        await abrir(85000);
        marcar(/Copa Navidad U17/);
        fireEvent.click(boton());
        await waitFor(() => expect(bffClient.post).toHaveBeenCalled());
        const [url, body] = (bffClient.post as any).mock.calls[0];
        expect(url).toContain('/aplicar');
        expect(body).toEqual({ payment_id: 'p2' });
    });

    it('si el backend rechaza, explica el código en español', async () => {
        await abrir(335000);
        (bffClient.post as any).mockResolvedValue({ ok: false, codigo: 'pago_cambio' });
        marcar(/Copa Navidad U17/);
        fireEvent.click(boton());
        expect((await screen.findByRole('alert')).textContent).toMatch(/cambió/);
    });

    it('explica cada código de /repartir', () => {
        expect(explicarErrorDeRepartir('varios_duenos')).toMatch(/misma persona/);
        expect(explicarErrorDeRepartir('suma_excede')).toMatch(/pasa del valor/);
        expect(explicarErrorDeRepartir('xyz')).toMatch(/No se pudo repartir/);
        expect(explicarErrorDeAplicar({ error: 'suma_no_cuadra', suma: 250000, monto: 335000, diferencia: 85000 })).toMatch(/faltan.*85\.000/);
    });
});

describe('Vincular el soporte a pagos ya registrados', () => {
    const sin = { id: 's1', contacto: '573001', contacto_nombre: 'Sharaa', monto: 335000, referencia: 'M1', fecha_comprobante: '2026-12-02', banco: 'Nequi', archivo_url: null };
    const pagos = [
        { id: 'p1', concepto: 'Mensualidad 12/2026 - Shara', monto: 165000, pagado: 165000, estado: 'paid', fecha_pago: '2026-12-08', tiene_soporte: false, dueno: 'child:a' },
        { id: 'p2', concepto: 'Copa Navidad - Shara', monto: 85000, pagado: 85000, estado: 'paid', fecha_pago: '2026-12-08', tiene_soporte: false, dueno: 'child:a' },
        { id: 'p3', concepto: 'Copa Navidad mixto - Shara', monto: 85000, pagado: 85000, estado: 'paid', fecha_pago: '2026-12-08', tiene_soporte: false, dueno: 'child:a' },
        { id: 'p4', concepto: 'Otro con soporte', monto: 85000, pagado: 85000, estado: 'paid', fecha_pago: '2026-12-08', tiene_soporte: true, dueno: 'child:a' },
    ];
    const montar = (filas: any[], sinSoporte: any[]) => {
        (bffClient.get as any).mockReset(); (bffClient.post as any).mockReset();
        (bffClient.get as any).mockImplementation(async (url: string) => {
            if (url.includes('sin-soporte')) return { filas: sinSoporte };
            if (url.includes('pagos-registrados')) return { resultados: pagos };
            return { filas, servicios: [] };
        });
        (bffClient.post as any).mockResolvedValue({});
        render(<PorClasificarCard schoolId="s1" />);
    };

    it('con la cola vacía igual muestra los pagos sin comprobante y deja vincular varios', async () => {
        montar([], [sin]);
        expect(await screen.findByTestId('sin-soporte')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Vincular al pago' }));
        await screen.findByLabelText(/Mensualidad 12\/2026/);
        fireEvent.click(screen.getByLabelText(/Mensualidad 12\/2026/));
        fireEvent.click(screen.getByLabelText(/Copa Navidad - Shara/));
        expect(screen.getByTestId('pv-marcados').textContent).toMatch(/faltan/);
        expect((screen.getByRole('button', { name: /Vincular a 2 pagos/ }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByLabelText(/Copa Navidad mixto/));
        expect(screen.getByTestId('pv-marcados').textContent).toMatch(/cuadra/);
        fireEvent.click(screen.getByRole('button', { name: /Vincular a 3 pagos/ }));
        await waitFor(() => expect(bffClient.post).toHaveBeenCalled());
        const [url, body] = (bffClient.post as any).mock.calls[0];
        expect(url).toContain('/s1/vincular-soporte');
        expect(body).toEqual({ payment_ids: ['p1', 'p2', 'p3'] });
    });

    it('un pago que ya tiene soporte no se puede marcar', async () => {
        montar([], [sin]);
        fireEvent.click(await screen.findByRole('button', { name: 'Vincular al pago' }));
        const caja = (await screen.findByLabelText(/Otro con soporte/)) as HTMLInputElement;
        expect(caja.disabled).toBe(true);
    });

    it('Descartar ya no ofrece «Ya lo registré en Pagos» como motivo: ofrece vincular', async () => {
        montar([fila()], []);
        fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
        expect(screen.queryByRole('button', { name: 'Ya lo registré en Pagos' })).toBeNull();
        fireEvent.click(await screen.findByRole('button', { name: 'Vincular el comprobante al pago' }));
        expect(await screen.findByText('Vincular el comprobante al pago', { selector: '*' })).toBeTruthy();
        expect(await screen.findByLabelText('Buscar pago')).toBeTruthy();
    });

    it('explica los errores con los números', () => {
        expect(explicarErrorDeVincular({ error: 'suma_no_cuadra', suma: 250000, monto: 335000, diferencia: 85000 })).toMatch(/faltan.*85\.000/);
        expect(explicarErrorDeVincular({ error: 'ya_tiene_soporte' })).toMatch(/ya tiene un soporte/);
    });
});
