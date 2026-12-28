/**
 * Texto de la bandeja de WhatsApp en palabras de la escuela.
 *
 * El BFF guarda en `whatsapp_inbound_queue.error_message` un código adelante
 * («destino_dudoso: otro_mes: …», «bot_apagado_comprobante: …») y la bandeja /
 * «Por clasificar» mostraban ese detalle tal cual. Aquí se cambian los códigos
 * del inicio por palabras y se corta el estado interno que va después de « | ».
 * Pura; sin código conocido devuelve el texto igual (recortado).
 */

const PALABRAS: Record<string, string> = {
    bot_apagado_comprobante: 'Llegó con el asistente apagado',
    bot_apagado: 'Llegó con el asistente apagado',
    destino_dudoso: 'No cuadra con el cobro',
    otra_persona: 'Parece de otra persona',
    otro_concepto: 'Parece de otro concepto',
    concepto_mixto: 'Mezcla varios conceptos',
    otro_mes: 'Parece de otro mes',
    varios_meses: 'Cubre varios meses',
    varias_personas: 'Es de varias personas',
    remitente: 'Quién lo mandó',
    reclamo_del_cliente: 'La familia corrigió',
    monto_no_cuadra: 'El valor no cuadra',
    abono_en_revision: 'Abono por revisar',
    monto_distinto_aplicado: 'Valor distinto al cobro',
    cerrado_escuela: 'Cerrada',
};

const CODIGO_INICIAL = /^([a-z][a-z_]*[a-z])\s*:\s*/;

/** Un tramo del texto (sin « | »): códigos del inicio → palabras. */
function tramoLegible(texto: string): string {
    let s = texto.trim();
    const partes: string[] = [];
    // Cadena de códigos al inicio («destino_dudoso: otro_mes: …»).
    for (let i = 0; i < 4; i++) {
        const m = CODIGO_INICIAL.exec(s);
        if (!m || !(m[1] in PALABRAS)) break;
        partes.push(PALABRAS[m[1]]);
        s = s.slice(m[0].length);
    }
    // Un código suelto, sin detalle («varias_personas»).
    if (s in PALABRAS) {
        partes.push(PALABRAS[s]);
        s = '';
    }
    // «cerrado_escuela: resuelto_auto — el pago se aprobó …»
    s = s.replace(/^resuelto_auto\s*[—-]\s*/, '');
    // Si «No cuadra con el cobro» viene seguido de la razón concreta, sobra.
    const unicas = partes.length > 1 ? partes.filter((p) => p !== PALABRAS.destino_dudoso) : partes;
    return [unicas.join(' · '), s.trim()].filter(Boolean).join(' — ');
}

/**
 * Lo que va después de « | » es estado interno (el aviso del job), salvo en las
 * filas CERRADAS («cerrado_escuela: <cómo se cerró> | <motivo original>»): ahí
 * se muestran las dos cosas, para no perder por qué la fila estaba en la bandeja.
 */
export function detalleLegible(texto: string | null | undefined): string {
    const tramos = String(texto ?? '').split(' | ').map((t) => t.trim());
    const primero = tramoLegible(tramos[0] ?? '');
    if (/^cerrado_escuela\s*:/.test(tramos[0] ?? '') && tramos.length > 1) {
        const original = tramos.slice(1).find((t) => t.length > 0 && !/^aviso_/.test(t));
        const legible = original ? tramoLegible(original) : '';
        if (legible) return `${primero} · Motivo original: ${legible}`;
    }
    return primero;
}
