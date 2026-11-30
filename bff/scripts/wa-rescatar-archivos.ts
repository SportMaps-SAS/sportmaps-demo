/**
 * Rescata de Meta los ARCHIVOS (imágenes y documentos) que llegaron por WhatsApp
 * y quedaron en la cola SIN guardarse en el bucket (storage_path NULL): las filas
 * que el worker cerró como `bot_apagado`, `contacto_no_atendido`, etc. sin bajar
 * el archivo (incidente 2026-11-27). Meta borra los archivos a los pocos días, así
 * que esto solo PRESERVA la evidencia.
 *
 * QUÉ HACE (y nada más):
 *   1. Lee las filas con media_id y sin storage_path.
 *   2. Baja el archivo de Meta (misma función que el worker: downloadMedia).
 *   3. Con --aplicar: lo sube al bucket `payment-receipts` en la MISMA ruta del
 *      worker (`{school}/whatsapp/{fila}.{ext}`) SIN sobrescribir, y escribe
 *      `storage_path` y `media_mime_type` en la fila SOLO si seguía NULL.
 *
 * QUÉ NO HACE: no cambia status ni error_message de la fila, no lee con OCR, no
 * aplica nada a ningún cobro, no crea cobros, no le escribe a nadie.
 *
 *   cd bff
 *   npx tsx scripts/wa-rescatar-archivos.ts --desde 2026-10-28                 # simulación (baja a memoria, no escribe)
 *   npx tsx scripts/wa-rescatar-archivos.ts --desde 2026-10-28 --aplicar       # guarda
 *   opcionales: --escuela <school_id> (repetible) · --salida <archivo.csv>
 *               --estado <status> (repetible; por defecto ignored y failed: las filas que el worker ya cerró)
 *               --incluir-personales (por defecto se SALTAN los contactos marcados `personal`)
 *
 * (M-14, 2026-11-27)
 *   · El CSV (teléfonos y pies: datos personales) va por defecto al directorio TEMPORAL del sistema, nunca al repo.
 *   · Por defecto solo filas cerradas (`ignored`, `failed`): no se escribe `storage_path` en una fila que el worker
 *     esté procesando (`pending` / `processing`).
 *   · Los contactos marcados `personal` (WhatsApp de la dueña, Ley 1581) se saltan salvo `--incluir-personales`.
 *   · Pagina de a 500 filas (antes un `limit(2000)` que cortaba en silencio).
 *
 * Deja un CSV con cada fila: id, escuela, teléfono, fecha, tipo, estado, motivo,
 * pie, resultado, mime, bytes, sha256 y ruta — para cuadrar cuentas.
 */

import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { supabase } from '../src/config/supabase';
import { downloadMedia, type WhatsAppIntegration } from '../src/services/whatsapp.service';

const BUCKET = 'payment-receipts';

function args(nombre: string): string[] {
    const out: string[] = [];
    process.argv.forEach((a, i) => { if (a === nombre && process.argv[i + 1]) out.push(process.argv[i + 1]); });
    return out;
}

const ESCUELAS = args('--escuela');
const DESDE = args('--desde')[0] ?? null;
const SALIDA = args('--salida')[0]
    ?? path.join(os.tmpdir(), `rescate-archivos-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`);
const APLICAR = process.argv.includes('--aplicar');
const ESTADOS = args('--estado').length ? args('--estado') : ['ignored', 'failed'];
const INCLUIR_PERSONALES = process.argv.includes('--incluir-personales');
const PAGINA = 500;

