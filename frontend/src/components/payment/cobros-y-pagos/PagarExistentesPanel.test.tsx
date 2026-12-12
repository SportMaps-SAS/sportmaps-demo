import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PagarExistentesPanel } from './PagarExistentesPanel';
import { PreviewSummary } from './PreviewSummary';
import * as api from '@/lib/api/pagoExistentes';

vi.mock('@/lib/api/pagoExistentes', () => {
    class DescuentoError extends Error {
        constructor(message: string, public childId: string, public paymentIds: string[], public aplicados: { childId: string }[]) {
            super(message);
            this.name = 'DescuentoError';
        }
    }
    return {
        DescuentoError,
        cargarCobrosAbiertos: vi.fn(),
        cargarInfoFamilia: vi.fn(),
        cotizarHermanos: vi.fn(),
        aplicarDescuentos: vi.fn(),
        registrarPagoFamilia: vi.fn(),
    };
});

// El FileUpload real sube a Storage y llama al BFF: aquí se reemplaza por un botón que entrega un soporte con su lectura (OCR).
vi.mock('@/components/common/FileUpload', () => ({
    FileUpload: (props: any) => (
        <div data-testid="mock-fileupload" data-expected={String(props.expectedAmount ?? '')} data-date-mode={props.dateMode} data-bucket={props.bucket}>
            <button
                type="button"
                onClick={() => {
                    props.onValidationResult?.({
                        valid: true, extractedAmount: 230_000, extractedDate: '2026-11-09', extractedReference: '1915',
                        extractedBank: 'Bancolombia', extractedCurrency: 'COP', rejectionReason: null,
                        verdict: 'amarillo', verdictReasons: [{ message: 'El destino no coincide con las cuentas de la escuela' }],
                    });
                    props.onUploadComplete?.('https://x/soporte.png');
                }}
            >
                Subir soporte
            </button>
        </div>
    ),
}));

const m = vi.mocked(api);
const NOV = { year: 2026, month: 11 };

const cobro = (id: string, child: string, name: string, amount = 122_500, over: Record<string, unknown> = {}) => ({
    id, child_id: child, athlete_name: name, concept: 'Plan PGP4x1 — Mensualidad completa', amount, amount_paid: 0,
    late_fee_amount: 0, due_date: '2026-12-01', status: 'overdue', period_year: 2026, period_month: 11, payment_category: null, ...over,
});
/** El cobro tal como queda DESPUÉS de aplicarle el descuento (trae el ajuste de hermanos). */
const conDescuento = (id: string, child: string, name: string, neto: number, previo: number) =>
    cobro(id, child, name, neto, { descuento_hermanos_previo: previo });
const NETOS = () => [conDescuento('p1', 'c1', 'Manuela Alfonso', 116_375, 6_125), conDescuento('p2', 'c2', 'Valeria Alfonso', 110_250, 12_250)] as any;
const MISMA_FAMILIA = { parentPorChild: { c1: 'par', c2: 'par' }, grupoPorChild: {} };
const omitida = (id: string, name: string, type: 'child' | 'adult' = 'child') => ({
    athlete: { type, id, name }, line_idx: 0, reason: 'mensualidad_ya_existe' as const,
});

const OMITIDAS = [omitida('c1', 'Manuela Alfonso'), omitida('c2', 'Valeria Alfonso')];

function montar(over: Partial<React.ComponentProps<typeof PagarExistentesPanel>> = {}) {
    const onDone = vi.fn();
    render(<PagarExistentesPanel schoolId="s1" skipped={OMITIDAS as any} period={NOV} onDone={onDone} {...over} />);
    return { onDone };
}

async function abrir() {
    fireEvent.click(screen.getByTestId('cyp-pagar-existentes-abrir'));
    await screen.findByTestId('cyp-pe-linea-c1');
}

