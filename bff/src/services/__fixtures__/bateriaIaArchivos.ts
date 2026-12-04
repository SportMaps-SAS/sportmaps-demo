/**
 * Archivos de prueba para la F6 de la batería: zip mínimo (sin librerías), XLSX y DOCX
 * armados a mano, PDF y PNG de unos bytes. Datos de ejemplo, nunca reales.
 */
import zlib from 'node:zlib';

export function armarZip(archivos: { nombre: string; datos: Buffer; deflate?: boolean }[]): Buffer {
    const locales: Buffer[] = [];
    const centrales: Buffer[] = [];
    let offset = 0;
    for (const a of archivos) {
        const nombre = Buffer.from(a.nombre, 'utf8');
        const comp = a.deflate ? zlib.deflateRawSync(a.datos) : a.datos;
        const l = Buffer.alloc(30);
        l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(0x800, 6); l.writeUInt16LE(a.deflate ? 8 : 0, 8);
        l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(a.datos.length, 22); l.writeUInt16LE(nombre.length, 26);
        locales.push(l, nombre, comp);
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(a.deflate ? 8 : 0, 10);
        c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(a.datos.length, 24); c.writeUInt16LE(nombre.length, 28);
        c.writeUInt32LE(offset, 42);
        centrales.push(c, nombre);
        offset += 30 + nombre.length + comp.length;
    }
    const central = Buffer.concat(centrales);
    const fin = Buffer.alloc(22);
    fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(archivos.length, 8); fin.writeUInt16LE(archivos.length, 10);
    fin.writeUInt32LE(central.length, 12); fin.writeUInt32LE(offset, 16);
    return Buffer.concat([...locales, central, fin]);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** XLSX con hojas y celdas de texto (sharedStrings) o número. */
export function armarXlsx(hojas: { nombre: string; celdas?: Record<string, string | number> }[]): Buffer {
    const compartidas: string[] = [];
    const idx = (s: string) => { let i = compartidas.indexOf(s); if (i < 0) { compartidas.push(s); i = compartidas.length - 1; } return i; };
    const sheets = hojas.map((h, i) => {
        const filas = new Map<number, string[]>();
        for (const [ref, v] of Object.entries(h.celdas ?? {})) {
            const n = Number(ref.replace(/^[A-Z]+/, ''));
            const c = typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${idx(v)}</v></c>`;
            filas.set(n, [...(filas.get(n) ?? []), c]);
        }
        const xml = `<?xml version="1.0"?><worksheet><sheetData>${[...filas.entries()].sort((a, b) => a[0] - b[0]).map(([n, cs]) => `<row r="${n}">${cs.join('')}</row>`).join('')}</sheetData></worksheet>`;
        return { nombre: `xl/worksheets/sheet${i + 1}.xml`, datos: Buffer.from(xml) };
    });
    const workbook = `<?xml version="1.0"?><workbook><sheets>${hojas.map((h, i) => `<sheet name="${esc(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
    const shared = `<?xml version="1.0"?><sst>${compartidas.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`;
    return armarZip([
        { nombre: '[Content_Types].xml', datos: Buffer.from('<Types/>') },
        { nombre: 'xl/workbook.xml', datos: Buffer.from(workbook), deflate: true },
        { nombre: 'xl/sharedStrings.xml', datos: Buffer.from(shared), deflate: true },
        ...sheets.map((s) => ({ ...s, deflate: true })),
    ]);
}

export const HOJAS_MONSTER_XLSX = ['Deportistas', 'Saque', 'Recepción', 'Armado', 'Levantada', 'Ataque', 'Defensa', 'Físicas', 'Saltos'];

export function xlsxMonster(): Buffer {
    const celdasDeportistas: Record<string, string | number> = { H3: 2027, B6: 'Jugadora Ejemplo' };
    return armarXlsx(HOJAS_MONSTER_XLSX.map((nombre) => ({ nombre, celdas: nombre === 'Deportistas' ? celdasDeportistas : {} })));
}

export function armarDocx(parrafos: string[]): Buffer {
    const xml = `<?xml version="1.0"?><w:document><w:body>${parrafos.map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`;
    return armarZip([
        { nombre: '[Content_Types].xml', datos: Buffer.from('<Types/>') },
        { nombre: 'word/document.xml', datos: Buffer.from(xml), deflate: true },
    ]);
}

export const PDF_MINIMO = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