const csv = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
    if (!DESDE || !/^\d{4}-\d{2}-\d{2}$/.test(DESDE)) {
        console.error('Falta --desde YYYY-MM-DD');
        process.exit(1);
    }
    for (const e of ESCUELAS) {
        if (!/^[0-9a-f-]{36}$/i.test(e)) { console.error(`--escuela inválida: ${e}`); process.exit(1); }
    }
    for (const e of ESTADOS) {
        if (!/^[a-z_]+$/.test(e)) { console.error(`--estado inválido: ${e}`); process.exit(1); }
    }
    console.log(APLICAR
        ? '>>> MODO APLICAR: guarda archivos y storage_path. NO cambia estados, NO aplica cobros, NO escribe a nadie.'
        : '>>> SIMULACIÓN: baja a memoria y no escribe nada. Para guardar, agregar --aplicar.');

    const todas: any[] = [];
    for (let desde = 0; ; desde += PAGINA) {
        let q = supabase.from('whatsapp_inbound_queue')
            .select('id, integration_id, school_id, wa_phone_number, wa_timestamp, message_type, media_id, media_mime_type, '
                + 'media_caption, storage_path, status, error_message, result_type, created_at')
            .not('media_id', 'is', null)
            .is('storage_path', null)
            .in('message_type', ['image', 'document'])
            .in('status', ESTADOS)
            .gte('created_at', `${DESDE}T00:00:00-05:00`)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(desde, desde + PAGINA - 1);
        if (ESCUELAS.length) q = q.in('school_id', ESCUELAS);
        const { data: filas, error } = await q;
        if (error) throw new Error(`no se pudo leer la cola: ${error.message}`);
        const pagina = (filas ?? []) as any[];
        todas.push(...pagina);
        if (pagina.length < PAGINA) break;
    }

    // Contactos marcados `personal` (por integración + teléfono): se saltan salvo --incluir-personales.
    const personales = new Set<string>();
    if (!INCLUIR_PERSONALES && todas.length) {
        const integs = [...new Set(todas.map((f) => f.integration_id))];
        for (const integ of integs) {
            const { data } = await supabase.from('whatsapp_conversations')
                .select('contact_wa_id, contact_kind, tambien_familia').eq('integration_id', integ).eq('contact_kind', 'personal');
            for (const c of (data ?? []) as any[]) if (c.tambien_familia !== true) personales.add(`${integ}|${c.contact_wa_id}`);
        }
    }
    const lista = todas.filter((f) => !personales.has(`${f.integration_id}|${f.wa_phone_number}`));
    console.log(`Filas sin archivo guardado: ${todas.length} (estados: ${ESTADOS.join(', ')})`
        + `${INCLUIR_PERSONALES ? '' : ` · saltadas por contacto personal: ${todas.length - lista.length}`}`);

    const integraciones = new Map<string, WhatsAppIntegration | null>();
    const integracion = async (id: string) => {
        if (!integraciones.has(id)) {
            const { data } = await supabase.from('school_whatsapp_integrations')
                .select('id, school_id, phone_number_id, waba_id, display_phone_number, access_token_encrypted, verify_token, status')
                .eq('id', id).maybeSingle();
            integraciones.set(id, (data as WhatsAppIntegration | null) ?? null);
        }
        return integraciones.get(id) ?? null;
    };
    const { data: escuelas } = await supabase.from('schools').select('id, name')
        .in('id', [...new Set(lista.map((f) => f.school_id))]);
    const nombre = new Map((escuelas ?? []).map((e: any) => [e.id, e.name]));

    const lineas = ['fila_id,escuela,telefono,fecha_whatsapp,tipo,estado,resultado_cola,motivo_cola,pie,rescate,mime,bytes,sha256,ruta_bucket'];
    const conteo: Record<string, number> = {};
    for (const f of lista) {
        let rescate = '';
        let mime = f.media_mime_type ?? '';
        let bytes: number | '' = '';
        let sha = '';
        let ruta = '';
        const wa = await integracion(f.integration_id);
        if (!wa) {
            rescate = 'sin_integracion';
        } else {
            const bajada = await downloadMedia(wa, f.media_id);
            if (!bajada.ok || !bajada.base64) {
                rescate = `meta_no_disponible: ${bajada.error ?? 'sin detalle'}`;
            } else {
                const buf = Buffer.from(bajada.base64, 'base64');
                mime = bajada.mimeType ?? mime ?? 'image/jpeg';
                bytes = buf.byteLength;
                sha = crypto.createHash('sha256').update(buf).digest('hex');
                const ext = mime === 'application/pdf' ? 'pdf' : (mime.split('/')[1] ?? 'jpg');
                ruta = `${f.school_id}/whatsapp/${f.id}.${ext}`;
                if (!APLICAR) {
                    rescate = 'disponible (simulación)';
                } else {
                    const { error: upErr } = await supabase.storage.from(BUCKET)
                        .upload(ruta, buf, { contentType: mime, upsert: false });
                    const yaExistia = upErr && /exist|duplicate|409/i.test(`${upErr.message} ${(upErr as any).statusCode ?? ''}`);
                    if (upErr && !yaExistia) {
                        rescate = `error_bucket: ${upErr.message}`;
                    } else {
                        const { data: act, error: updErr } = await supabase.from('whatsapp_inbound_queue')
                            .update({ storage_path: ruta, media_mime_type: mime })
                            .eq('id', f.id).is('storage_path', null)
                            .select('id');
                        if (updErr) rescate = `error_fila: ${updErr.message}`;
                        else if (!act || act.length === 0) rescate = 'fila_ya_tenia_archivo';
                        else rescate = yaExistia ? 'guardado (archivo ya estaba en el bucket)' : 'guardado';
                    }
                }
            }
        }
        const clave = rescate.split(':')[0];
        conteo[clave] = (conteo[clave] ?? 0) + 1;
        lineas.push([
            f.id, nombre.get(f.school_id) ?? f.school_id, f.wa_phone_number, f.wa_timestamp, f.message_type, f.status,
            f.result_type, f.error_message, f.media_caption, rescate, mime, bytes, sha, ruta,
        ].map(csv).join(','));
        console.log(`${String(f.wa_timestamp).slice(0, 16)} …${String(f.wa_phone_number).slice(-4)} ${f.message_type} → ${rescate}`);
    }
    fs.writeFileSync(SALIDA, '﻿' + lineas.join('\r\n'), 'utf8');
    console.log('\nResumen:', conteo);
    console.log(`CSV: ${SALIDA}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
