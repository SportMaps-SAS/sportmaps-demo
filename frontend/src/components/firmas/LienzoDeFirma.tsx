import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Eraser } from 'lucide-react';

interface Props {
    /** Etiqueta visible: «Tu firma», «Firma de Juan». */
    etiqueta: string;
    /** PNG en data URL, o null si el recuadro está vacío. */
    onChange: (png: string | null) => void;
    deshabilitado?: boolean;
}

const ALTO = 180;

/**
 * Recuadro para firmar con el dedo o el ratón. Sin librerías: eventos de puntero
 * sobre un canvas. Entrega un PNG con fondo blanco; el servidor lo vuelve a
 * procesar, así que esto es solo captura.
 */
export function LienzoDeFirma({ etiqueta, onChange, deshabilitado }: Props) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const dibujando = useRef(false);
    const trazos = useRef(0);
    const [vacio, setVacio] = useState(true);

    const preparar = useCallback(() => {
        const c = canvasRef.current;
        if (!c) return;
        const escala = Math.min(window.devicePixelRatio || 1, 2);
        const ancho = c.clientWidth;
        c.width = Math.round(ancho * escala);
        c.height = Math.round(ALTO * escala);
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(escala, 0, 0, escala, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, ancho, ALTO);
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        trazos.current = 0;
        setVacio(true);
        onChange(null);
    }, [onChange]);

    useEffect(() => {
        preparar();
        // Girar el celular cambia el ancho: se reinicia el recuadro (un trazo estirado no sirve de firma).
        const alGirar = () => preparar();
        window.addEventListener('orientationchange', alGirar);
        return () => window.removeEventListener('orientationchange', alGirar);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const punto = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const empezar = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (deshabilitado) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const ctx = e.currentTarget.getContext('2d');
        if (!ctx) return;
        const p = punto(e);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        dibujando.current = true;
    };

    const mover = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!dibujando.current) return;
        e.preventDefault();
        const ctx = e.currentTarget.getContext('2d');
        if (!ctx) return;
        const p = punto(e);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        trazos.current += 1;
    };

    const terminar = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!dibujando.current) return;
        dibujando.current = false;
        // Un toque suelto no es una firma: hace falta un trazo de verdad.
        if (trazos.current < 8) return;
        setVacio(false);
        onChange(e.currentTarget.toDataURL('image/png'));
    };

    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{etiqueta}</span>
                <Button type="button" variant="ghost" size="sm" onClick={preparar} disabled={vacio || deshabilitado}>
                    <Eraser className="mr-1 h-4 w-4" /> Borrar
                </Button>
            </div>
            <div className="relative rounded-lg border-2 border-dashed border-muted-foreground/40 bg-white">
                <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label={`${etiqueta}: recuadro para firmar`}
                    className="block w-full touch-none rounded-lg"
                    style={{ height: ALTO }}
                    onPointerDown={empezar}
                    onPointerMove={mover}
                    onPointerUp={terminar}
                    onPointerCancel={terminar}
                    onPointerLeave={terminar}
                />
                {vacio && (
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-gray-400">
                        Firma aquí con el dedo
                    </span>
                )}
            </div>
        </div>
    );
}
