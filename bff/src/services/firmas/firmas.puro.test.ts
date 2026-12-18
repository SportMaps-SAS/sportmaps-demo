import { describe, expect, it } from 'vitest';
import {
    armarTexto, cifrarDocumento, claveDeTitulo, correoEnmascarado, descifrarDocumento, esCodigo, esMenorDeEdad, esToken,
    firmantesExigidos, firmarSesion, hashDeCodigo, hashDeToken, llaveDeDocumento, normalizarCorreo, normalizarDocumento,
    normalizarTelefono, nuevoCodigo, nuevoToken, pngDeBase64, sesionValida, telefonoEnmascarado, variablesDe,
} from './firmas.puro';
import { renderDocumentoCongelado, renderPdfFinal, textoSeguro } from './firmas.pdf';
import { redactSecretsInUrl } from '../../utils/redactUrl';

describe('plantillas', () => {
    it('acepta solo los campos de la lista cerrada', () => {
        const r = variablesDe('Yo {{guardian_name}} autorizo a {{ athlete_name }} en {{school_name}}. {{precio}} {{athlete_name}}');
        expect(r.usadas.sort()).toEqual(['athlete_name', 'guardian_name', 'school_name']);
        expect(r.desconocidas).toEqual(['precio']);
    });

    it('inserta los valores como texto plano, en una sola pasada', () => {
        const texto = armarTexto('Deportista: {{athlete_name}}. Fecha: {{date}}.', {
            athlete_name: '<script>alert(1)</script> {{date}}', date: '17 de diciembre de 2026',
        });
        // El `{{date}}` que venía DENTRO del nombre no se expande: no hay segunda pasada.
        expect(texto).toBe('Deportista: <script>alert(1)</script> {{date}}. Fecha: 17 de diciembre de 2026.');
    });

    it('deja los valores en una línea y sin caracteres de control', () => {
        expect(armarTexto('{{athlete_name}}', { athlete_name: 'Ana\n\nMaría\u0000 Peña' })).toBe('Ana María Peña');
    });

    it('saca una clave estable del título', () => {
        expect(claveDeTitulo('Contrato de Matrícula 2027')).toBe('contrato_de_matricula_2027');
        expect(claveDeTitulo('2027')).toMatch(/^doc_/);
        expect(claveDeTitulo('¡¡¡')).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
    });
});

describe('tokens y códigos', () => {
    it('genera tokens de 32 bytes y no guarda el token sino su hash', () => {
        const t = nuevoToken();
        expect(esToken(t)).toBe(true);
        expect(Buffer.from(t, 'base64url')).toHaveLength(32);
        expect(hashDeToken(t)).toMatch(/^[0-9a-f]{64}$/);
        expect(hashDeToken(t)).not.toContain(t);
        expect(nuevoToken()).not.toBe(t);
    });

    it('rechaza lo que no tiene forma de token', () => {
        for (const malo of ['', 'corto', 'a'.repeat(44), `${'a'.repeat(42)}/`, null, 123]) expect(esToken(malo)).toBe(false);
    });

    it('genera códigos de 6 dígitos, con ceros a la izquierda', () => {
        for (let i = 0; i < 200; i++) expect(esCodigo(nuevoCodigo())).toBe(true);
        expect(esCodigo('12345')).toBe(false);
        expect(esCodigo('12345a')).toBe(false);
    });

    it('ata el código al enlace: el mismo código en otro enlace da otro hash', () => {
        expect(hashDeCodigo('123456', 'a'.repeat(64))).not.toBe(hashDeCodigo('123456', 'b'.repeat(64)));
    });
});