beforeEach(() => {
    vi.resetAllMocks();
    // jsdom no trae matchMedia y el Dialog del repo lo consulta al abrir.
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as any;
    m.cargarCobrosAbiertos.mockResolvedValue([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any);
    m.cotizarHermanos.mockResolvedValue({ c1: 5, c2: 10 });
    m.cargarInfoFamilia.mockResolvedValue(MISMA_FAMILIA);
    m.aplicarDescuentos.mockResolvedValue(undefined as any);
    m.registrarPagoFamilia.mockResolvedValue(undefined as any);
});

describe('<PagarExistentesPanel /> botón en «Varios atletas»', () => {
    const preview = (skipped: any[]) => ({ skipped, rows_to_create: 0, total_amount: 0 }) as any;
    const resumen = (over: Record<string, unknown>) => render(
        <PreviewSummary
            mode="multi"
            local={{ toCreate: { n: 0, total: 0 }, toPay: { n: 0, total: 0 }, discountsTotal: 0, lateFeeWaived: 0, exonerated: 0, listTotal: 0 }}
            preview={preview(OMITIDAS)} fresh loading={false} error={null} onRefresh={() => {}} overrides={[]} onToggleOverride={() => {}}
            payExisting={{ schoolId: 's1', periodOfLine: () => NOV, onDone: () => {} }}
            {...over}
        />,
    );

    it('aparece «Pagar noviembre de estas 2» cuando se omite por «ya tiene la mensualidad de ese mes»', () => {
        resumen({});
        expect(screen.getByTestId('cyp-pagar-existentes-abrir').textContent).toMatch(/Pagar noviembre de estas 2/);
    });

    it('con UNA sola omitida dice «de esta 1»', () => {
        resumen({ preview: preview([OMITIDAS[0]]) });
        expect(screen.getByTestId('cyp-pagar-existentes-abrir').textContent).toMatch(/Pagar noviembre de esta 1/);
    });

    it('NO aparece en «Un atleta»', () => {
        resumen({ mode: 'single' });
        expect(screen.queryByTestId('cyp-pagar-existentes-abrir')).toBeNull();
    });

    it('NO aparece si se omitió por otro motivo', () => {
        resumen({ preview: preview([{ ...OMITIDAS[0], reason: 'seguro_en_12_meses' }]) });
        expect(screen.queryByTestId('cyp-pagar-existentes-abrir')).toBeNull();
    });

    it('NO aparece sin la prop payExisting (el resumen se ve como siempre)', () => {
        resumen({ payExisting: undefined });
        expect(screen.queryByTestId('cyp-pagar-existentes-abrir')).toBeNull();
    });
});

const llenarQuien = (v = 'Ana Gómez') => fireEvent.change(screen.getByTestId('cyp-pe-quien'), { target: { value: v } });
const registrar = () => fireEvent.click(screen.getByTestId('cyp-pe-registrar'));

describe('<PagarExistentesPanel /> pago de hermanas con un comprobante', () => {
    it('precarga el descuento de hermanos por atleta y la suma neta', async () => {
        montar();
        await abrir();
        expect((screen.getByTestId('cyp-pe-pct-c1') as HTMLInputElement).value).toBe('5');
        expect((screen.getByTestId('cyp-pe-pct-c2') as HTMLInputElement).value).toBe('10');
        expect(screen.getByTestId('cyp-pe-neto-c1').textContent).toMatch(/116\.375/);
        expect(screen.getByTestId('cyp-pe-neto-c2').textContent).toMatch(/110\.250/);
        expect(screen.getByTestId('cyp-pe-suma').textContent).toMatch(/226\.625/);
        expect((screen.getByTestId('cyp-pe-recibido') as HTMLInputElement).value).toBe('226625');
        expect(m.cargarCobrosAbiertos).toHaveBeenCalledWith('s1', ['c1', 'c2'], NOV);
    });

    it('«¿Quién lo recibió?» es obligatorio: sin él no se puede registrar', async () => {
        montar();
        await abrir();
        expect(screen.getByTestId('cyp-pe-problema')).toBeTruthy();
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true);
        registrar();
        expect(m.aplicarDescuentos).not.toHaveBeenCalled();
        expect(m.registrarPagoFamilia).not.toHaveBeenCalled();
    });

    it('si lo recibido es menor que la suma, avisa y no deja registrar', async () => {
        montar();
        await abrir();
        llenarQuien('Ana');
        fireEvent.change(screen.getByTestId('cyp-pe-recibido'), { target: { value: '200000' } });
        expect(screen.getByTestId('cyp-pe-problema')).toBeTruthy();
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true);
    });

    it('si lo recibido supera la suma, muestra el reparto del sobrante entre las hermanas', async () => {
        montar();
        await abrir();
        llenarQuien('Ana');
        expect(screen.queryByTestId('cyp-pe-reparto')).toBeNull();
        fireEvent.change(screen.getByTestId('cyp-pe-recibido'), { target: { value: '232125' } });
        expect(screen.getByTestId('cyp-pe-reparto').textContent).toMatch(/Sobran \$\s?5\.500: quedan \$\s?2\.750 a favor de cada una/);
        fireEvent.change(screen.getByTestId('cyp-pe-recibido'), { target: { value: '232126' } });
        expect(screen.getByTestId('cyp-pe-reparto').textContent).toMatch(/\$\s?2\.751 a Manuela Alfonso y \$\s?2\.750 a Valeria Alfonso/);
    });

    it('primero aplica el descuento, DESPUÉS registra el pago; el éxito dice «Pago registrado» (no «recibido», no «aprobado», sin «validación»)', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(NETOS());
        const { onDone } = montar();
        await abrir();
        fireEvent.click(screen.getByRole('radio', { name: /Transferencia/ }));
        fireEvent.change(screen.getByLabelText('Referencia (opcional)'), { target: { value: '1915' } });
        llenarQuien();
        registrar();

        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos).toHaveBeenCalledTimes(1);
        expect(m.aplicarDescuentos.mock.calls[0][0].map((l: any) => [l.charge.id, l.pct])).toEqual([['p1', 5], ['p2', 10]]);
        expect(m.registrarPagoFamilia).toHaveBeenCalledTimes(1);
        expect(m.aplicarDescuentos.mock.invocationCallOrder[0]).toBeLessThan(m.registrarPagoFamilia.mock.invocationCallOrder[0]);
        expect(m.registrarPagoFamilia).toHaveBeenCalledWith(expect.objectContaining({
            schoolId: 's1', paymentIds: ['p1', 'p2'], method: 'transfer', referenceBase: '1915',
            recibido: 226_625, anclaChild: 'c1', recibidoPor: 'Ana Gómez',
        }));
        const ok = screen.getByTestId('cyp-pagar-existentes-ok').textContent ?? '';
        expect(ok).toMatch(/Pago registrado/);
        expect(ok).not.toMatch(/recibido|aprobad|validaci/i);
        expect(screen.getByTestId('cyp-pe-sin-comprobante')).toBeTruthy(); // transferencia sin comprobante adjunto
        expect(onDone).not.toHaveBeenCalled(); // la confirmación se queda a la vista; se avisa al cerrarla
        fireEvent.click(screen.getByTestId('cyp-pe-listo'));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('I5: en efectivo no avisa de comprobante', async () => {
        m.cargarCobrosAbiertos.mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any).mockResolvedValue(NETOS());
        montar();
        await abrir();
        llenarQuien();
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(screen.queryByTestId('cyp-pe-sin-comprobante')).toBeNull();
    });

    describe('C1 — si el descuento falla NO se registra ningún pago y se dice quién falló', () => {
        it('error plano', async () => {
            m.aplicarDescuentos.mockRejectedValue(new Error('sin permiso'));
            const { onDone } = montar();
            await abrir();
            llenarQuien('Ana');
            registrar();
            const err = await screen.findByTestId('cyp-pe-error');
            expect(err.textContent).toMatch(/NO se registró ningún pago/);
            expect(err.textContent).toMatch(/sin permiso/);
            expect(err.textContent).not.toMatch(/YA quedó aplicado/);
            expect(m.registrarPagoFamilia).not.toHaveBeenCalled();
            expect(onDone).not.toHaveBeenCalled();
        });

        it('falla el descuento de la 2.ª hermana: no se paga, nombra a Valeria y dice que el de Manuela sí quedó', async () => {
            m.aplicarDescuentos.mockRejectedValue(new (api.DescuentoError as any)('El cobro cambió de estado', 'c2', ['p2'], [{ childId: 'c1' }]));
            const { onDone } = montar();
            await abrir();
            llenarQuien('Ana');
            registrar();
            const err = (await screen.findByTestId('cyp-pe-error')).textContent ?? '';
            expect(err).toMatch(/descuento de Valeria Alfonso/);
            expect(err).toMatch(/El cobro cambió de estado/);
            expect(err).toMatch(/descuento de Manuela Alfonso sí quedó aplicado/);
            expect(m.registrarPagoFamilia).not.toHaveBeenCalled();
            expect(onDone).not.toHaveBeenCalled();
        });
    });

    it('si el pago falla después del descuento, avisa que el descuento ya quedó y permite reintentar solo el pago', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(NETOS());
        m.registrarPagoFamilia.mockRejectedValueOnce(new Error('falló la red')).mockResolvedValueOnce(undefined as any);
        const { onDone } = montar();
        await abrir();
        llenarQuien('Ana');
        registrar();
        const err = await screen.findByTestId('cyp-pe-error');
        expect(err.textContent).toMatch(/descuento YA quedó aplicado/i);
        expect(onDone).not.toHaveBeenCalled();

        await waitFor(() => expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(false));
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos).toHaveBeenCalledTimes(1);
        expect(m.registrarPagoFamilia).toHaveBeenCalledTimes(2);
        expect(onDone).not.toHaveBeenCalled(); // la confirmación se queda a la vista; se avisa al cerrarla
        fireEvent.click(screen.getByTestId('cyp-pe-listo'));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('un cobro que ya trae descuento de hermanos no ofrece otro (no se rebaja dos veces)', async () => {
        m.cargarCobrosAbiertos.mockResolvedValue([
            { ...cobro('p1', 'c1', 'Manuela Alfonso', 116_375), descuento_hermanos_previo: 6_125 },
            cobro('p2', 'c2', 'Valeria Alfonso'),
        ] as any);
        montar();
        await abrir();
        expect(screen.getByTestId('cyp-pe-ya-c1')).toBeTruthy();
        expect((screen.getByTestId('cyp-pe-pct-c1') as HTMLInputElement).disabled).toBe(true);
        expect(screen.getByTestId('cyp-pe-neto-c1').textContent).toMatch(/116\.375/);
        expect(screen.getByTestId('cyp-pe-neto-c2').textContent).toMatch(/110\.250/);
    });

    it('si el pago queda pero no se pudo anotar quién lo recibió, lo avisa', async () => {
        m.cargarCobrosAbiertos.mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any).mockResolvedValue(NETOS());
        m.registrarPagoFamilia.mockResolvedValue({ data: {}, total: 226_625, constanciaFallo: true } as any);
        montar();
        await abrir();
        llenarQuien('Ana');
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(screen.getByTestId('cyp-pe-constancia')).toBeTruthy();
    });

    it('una atleta sin cobro abierto o que no es menor se lista como «no se puede pagar desde aquí»', async () => {
        m.cargarCobrosAbiertos.mockResolvedValue([cobro('p1', 'c1', 'Manuela Alfonso')] as any);
        montar({ skipped: [OMITIDAS[0], OMITIDAS[1], omitida('a1', 'Adulta Pérez', 'adult')] as any });
        await abrir();
        const aviso = screen.getByTestId('cyp-pe-no-pagables').textContent ?? '';
        expect(aviso).toMatch(/Valeria Alfonso/);
        expect(aviso).toMatch(/Adulta Pérez/);
        expect(screen.queryByTestId('cyp-pe-linea-c2')).toBeNull();
    });

    it('sin ningún cobro abierto no hay nada que pagar', async () => {
        m.cargarCobrosAbiertos.mockResolvedValue([]);
        montar();
        fireEvent.click(screen.getByTestId('cyp-pagar-existentes-abrir'));
        await screen.findByTestId('cyp-pagar-existentes-vacio');
        expect(screen.queryByTestId('cyp-pe-registrar')).toBeNull();
    });
});

