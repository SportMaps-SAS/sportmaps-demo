import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const saveProvider = vi.fn();
vi.mock('@/lib/api/invoicing', async (orig) => {
  const real = await orig<typeof import('@/lib/api/invoicing')>();
  return { ...real, invoicingApi: { ...real.invoicingApi, saveProvider: (...a: unknown[]) => saveProvider(...a) } };
});

import { AsistenteActivarFactura } from './AsistenteActivarFactura';

const SECRETO = 'SUPER-SECRETO-123';
const espias: ReturnType<typeof vi.spyOn>[] = [];

function montar(props: Partial<React.ComponentProps<typeof AsistenteActivarFactura>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AsistenteActivarFactura ownerType="school" ownerId="s1" supported={['factus']} {...props} />
    </QueryClientProvider>,
  );
}
const escribir = (etiqueta: RegExp | string, valor: string) =>
  fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } });
const siguiente = () => fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));

function llegarAlPaso4() {
  siguiente(); // facturador -> claves
  escribir('Client ID', 'cid'); escribir('Client Secret', SECRETO); escribir('Usuario', 'u@x.co'); escribir('Contraseña', 'clave-pw');
  siguiente();
  escribir(/Consecutivo de tus facturas/, '8');
  siguiente();
}

beforeEach(() => {
  saveProvider.mockReset();
  saveProvider.mockResolvedValue({ provider: {} });
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) espias.push(vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => { espias.splice(0).forEach((s) => s.mockRestore()); });

describe('AsistenteActivarFactura', () => {
  it('empieza en el paso 1 de 5 y avanza/retrocede', () => {
    montar();
    expect(screen.getByText('Paso 1 de 5')).toBeInTheDocument();
    siguiente();
    expect(screen.getByText('Paso 2 de 5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(screen.getByText('Paso 1 de 5')).toBeInTheDocument();
  });

  it('no avanza con claves incompletas y muestra el error', () => {
    montar();
    siguiente();
    escribir('Client ID', 'cid');
    siguiente();
    expect(screen.getByText('Paso 2 de 5')).toBeInTheDocument();
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
  });

  it('rechaza rangos que no son enteros > 0', () => {
    montar();
    siguiente();
    escribir('Client ID', 'a'); escribir('Client Secret', 'b'); escribir('Usuario', 'c'); escribir('Contraseña', 'd');
    siguiente();
    escribir(/Consecutivo de tus facturas/, '0');
    siguiente();
    expect(screen.getByText('Paso 3 de 5')).toBeInTheDocument();
    expect(screen.getByText(/entero mayor que 0/)).toBeInTheDocument();
  });

  it('no envía nada hasta el último paso y entonces guarda en modo pruebas', async () => {
    const onTerminado = vi.fn();
    montar({ onTerminado });
    llegarAlPaso4();
    expect(saveProvider).not.toHaveBeenCalled();
    siguiente(); // empresa -> prueba
    expect(screen.getByText('Paso 5 de 5')).toBeInTheDocument();
    expect(saveProvider).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Guardar y empezar en modo pruebas/ }));
    await waitFor(() => expect(saveProvider).toHaveBeenCalledTimes(1));
    const [tipo, id, body] = saveProvider.mock.calls[0];
    expect([tipo, id]).toEqual(['school', 's1']);
    expect(body.sandbox).toBe(true);
    expect(body.config.numbering_range_id).toBe(8);
    expect(body.credentials.client_secret).toBe(SECRETO);
    await waitFor(() => expect(onTerminado).toHaveBeenCalled());
    expect(await screen.findByText(/en modo pruebas/)).toBeInTheDocument();
  });

  it('el paso de prueba no muestra las claves', () => {
    montar();
    llegarAlPaso4();
    siguiente();
    expect(document.body.textContent).not.toContain(SECRETO);
    expect(document.body.textContent).not.toContain('clave-pw');
  });

  it('si guardar falla, muestra un mensaje genérico sin el secreto y no loguea nada', async () => {
    saveProvider.mockRejectedValue(Object.assign(new Error(`falló con ${SECRETO}`), { status: 500 }));
    montar();
    llegarAlPaso4();
    siguiente();
    fireEvent.click(screen.getByRole('button', { name: /Guardar y empezar/ }));
    expect(await screen.findByText(/No se pudo guardar/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(SECRETO);
    for (const e of espias) for (const call of e.mock.calls) expect(JSON.stringify(call)).not.toContain(SECRETO);
  });

  it('con un facturador existente, las claves en blanco se permiten y no se mandan', async () => {
    const existente = { id: 'p', provider: 'factus', config: { numbering_range_id: 8 }, sandbox: true, is_default: true, enabled: true, created_at: '', updated_at: '' };
    montar({ existente });
    siguiente(); siguiente(); // claves vacías pasan
    expect(screen.getByText('Paso 3 de 5')).toBeInTheDocument();
    siguiente(); siguiente();
    fireEvent.click(screen.getByRole('button', { name: /Guardar y empezar/ }));
    await waitFor(() => expect(saveProvider).toHaveBeenCalled());
    expect(saveProvider.mock.calls[0][2].credentials).toEqual({});
  });

  it('los botones principales tienen altura táctil', () => {
    montar();
    expect(screen.getByRole('button', { name: 'Siguiente' }).className).toContain('h-touch');
  });
});