describe('sesión de 15 minutos', () => {
    const secreto = 's'.repeat(40);
    const th = 'a'.repeat(64);
    const ahora = 1_800_000_000_000;

    it('vale para ese firmante y ese enlace', () => {
        const s = firmarSesion('firmante-1', th, secreto, ahora);
        expect(sesionValida(s, 'firmante-1', th, secreto, ahora + 14 * 60_000)).toBe(true);
    });

    it('vence a los 15 minutos', () => {
        const s = firmarSesion('firmante-1', th, secreto, ahora);
        expect(sesionValida(s, 'firmante-1', th, secreto, ahora + 15 * 60_000 + 1)).toBe(false);
    });

    it('no sirve para otro firmante, otro enlace, otro secreto ni alterada', () => {
        const s = firmarSesion('firmante-1', th, secreto, ahora);
        expect(sesionValida(s, 'firmante-2', th, secreto, ahora)).toBe(false);
        expect(sesionValida(s, 'firmante-1', 'b'.repeat(64), secreto, ahora)).toBe(false);
        expect(sesionValida(s, 'firmante-1', th, 'x'.repeat(40), ahora)).toBe(false);
        const [id, , mac] = s.split('.');
        expect(sesionValida(`${id}.${ahora + 999_999_999}.${mac}`, 'firmante-1', th, secreto, ahora)).toBe(false);
        for (const basura of [undefined, null, '', 'a.b', ['x'], 'a'.repeat(300)]) {
            expect(sesionValida(basura, 'firmante-1', th, secreto, ahora)).toBe(false);
        }
    });
});

describe('número de documento', () => {
    const llave = Buffer.alloc(32, 7);

    it('exige una llave de 32 bytes', () => {
        expect(llaveDeDocumento(undefined)).toBeNull();
        expect(llaveDeDocumento('corta')).toBeNull();
        expect(llaveDeDocumento(llave.toString('base64'))).toHaveLength(32);
    });

    it('cifra distinto cada vez y descifra igual', () => {
        const a = cifrarDocumento('1020304050', llave);
        const b = cifrarDocumento('1020304050', llave);
        expect(a).not.toBe(b);
        expect(a).not.toContain('1020304050');
        expect(descifrarDocumento(a, llave)).toBe('1020304050');
    });

    it('no descifra con otra llave ni un valor alterado', () => {
        const a = cifrarDocumento('1020304050', llave);
        expect(descifrarDocumento(a, Buffer.alloc(32, 8))).toBeNull();
        expect(descifrarDocumento(`${a.slice(0, -2)}xx`, llave)).toBeNull();
        expect(descifrarDocumento('basura', llave)).toBeNull();
    });

    it('normaliza y descarta lo que no parece un documento', () => {
        expect(normalizarDocumento('1.020.304-050')).toBe('1020304050');
        expect(normalizarDocumento('12')).toBeNull();
        expect(normalizarDocumento(123456)).toBeNull();
    });
});

describe('contactos', () => {
    it('normaliza correo y celular', () => {
        expect(normalizarCorreo('  Mama@Correo.CO ')).toBe('mama@correo.co');
        expect(normalizarCorreo('sin-arroba')).toBeNull();
        expect(normalizarTelefono('300 111 2233')).toBe('573001112233');
        expect(normalizarTelefono('+52 55 1234 5678')).toBe('525512345678');
        expect(normalizarTelefono('123')).toBeNull();
    });

    it('enmascara lo que se muestra', () => {
        expect(correoEnmascarado('carolina@gmail.com')).toBe('c•••@gmail.com');
        expect(telefonoEnmascarado('573001112233')).toBe('•••• 2233');
        expect(correoEnmascarado(null)).toBeNull();
    });
});

describe('quién firma', () => {
    it('un menor nunca firma solo', () => {
        expect(firmantesExigidos('athlete', true)).toEqual([{ rol: 'guardian', asistido: false }]);
        expect(firmantesExigidos('guardian', true)).toEqual([{ rol: 'guardian', asistido: false }]);
        expect(firmantesExigidos('both', true)).toEqual([{ rol: 'guardian', asistido: false }, { rol: 'athlete', asistido: true }]);
    });

    it('un adulto firma por sí mismo, pida lo que pida la plantilla', () => {
        for (const pide of ['guardian', 'athlete', 'both'] as const) {
            expect(firmantesExigidos(pide, false)).toEqual([{ rol: 'athlete', asistido: false }]);
        }
    });

    it('calcula la mayoría de edad en hora de Bogotá', () => {
        const hoy = new Date('2026-12-17T15:00:00Z');
        expect(esMenorDeEdad('2008-12-18', hoy)).toBe(true);    // cumple 18 mañana
        expect(esMenorDeEdad('2008-12-17', hoy)).toBe(false);   // cumple 18 hoy
        expect(esMenorDeEdad('2015-03-01', hoy)).toBe(true);
        expect(esMenorDeEdad(null, hoy)).toBeNull();
        expect(esMenorDeEdad('no-es-fecha', hoy)).toBeNull();
    });
});