describe('<PagarExistentesPanel /> C2 — todo se valida ANTES de aplicar ningún descuento', () => {
    it('un cobro «partial» o con abono queda fuera con aviso y no entra en el pago', async () => {
        m.cargarCobrosAbiertos.mockResolvedValue([
            cobro('p1', 'c1', 'Manuela Alfonso'),
            cobro('p2', 'c2', 'Valeria Alfonso', 122_500, { status: 'partial', amount_paid: 20_000 }),
        ] as any);
        montar();
        await abrir();
        expect(screen.queryByTestId('cyp-pe-linea-c2')).toBeNull();
        const ex = screen.getByTestId('cyp-pe-excluidos').textContent ?? '';
        expect(ex).toMatch(/Valeria Alfonso/);
        expect(ex).toMatch(/abono.*Un atleta/);
        expect(screen.getByTestId('cyp-pe-suma').textContent).toMatch(/116\.375/);
    });

    it('más de 12 cobros: avisa el máximo y no aplica ningún descuento', async () => {
        const hijas = Array.from({ length: 13 }, (_, i) => `h${i}`);
        m.cargarCobrosAbiertos.mockResolvedValue(hijas.map((h, i) => cobro(`q${i}`, h, `Atleta ${i}`)) as any);
        m.cotizarHermanos.mockResolvedValue(Object.fromEntries(hijas.map((h) => [h, 5])));
        m.cargarInfoFamilia.mockResolvedValue({ parentPorChild: Object.fromEntries(hijas.map((h) => [h, 'par'])), grupoPorChild: {} });
        montar({ skipped: hijas.map((h, i) => omitida(h, `Atleta ${i}`)) as any });
        fireEvent.click(screen.getByTestId('cyp-pagar-existentes-abrir'));
        await screen.findByTestId('cyp-pe-linea-h0');
        llenarQuien('Ana');
        expect(screen.getByTestId('cyp-pe-problema').textContent).toMatch(/máximo por pago es 12/);
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true);
        registrar();
        expect(m.aplicarDescuentos).not.toHaveBeenCalled();
        // Desmarcando una queda en 12 y se puede.
        fireEvent.click(screen.getByTestId('cyp-pe-elegir-h12'));
        await waitFor(() => expect(screen.queryByTestId('cyp-pe-problema')).toBeNull());
    });

    it('atletas de familias distintas: bloquea, no aplica descuentos y se arregla desmarcando a la que no es hermana', async () => {
        m.cargarInfoFamilia.mockResolvedValue({ parentPorChild: { c1: 'par', c2: 'otro' }, grupoPorChild: {} });
        m.cargarCobrosAbiertos.mockResolvedValue([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any);
        montar();
        await abrir();
        llenarQuien('Ana');
        expect(screen.getByTestId('cyp-pe-problema').textContent).toMatch(/misma familia/);
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true);
        registrar();
        expect(m.aplicarDescuentos).not.toHaveBeenCalled();
        expect(m.registrarPagoFamilia).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('cyp-pe-elegir-c2'));
        await waitFor(() => expect(screen.queryByTestId('cyp-pe-problema')).toBeNull());
        expect(screen.getByTestId('cyp-pe-suma').textContent).toMatch(/116\.375/);
    });

    it('si no se pudo comprobar la familia, con 2 atletas no deja pagar', async () => {
        m.cargarInfoFamilia.mockRejectedValue(new Error('sin red'));
        montar();
        await abrir();
        llenarQuien('Ana');
        expect(screen.getByTestId('cyp-pe-problema').textContent).toMatch(/comprobar/);
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true);
    });

    it('las casillas eligen cuáles atletas se pagan: solo la marcada recibe descuento y pago', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue([conDescuento('p1', 'c1', 'Manuela Alfonso', 116_375, 6_125), cobro('p2', 'c2', 'Valeria Alfonso')] as any);
        montar();
        await abrir();
        fireEvent.click(screen.getByTestId('cyp-pe-elegir-c2'));
        llenarQuien('Ana');
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos.mock.calls[0][0].map((l: any) => l.charge.id)).toEqual(['p1']);
        expect(m.registrarPagoFamilia).toHaveBeenCalledWith(expect.objectContaining({ paymentIds: ['p1'], recibido: 116_375 }));
    });
});

