/**
 * Efipay — sandbox (fase E0 de docs/specs/pasarela-efipay.md). No toca la base.
 *
 * Usa SOLO el token de PRUEBA (se genera en https://sag.efipay.co/documentacion/api-key,
 * pestaña de pruebas; se muestra una sola vez). El host es el mismo de produccion:
 * lo que decide el ambiente es el token, asi que NO pongas aca el de produccion.
 *
 *   cd bff
 *   # en bff/.env:  EFIPAY_SANDBOX_TOKEN=...   (y opcional EFIPAY_SANDBOX_OFFICE=<id de sucursal>)
 *   npx tsx scripts/efipay-sandbox.ts sucursales
 *   npx tsx scripts/efipay-sandbox.ts cobro --monto 20000 [--office 1] [--webhook https://<bff-publico>/api/v1/webhooks/efipay/sandbox]
 *   npx tsx scripts/efipay-sandbox.ts estado <payment_id>
 *
 * `cobro` imprime la URL del checkout: se abre en el navegador y se paga con una
 * tarjeta de prueba (docs.efipay.co/sandbox.html), p. ej. Visa 4485 9021 7887 7927,
 * CVV 963, cualquier fecha futura. PSE aprueba al instante en pruebas.
 */
import 'dotenv/config';
import {
    consultarEstadoCobro, crearCobroRedirect, listarSucursales, type EfipayFetch,
} from '../src/services/efipay.service';

function arg(nombre: string): string | undefined {
    const i = process.argv.indexOf(nombre);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Forma de la respuesta (solo nombres de campos), para cerrar los [VERIFICAR] del spec. */
function forma(o: any, prof = 0): any {
    if (Array.isArray(o)) return o.length ? [forma(o[0], prof + 1)] : [];
    if (o && typeof o === 'object') {
        if (prof >= 3) return '{…}';
        return Object.fromEntries(Object.keys(o).sort().map((k) => [k, forma(o[k], prof + 1)]));
    }
    return o === null ? 'null' : typeof o;
}

async function main() {
    const token = process.env.EFIPAY_SANDBOX_TOKEN;
    if (!token) throw new Error('Falta EFIPAY_SANDBOX_TOKEN (token de PRUEBA) en bff/.env');

    let ultima: any = null;
    const fetchImpl: EfipayFetch = async (url, init) => {
        const res = await fetch(url, { ...init, signal: AbortSignal.timeout(50_000) });
        const txt = await res.text();
        try { ultima = JSON.parse(txt); } catch { ultima = null; }
        return { ok: res.ok, status: res.status, json: async () => ultima, text: async () => txt };
    };
    const opts = { token, fetchImpl };
    const cmd = process.argv[2];

    if (cmd === 'sucursales') {
        const r = await listarSucursales(opts);
        if (!r.ok) throw new Error(r.error);
        console.table(r.data);
        return;
    }

    if (cmd === 'cobro') {
        const monto = Number(arg('--monto') ?? 20000);
        let office = Number(arg('--office') ?? process.env.EFIPAY_SANDBOX_OFFICE);
        if (!Number.isFinite(office) || office <= 0) {
            const s = await listarSucursales(opts);
            if (!s.ok) throw new Error(`No pude listar sucursales: ${s.error}`);
            const elegida = s.data.find((o) => o.main && o.active) ?? s.data.find((o) => o.active);
            if (!elegida) throw new Error('El comercio no tiene sucursales activas');
            office = elegida.id;
            console.log(`Sucursal: ${elegida.id} (${elegida.name})`);
        }
        const ref = `SBX-${Date.now()}`;
        const webhook = arg('--webhook');
        const r = await crearCobroRedirect(opts, {
            office, amountCop: monto, description: 'SportMaps prueba de integracion', references: [ref],
            idempotent: true, resultUrls: webhook ? { webhook } : undefined,
        });
        if (!r.ok) throw new Error(r.error);
        console.log(`Referencia:  ${ref}\npayment_id:  ${r.data.paymentId}\nCheckout:    ${r.data.url}`);
        console.log(webhook ? `Webhook:     ${webhook}` : 'Sin webhook (pasa --webhook para recibir el evento).');
        return;
    }

    if (cmd === 'estado') {
        const id = process.argv[3];
        if (!id) throw new Error('Uso: estado <payment_id>');
        const r = await consultarEstadoCobro(opts, id);
        if (!r.ok) throw new Error(r.error);
        console.log('Normalizado:', r.data);
        console.log('Forma de la respuesta:', JSON.stringify(forma(ultima), null, 2));
        return;
    }

    throw new Error('Comando: sucursales | cobro | estado <payment_id>');
}

main().catch((e) => { console.error(`✗ ${e?.message ?? e}`); process.exit(1); });
