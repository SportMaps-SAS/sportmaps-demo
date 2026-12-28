/**
 * Documento de identidad colombiano: reglas, normalización y dígito de
 * verificación del NIT. UNA sola implementación para BillingDetailsForm
 * (perfil/checkout), FacturaElectronicaPreferencia y lib/facturaElectronica.
 */

export const TIPOS_DOCUMENTO = ['CC', 'CE', 'NIT', 'PASAPORTE', 'TI', 'RC'] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];

/**
 * Reglas por tipo de documento.
 *
 * Los rangos están del lado permisivo a propósito: un documento válido que se
 * rechaza acá deja a una familia real sin poder pagar, mientras que uno raro
 * que pasa lo ataja después el propio rechazo de la DIAN. De donde salen los
 * topes: la cédula vieja llega hasta 8 dígitos y la nueva es el NUIP de 10
 * (mismo número para registro civil, tarjeta de identidad y cédula), y el NIT
 * de persona jurídica es de 9 dígitos — rangos 800000000-899999999 y desde
 * 900000000 en adelante — y se guarda SIN el dígito de verificación.
 */
export const DOCUMENT_RULES: Record<TipoDocumento, {
    soloDigitos: boolean;
    min: number;
    max: number;
    /** Cómo se nombra en los mensajes de error, ya con su artículo. */
    nombre: string;
    placeholder: string;
}> = {
    CC:        { soloDigitos: true,  min: 5, max: 10, nombre: 'La cédula',                placeholder: 'Ej: 1020304050' },
    TI:        { soloDigitos: true,  min: 6, max: 11, nombre: 'La tarjeta de identidad',  placeholder: 'Ej: 1012345678' },
    RC:        { soloDigitos: true,  min: 6, max: 11, nombre: 'El registro civil',        placeholder: 'Ej: 1012345678' },
    NIT:       { soloDigitos: true,  min: 6, max: 10, nombre: 'El NIT',                   placeholder: 'Ej: 901929705 (sin el -1)' },
    CE:        { soloDigitos: false, min: 4, max: 15, nombre: 'La cédula de extranjería', placeholder: 'Ej: E1234567' },
    PASAPORTE: { soloDigitos: false, min: 5, max: 20, nombre: 'El pasaporte',             placeholder: 'Ej: AV123456' },
};

/** Pesos del DV del NIT que asigna la DIAN, aplicados de derecha a izquierda. */
const PESOS_DV_NIT = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

/**
 * Dígito de verificación del NIT: suma ponderada módulo 11; el DV es el
 * residuo cuando da 0 o 1, y si no `11 - residuo`.
 *
 * Se usa SOLO para mostrarlo como ayuda y para avisar cuando el DV que
 * alguien pegó no cuadra con el número. El DV que termina en la factura lo
 * calcula la DIAN a partir del número, así que este cálculo nunca se guarda
 * ni se manda: aunque estuviera mal, no puede quemar un número de la
 * resolución.
 */
export function digitoVerificacionNit(digitos: string): number | null {
    if (!/^\d+$/.test(digitos) || digitos.length > PESOS_DV_NIT.length) return null;
    const suma = digitos
        .split('')
        .reverse()
        .reduce((acc, digito, i) => acc + Number(digito) * PESOS_DV_NIT[i], 0);
    const residuo = suma % 11;
    return residuo <= 1 ? residuo : 11 - residuo;
}

export type AvisoDocumento = { tono: 'info' | 'alerta'; texto: string };

/**
 * Deja el número como se va a guardar, y devuelve qué se cambió para poder
 * decirlo en pantalla.
 *
 * La gente escribe la cédula con puntos ("1.020.304.050") y pega el NIT con
 * su dígito de verificación ("901929705-1"). Rechazar eso sería
 * técnicamente correcto y humanamente inútil: se limpia, y lo que quedó se
 * pinta debajo del campo para que quien llena el formulario vea el número
 * exacto que se guarda. La validación de abajo también corre sobre ESTE
 * valor, no sobre el tecleado, para que nunca se guarde algo distinto de lo
 * que se validó.
 */