describe('<PagarExistentesPanel /> I1 — solo mensualidades de un mes conocido', () => {
    it('sin mes (period null) avisa y no ofrece pagar', async () => {
        m.cargarCobrosAbiertos.mockRejectedValue(new Error('No sabemos de qué mes es esta mensualidad, así que no se puede pagar desde aquí.'));
        montar({ period: null });
        fireEvent.click(screen.getByTestId('cyp-pagar-existentes-abrir'));
        const err = await screen.findByTestId('cyp-pe-load-error');
        expect(err.textContent).toMatch(/de qué mes/);
        expect(screen.queryByTestId('cyp-pe-registrar')).toBeNull();
    });

    it('un torneo con periodo no se lista para pagar', async () => {
        m.cargarCobrosAbiertos.mockResolvedValue([
            cobro('p1', 'c1', 'Manuela Alfonso'),
            cobro('p2', 'c2', 'Valeria Alfonso', 80_000, { payment_category: 'torneo' }),
        ] as any);
        montar();
        await abrir();
        expect(screen.queryByTestId('cyp-pe-linea-c2')).toBeNull();
        expect(screen.getByTestId('cyp-pe-excluidos').textContent).toMatch(/no es una mensualidad/);
    });
});

describe('<PagarExistentesPanel /> I2 — recargo por mora', () => {
    const conMora = () => [cobro('p1', 'c1', 'Manuela Alfonso', 125_000, { late_fee_amount: 2_500 })] as any;

    it('muestra el recargo en una línea aparte; el valor es sin recargo y el neto lo incluye', async () => {
        m.cotizarHermanos.mockResolvedValue({ c1: 0 });
        m.cargarCobrosAbiertos.mockResolvedValue(conMora());
        montar({ skipped: [OMITIDAS[0]] as any });
        await abrir();
        expect(screen.getByTestId('cyp-pe-recargo-c1').textContent).toMatch(/2\.500/);
        expect(screen.getByTestId('cyp-pe-saldo-c1').textContent).toMatch(/122\.500/);
        expect(screen.getByTestId('cyp-pe-neto-c1').textContent).toMatch(/125\.000/);
    });

    it('«Condonar recargo» (apagada por defecto) baja el neto y viaja al descuento', async () => {
        m.cotizarHermanos.mockResolvedValue({ c1: 0 });
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce(conMora())
            .mockResolvedValue([cobro('p1', 'c1', 'Manuela Alfonso', 122_500)] as any);
        montar({ skipped: [OMITIDAS[0]] as any });
        await abrir();
        const check = screen.getByTestId('cyp-pe-condonar-c1');
        expect(check.getAttribute('aria-checked') ?? check.getAttribute('data-state')).toMatch(/false|unchecked/);
        fireEvent.click(check);
        expect(screen.getByTestId('cyp-pe-neto-c1').textContent).toMatch(/122\.500/);
        llenarQuien('Ana');
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos.mock.calls[0][0][0]).toMatchObject({ condonaRecargo: true, recargo: 2_500 });
        expect(m.registrarPagoFamilia).toHaveBeenCalledWith(expect.objectContaining({ recibido: 122_500 }));
    });

    it('sin condonar y sin descuento no se llama al descuento y se cobra el recargo', async () => {
        m.cotizarHermanos.mockResolvedValue({ c1: 0 });
        m.cargarCobrosAbiertos.mockResolvedValue(conMora());
        montar({ skipped: [OMITIDAS[0]] as any });
        await abrir();
        llenarQuien('Ana');
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos).not.toHaveBeenCalled();
        expect(m.registrarPagoFamilia).toHaveBeenCalledWith(expect.objectContaining({ recibido: 125_000 }));
    });
});