describe('imagen de la firma', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);

    it('acepta un PNG en base64, con o sin prefijo data:', () => {
        expect(pngDeBase64(png.toString('base64'))?.length).toBe(png.length);
        expect(pngDeBase64(`data:image/png;base64,${png.toString('base64')}`)?.length).toBe(png.length);
    });

    it('rechaza lo que no es PNG, lo enorme y lo que no es base64', () => {
        expect(pngDeBase64(Buffer.alloc(300, 1).toString('base64'))).toBeNull();
        expect(pngDeBase64(`<svg onload="x">${'a'.repeat(200)}`)).toBeNull();
        expect(pngDeBase64(Buffer.concat([png, Buffer.alloc(500 * 1024)]).toString('base64'))).toBeNull();
        expect(pngDeBase64(undefined)).toBeNull();
    });
});

describe('PDF', () => {
    it('deja tildes y ñ, y cambia lo que la fuente no tiene', () => {
        expect(textoSeguro('Peña Núñez — «años» 😀 …')).toBe('Peña Núñez - «años» ? ...');
    });

    it('genera el documento congelado y el final con nombres largos y con etiquetas', async () => {
        const nombre = `<script>alert(1)</script> ${'Maximiliano Sebastián '.repeat(6)}Ñáñez`;
        const congelado = await renderDocumentoCongelado({ escuela: 'Escuela Ñandú', titulo: 'Reglamento', texto: `Acepto.\n\n${nombre}` });
        expect(congelado.subarray(0, 5).toString()).toBe('%PDF-');

        const final = await renderPdfFinal({
            escuela: 'Escuela Ñandú', titulo: 'Reglamento', texto: `Acepto.\n\n${nombre}`, solicitudId: 'sol-1',
            deportista: nombre, hashCongelado: 'a'.repeat(64), declaracion: 'Leí y acepto.', versionPlantilla: 2,
            firmantes: [{
                nombre, calidad: 'Acudiente (madre)', metodo: 'Enlace personal con código por WhatsApp',
                firmadoEn: '2026-12-17T20:04:11Z', firmaPng: Buffer.from('no es una imagen'), documentoUlt4: '4050',
                tipoDocumento: 'CC', correo: 'mama@correo.co', telefono: '573001112233',
            }],
            eventos: Array.from({ length: 60 }, (_, i) => ({
                cuando: '2026-12-17T20:04:11Z', que: `Evento ${i}`, quien: nombre, ip: '190.0.0.1', dispositivo: 'Mozilla/5.0 '.repeat(20),
            })),
            ultimoHashDeCadena: 'b'.repeat(64),
        });
        expect(final.subarray(0, 5).toString()).toBe('%PDF-');
        expect(final.length).toBeGreaterThan(congelado.length);
    });
});

describe('registro de peticiones', () => {
    const token = nuevoToken();

    it('no deja el token del enlace ni el de la copia en la URL registrada', () => {
        for (const url of [
            `/${token}`, `/${token}/codigo`, `/${token}/firmar?x=1`, `/copia/${token}`,
            `/api/v1/public/firma/${token}/verificar`, `/api/v1/public/firma/copia/${token}`,
        ]) {
            expect(redactSecretsInUrl(url)).not.toContain(token);
        }
    });

    it('no toca las demás rutas', () => {
        expect(redactSecretsInUrl('/api/v1/firmas/escuela/solicitudes')).toBe('/api/v1/firmas/escuela/solicitudes');
        expect(redactSecretsInUrl('/verificar-huella')).toBe('/verificar-huella');
    });
});