export function normalizarDocumentoConAvisos(tipo: TipoDocumento, escrito: string): { valor: string; avisos: AvisoDocumento[] } {
    const avisos: AvisoDocumento[] = [];
    const crudo = (escrito ?? '').trim();
    if (!crudo) return { valor: '', avisos };

    // Separadores de miles, apóstrofos y espacios internos: nunca son parte
    // del documento, son la forma en que se escribe a mano.
    let valor = crudo.replace(/[\s.,'’]/g, '');

    if (!DOCUMENT_RULES[tipo].soloDigitos) {
        // La cédula de extranjería y el pasaporte sí traen letras; van en
        // mayúscula porque así están impresas y así se comparan después.
        // Los guiones (AB-123456) también se quitan: el documento va sin
        // separadores y bloquear a la familia por eso sería inútil.
        valor = valor.replace(/[-–—]/g, '').toUpperCase();
        if (valor !== crudo) avisos.push({ tono: 'info', texto: `Se guardará ${valor}` });
        return { valor, avisos };
    }

    if (tipo === 'NIT') {
        const conSeparador = valor.match(/^(\d+)[-–—/](\d)$/);
        let dvPegado: string | null = null;
        if (conSeparador) {
            dvPegado = conSeparador[2];
            valor = conSeparador[1];
        } else if (/^[89]\d{9}$/.test(valor)) {
            // Diez dígitos que arrancan en 8 o 9 no pueden ser una cédula (las
            // de 10 dígitos son NUIP y empiezan en 1) y el NIT de empresa es de
            // 9: ese dígito de más es el de verificación, escrito sin guion. Un
            // NIT de 10 dígitos que empieza en 1 (persona natural facturando
            // con su cédula) se deja intacto justamente por eso.
            dvPegado = valor.slice(-1);
            valor = valor.slice(0, -1);
        }

        if (dvPegado !== null) {
            avisos.push({ tono: 'info', texto: `Quitamos el dígito de verificación (${dvPegado}): se guardará ${valor}.` });
            const dv = digitoVerificacionNit(valor);
            // Un DV que no cuadra casi siempre significa que el número base
            // está mal tecleado. No se bloquea (el DV que vale lo calcula la
            // DIAN), pero se dice, porque es la última oportunidad de atajarlo
            // antes de quemar una factura.
            if (dv !== null && String(dv) !== dvPegado) {
                avisos.push({
                    tono: 'alerta',
                    texto: `El dígito de verificación de ${valor} es ${dv}, no ${dvPegado}. Revisa el número antes de guardar.`,
                });
            }
        } else if (valor !== crudo) {
            avisos.push({ tono: 'info', texto: `Se guardará ${valor}` });
        }
        return { valor, avisos };
    }

    if (valor !== crudo) avisos.push({ tono: 'info', texto: `Se guardará ${valor}` });
    return { valor, avisos };
}

/** Solo el número ya limpio (sin avisos). En CE/pasaporte también quita guiones. */
export function normalizarDocumento(tipo: TipoDocumento, escrito: string): string {
    return normalizarDocumentoConAvisos(tipo, escrito).valor;
}

/** Los tipos donde una letra es señal de que se eligió el tipo equivocado. */
export function tipoConLetras(tipo: TipoDocumento): boolean {
    return tipo === 'CC' || tipo === 'TI' || tipo === 'RC';
}

/**
 * Error del número YA normalizado, o null si pasa. Mismos mensajes que
 * mostraba BillingDetailsForm.
 */
export function errorDeNumeroDocumento(tipo: TipoDocumento, valor: string): string | null {
    const regla = DOCUMENT_RULES[tipo];
    if (!valor) return 'Escribe el número de documento';
    if (regla.soloDigitos) {
        if (!/^\d+$/.test(valor)) {
            return tipoConLetras(tipo)
                ? `${regla.nombre} debe tener solo números, sin puntos, guiones ni espacios. Si el documento trae letras, es cédula de extranjería o pasaporte.`
                : `${regla.nombre} debe tener solo números, sin puntos, guiones ni espacios.`;
        }
    } else if (!/^[0-9A-Z]+$/.test(valor)) {
        return `${regla.nombre} solo admite letras y números, sin guiones ni otros símbolos.`;
    }
    const unidad = regla.soloDigitos ? 'dígitos' : 'caracteres';
    if (valor.length < regla.min) {
        return `${regla.nombre} debe tener al menos ${regla.min} ${unidad} y escribiste ${valor.length}. Revisa que no falte ningún número.`;
    }
    if (valor.length > regla.max) {
        return `${regla.nombre} tiene máximo ${regla.max} ${unidad} y escribiste ${valor.length}. Revisa que no sobre ningún número.`;
    }
    return null;
}