describe('<PagarExistentesPanel /> I6 — se recarga después del descuento y se compara la suma', () => {
    it('si la suma cambió, NO paga: muestra la suma final y pide confirmar de nuevo; luego paga la recargada', async () => {
        // El saldo a favor de la familia se consumió al aplicar el descuento: Valeria queda en 100.000.
        const cambiados = [conDescuento('p1', 'c1', 'Manuela Alfonso', 116_375, 6_125), conDescuento('p2', 'c2', 'Valeria Alfonso', 100_000, 12_250)] as any;
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(cambiados);
        montar();
        await abrir();
        llenarQuien('Ana');
        registrar();
        const aviso = await screen.findByTestId('cyp-pe-aviso');
        expect(aviso.textContent).toMatch(/216\.375/);
        expect(aviso.textContent).toMatch(/226\.625/);
        expect(m.registrarPagoFamilia).not.toHaveBeenCalled();
        expect((screen.getByTestId('cyp-pe-recibido') as HTMLInputElement).value).toBe('216375');

        await waitFor(() => expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(false));
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos).toHaveBeenCalledTimes(1);
        expect(m.registrarPagoFamilia).toHaveBeenCalledWith(expect.objectContaining({ recibido: 216_375, paymentIds: ['p1', 'p2'] }));
    });

    it('si el operador subió el monto recibido, se respeta (≥ suma)', async () => {
        m.cargarCobrosAbiertos.mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any).mockResolvedValue(NETOS());
        montar();
        await abrir();
        llenarQuien('Ana');
        fireEvent.change(screen.getByTestId('cyp-pe-recibido'), { target: { value: '230000' } });
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.registrarPagoFamilia).toHaveBeenCalledWith(expect.objectContaining({ recibido: 230_000 }));
    });

    it('si un cobro cambió mientras tanto (ya no se puede pagar), aborta sin pagar', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue([conDescuento('p1', 'c1', 'Manuela Alfonso', 116_375, 6_125)] as any);
        montar();
        await abrir();
        llenarQuien('Ana');
        registrar();
        const err = await screen.findByTestId('cyp-pe-error');
        expect(err.textContent).toMatch(/cambiaron/);
        expect(m.registrarPagoFamilia).not.toHaveBeenCalled();
    });
});

