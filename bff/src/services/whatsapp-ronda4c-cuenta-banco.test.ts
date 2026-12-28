import { describe, it, expect, vi } from 'vitest';
vi.mock('../config/supabase', () => ({ supabase: {} }));
import { prohibidoParaProspecto } from './whatsapp-salida-segura';
import { afirmaInscripcion } from './whatsapp-prospecto-ia.service';

// Re-auditoría 4c (2026-12-01): la exclusión «cuenta con» dejaba pasar números de cuenta bancaria.
describe('re-auditoría 4c · cuenta con <banco> es dinero', () => {
    it.each([
        'La cuenta con Bancolombia es la 123-456789-00 a nombre de Monster.',
        'Ahorros Bancolombia 123-456789-00 a nombre de Monster',
        'cuenta con Davivienda No. 4567-8901',
        'Nos cuentas cuando transfieras',
        'Consigna en el Banco de Bogotá',
        'El número es 3194505150',
    ])('bloquea: %s', (t) => { expect(prohibidoParaProspecto(t)).toBe(true); });

    it.each([
        'La sede Norte cuenta con parqueadero y queda en la Cl. 152 #94A-67.',
        'Queda en la Universidad ECCI, Campus 170 (Cl. 170 #49b-96), Bogotá.',
        'Dale, te esperamos el sábado a las 7:00 a. m.',
        'La escuela te cuenta si hay otra opción por aquí.',
        'debes cruzar el puente de la 153',
    ])('deja pasar: %s', (t) => { expect(prohibidoParaProspecto(t)).toBe(false); });
});

// afirmaInscripcion se deja como la re-auditoría la aprobó: en escuelas con ofertas SIN flujo guiado el modelo sí
// inscribe (marca [INSCRIPCION]) y «Perfecto, quedó anotado» es legítimo; con flujo guiado la marca se ignora.
describe('re-auditoría 4c · afirmaInscripcion intacta', () => {
    it('sigue bloqueando lo aprobado y deja pasar «quedó anotado» del camino no guiado', () => {
        expect(afirmaInscripcion('Te reservé el cupo para Laura.')).toBe(true);
        expect(afirmaInscripcion('Perfecto, quedó anotado.')).toBe(false);
        expect(afirmaInscripcion('¿Quieres que te ayude a inscribirla?')).toBe(false);
    });
});