describe('<PagarExistentesPanel /> menores', () => {
    it('si no se pudo leer el descuento previo, no aplica % hasta que se confirme', async () => {
        m.cargarCobrosAbiertos.mockResolvedValue([
            cobro('p1', 'c1', 'Manuela Alfonso', 122_500, { descuento_no_verificado: true }),
            cobro('p2', 'c2', 'Valeria Alfonso'),
        ] as any);
        montar();
        await abrir();
        expect(screen.getByTestId('cyp-pe-sinverificar-c1')).toBeTruthy();
        expect((screen.getByTestId('cyp-pe-pct-c1') as HTMLInputElement).disabled).toBe(true);
        expect(screen.getByTestId('cyp-pe-neto-c1').textContent).toMatch(/122\.500/); // sin descuento
        fireEvent.click(screen.getByTestId('cyp-pe-confirma-c1'));
        expect((screen.getByTestId('cyp-pe-pct-c1') as HTMLInputElement).disabled).toBe(false);
        expect(screen.getByTestId('cyp-pe-neto-c1').textContent).toMatch(/116\.375/);
    });

    it('doble clic en «Registrar pago»: el descuento y el pago se hacen UNA sola vez', async () => {
        m.cargarCobrosAbiertos.mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any).mockResolvedValue(NETOS());
        montar();
        await abrir();
        llenarQuien('Ana');
        const boton = screen.getByTestId('cyp-pe-registrar');
        fireEvent.click(boton);
        fireEvent.click(boton);
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos).toHaveBeenCalledTimes(1);
        expect(m.registrarPagoFamilia).toHaveBeenCalledTimes(1);
    });
});

describe('<PagarExistentesPanel /> soporte de la transferencia', () => {
    const cobrosYNetos = () => m.cargarCobrosAbiertos
        .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
        .mockResolvedValue(NETOS());
    const aTransferencia = () => fireEvent.click(screen.getByRole('radio', { name: /Transferencia/ }));
    const aEfectivo = () => fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }));
    const subirSoporte = () => fireEvent.click(screen.getByRole('button', { name: 'Subir soporte' }));

    it('el bloque «Soporte de la transferencia (opcional)» aparece solo con Transferencia', async () => {
        cobrosYNetos();
        montar();
        await abrir();
        expect(screen.queryByTestId('cyp-pe-soporte')).toBeNull(); // efectivo por defecto
        aTransferencia();
        expect(screen.getByTestId('cyp-pe-soporte').textContent).toMatch(/Soporte de la transferencia/);
        expect(screen.getByTestId('cyp-pe-soporte').textContent).toMatch(/opcional/);
        const up = screen.getByTestId('mock-fileupload');
        expect(up.getAttribute('data-bucket')).toBe('payment-receipts');
        expect(up.getAttribute('data-date-mode')).toBe('any'); // el soporte llegó por WhatsApp días antes
        expect(up.getAttribute('data-expected')).toBe('226625'); // la suma neta a pagar
        aEfectivo();
        expect(screen.queryByTestId('cyp-pe-soporte')).toBeNull();
    });

    it('con soporte adjunto «¿Quién lo recibió?» deja de ser obligatorio; sin soporte sigue siéndolo', async () => {
        cobrosYNetos();
        montar();
        await abrir();
        aTransferencia();
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByTestId('cyp-pe-problema').textContent).toMatch(/recib/i);
        subirSoporte();
        await screen.findByTestId('cyp-pe-soporte-adjunto');
        await waitFor(() => expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(false));
        expect(screen.queryByTestId('cyp-pe-problema')).toBeNull();
        expect(screen.getByLabelText(/¿Quién lo recibió\?/).closest('div')?.textContent).toMatch(/opcional con soporte/);
        // Quitar el soporte vuelve a exigirlo.
        fireEvent.click(screen.getByTestId('cyp-pe-soporte-quitar'));
        await waitFor(() => expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(true));
        expect(screen.getByTestId('cyp-pe-problema')).toBeTruthy();
    });

    it('receiptUrl y receiptFields llegan a registrarPagoFamilia; el éxito dice «Pago registrado con soporte»', async () => {
        cobrosYNetos();
        const { onDone } = montar();
        await abrir();
        aTransferencia();
        subirSoporte();
        await screen.findByTestId('cyp-pe-soporte-adjunto');
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.registrarPagoFamilia).toHaveBeenCalledTimes(1);
        const args = m.registrarPagoFamilia.mock.calls[0][0] as any;
        expect(args.method).toBe('transfer');
        expect(args.receiptUrl).toBe('https://x/soporte.png');
        expect(args.receiptFields).toEqual(expect.objectContaining({
            ocr_amount: 230_000, ocr_reference: '1915', ocr_bank: 'Bancolombia', receipt_verdict: 'amarillo',
        }));
        expect(args.recibido).toBe(226_625); // «Usar monto» no se tocó: se paga la suma, no lo que leyó el OCR
        expect(args.recibidoPor).toBe('');
        const ok = screen.getByTestId('cyp-pagar-existentes-ok').textContent ?? '';
        expect(ok).toMatch(/Pago registrado con soporte/);
        expect(screen.queryByTestId('cyp-pe-sin-comprobante')).toBeNull();
        expect(onDone).not.toHaveBeenCalled(); // la confirmación se queda a la vista; se avisa al cerrarla
        fireEvent.click(screen.getByTestId('cyp-pe-listo'));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('muestra los avisos del veredicto y las sugerencias del OCR (monto y fecha) sin bloquear', async () => {
        cobrosYNetos();
        montar();
        await abrir();
        aTransferencia();
        subirSoporte();
        await screen.findByTestId('cyp-pe-soporte-adjunto');
        expect(screen.getByTestId('cyp-pe-veredicto').textContent).toMatch(/El destino no coincide/);
        expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(false); // informativo
        fireEvent.click(screen.getByTestId('cyp-pe-usar-monto'));
        expect((screen.getByTestId('cyp-pe-recibido') as HTMLInputElement).value).toBe('230000');
        fireEvent.click(screen.getByTestId('cyp-pe-usar-fecha'));
        expect((screen.getByLabelText('Fecha del pago') as HTMLInputElement).value).toBe('2026-11-09');
        expect(screen.queryByTestId('cyp-pe-usar-fecha')).toBeNull(); // ya coincide
    });

    it('cambiar a Efectivo descarta el soporte: no viaja y, al volver a Transferencia, se pide de nuevo', async () => {
        cobrosYNetos();
        montar();
        await abrir();
        aTransferencia();
        subirSoporte();
        await screen.findByTestId('cyp-pe-soporte-adjunto');
        aEfectivo();
        aTransferencia();
        expect(screen.queryByTestId('cyp-pe-soporte-adjunto')).toBeNull();
        expect(screen.getByTestId('mock-fileupload')).toBeTruthy();
        // Y en efectivo el pago sale sin soporte aunque se haya subido uno antes.
        subirSoporte();
        await screen.findByTestId('cyp-pe-soporte-adjunto');
        aEfectivo();
        llenarQuien();
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        const args = m.registrarPagoFamilia.mock.calls[0][0] as any;
        expect(args.method).toBe('cash');
        expect(args.receiptUrl).toBeUndefined();
        expect(args.receiptFields).toBeUndefined();
        expect(screen.getByTestId('cyp-pagar-existentes-ok').textContent).not.toMatch(/con soporte/);
    });

    it('soporte duplicado (23505): lo dice, NO vuelve a aplicar el descuento al reintentar y el reintento sin ese soporte funciona', async () => {
        cobrosYNetos();
        m.registrarPagoFamilia
            .mockRejectedValueOnce({ code: '23505', message: 'duplicate key value violates unique constraint "payments_ocr_reference_uidx"' })
            .mockResolvedValueOnce(undefined as any);
        const { onDone } = montar();
        await abrir();
        aTransferencia();
        subirSoporte();
        await screen.findByTestId('cyp-pe-soporte-adjunto');
        registrar();
        const err = await screen.findByTestId('cyp-pe-error');
        expect(err.textContent).toMatch(/Este soporte ya está vinculado a otro pago de la escuela/);
        expect(err.textContent).toMatch(/Validación de Cobros/);
        expect(err.textContent).toMatch(/descuento YA quedó aplicado/i);
        expect(onDone).not.toHaveBeenCalled();
        expect(m.aplicarDescuentos).toHaveBeenCalledTimes(1);

        // La admin quita ese soporte, anota quién recibió y reintenta solo el pago.
        fireEvent.click(screen.getByTestId('cyp-pe-soporte-quitar'));
        llenarQuien('Ana');
        await waitFor(() => expect((screen.getByTestId('cyp-pe-registrar') as HTMLButtonElement).disabled).toBe(false));
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(m.aplicarDescuentos).toHaveBeenCalledTimes(1); // el descuento no se repite
        expect(m.registrarPagoFamilia).toHaveBeenCalledTimes(2);
        expect((m.registrarPagoFamilia.mock.calls[1][0] as any).receiptUrl).toBeUndefined();
    });
});

describe('<PagarExistentesPanel /> la confirmación «Pago registrado» no se cierra sola', () => {
    it('tras registrar, onDone NO se ha llamado y la pantalla de éxito está visible; «Listo» lo llama exactamente una vez', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(NETOS());
        const { onDone } = montar();
        await abrir();
        llenarQuien();
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        // Aunque pase el tiempo, sigue visible y el padre (que cerraría todo el modal) no ha sido avisado.
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.getByTestId('cyp-pagar-existentes-ok')).toBeTruthy();
        expect(onDone).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('cyp-pe-listo'));
        expect(onDone).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByTestId('cyp-pagar-existentes-ok')).toBeNull());
        expect(onDone).toHaveBeenCalledTimes(1); // el desmontaje no lo repite
    });

    it('si el diálogo se cierra con la X / Esc estando el éxito a la vista, también avisa una sola vez', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(NETOS());
        const { onDone } = montar();
        await abrir();
        llenarQuien();
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(onDone).not.toHaveBeenCalled();
        fireEvent.keyDown(screen.getByTestId('cyp-pagar-existentes-dialog'), { key: 'Escape', code: 'Escape' });
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    });

    it('si el padre desmonta el diálogo con el éxito a la vista, igual avisa una sola vez', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(NETOS());
        const onDone = vi.fn();
        const { unmount } = render(<PagarExistentesPanel schoolId="s1" skipped={OMITIDAS as any} period={NOV} onDone={onDone} />);
        await abrir();
        llenarQuien();
        registrar();
        await screen.findByTestId('cyp-pagar-existentes-ok');
        expect(onDone).not.toHaveBeenCalled();
        unmount();
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('si el pago NO se registró, cerrar el diálogo no avisa nada', async () => {
        m.cargarCobrosAbiertos
            .mockResolvedValueOnce([cobro('p1', 'c1', 'Manuela Alfonso'), cobro('p2', 'c2', 'Valeria Alfonso')] as any)
            .mockResolvedValue(NETOS());
        m.registrarPagoFamilia.mockRejectedValue(new Error('falló la red'));
        const { onDone } = montar();
        await abrir();
        llenarQuien();
        registrar();
        await screen.findByTestId('cyp-pe-error');
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByTestId('cyp-pe-error')).toBeNull());
        expect(onDone).not.toHaveBeenCalled();
    });
});
