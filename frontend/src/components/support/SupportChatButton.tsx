/**
 * SupportChatButton — FAB global del soporte in-app (MOD-21).
 * Montado en AuthLayout: visible en toda la app autenticada, cualquier rol.
 *
 * Al tocar el FAB se abre un menú chico (WhatsApp / Chat con Mapi / Correo),
 * como el widget de Wompi — en vez de ir directo al chat, deja elegir el
 * canal. El propio FAB hace de botón de cerrar (ícono X) mientras el menú o
 * el chat están abiertos.
 */
import { useState, type ReactNode } from "react";
import { MessageCircle, Phone, Mail, X } from "lucide-react";
import { MapiAvatar } from "@/components/brand/MapiAvatar";
import { SupportChatModal } from "@/components/support/SupportChatModal";
import { useFabSoporteOculto } from "@/lib/supportFab";
import { salesWhatsappLink } from "@/lib/salesContact";

const CORREO_SOPORTE = "contacto@sportmaps.co";

export function SupportChatButton() {
    const [chatOpen, setChatOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    // El buzón de WhatsApp la oculta: tapaba el botón «Enviar» (lib/supportFab).
    const oculto = useFabSoporteOculto();

    const abrirChat = () => {
        setMenuOpen(false);
        setChatOpen(true);
    };

    const abrirWhatsapp = () => {
        setMenuOpen(false);
        window.open(salesWhatsappLink("Hola, necesito ayuda con SportMaps"), "_blank");
    };

    const abrirCorreo = () => {
        setMenuOpen(false);
        window.location.href = `mailto:${CORREO_SOPORTE}`;
    };

    const toggleFab = () => {
        // Con el chat abierto, el FAB pasa a ser el botón de cerrar.
        if (chatOpen) {
            setChatOpen(false);
            return;
        }
        setMenuOpen((v) => !v);
    };

    return (
        <>
            {!oculto && (
                <div className="fixed bottom-[max(5rem,calc(var(--aviso-push-h,0rem)+1rem))] right-4 sm:bottom-6 sm:right-6 z-40 flex flex-col items-end gap-3">
                    {menuOpen && !chatOpen && (
                        <div className="flex flex-col items-end gap-3 animate-in fade-in slide-in-from-bottom-2 duration-150">
                            <OpcionContacto label="WhatsApp" onClick={abrirWhatsapp}>
                                <Phone className="w-5 h-5 text-emerald-600" />
                            </OpcionContacto>
                            <OpcionContacto label="Chatea con Mapi" onClick={abrirChat}>
                                <MessageCircle className="w-5 h-5 text-primary" />
                            </OpcionContacto>
                            <OpcionContacto label="Escríbenos" onClick={abrirCorreo}>
                                <Mail className="w-5 h-5 text-muted-foreground" />
                            </OpcionContacto>
                        </div>
                    )}

                    <div className="relative">
                        {/* Halo pulsante: llama la atención sin que el botón se mueva. Solo en reposo (ni menú ni chat abiertos). */}
                        {!chatOpen && !menuOpen && (
                            <span className="absolute inset-0 rounded-full bg-primary/40 animate-ping" />
                        )}
                        <button
                            onClick={toggleFab}
                            className="relative flex items-center justify-center w-20 h-20 bg-background ring-[3px] ring-primary rounded-full shadow-xl shadow-primary/30 hover:shadow-2xl transition-all duration-200 hover:scale-105 active:scale-95 overflow-hidden"
                            aria-label={chatOpen ? "Cerrar chat" : menuOpen ? "Cerrar opciones de ayuda" : "Opciones de ayuda"}
                        >
                            {chatOpen || menuOpen ? (
                                <X className="w-8 h-8 text-primary" />
                            ) : (
                                <MapiAvatar className="w-full h-full" />
                            )}
                        </button>
                    </div>
                </div>
            )}

            <SupportChatModal isOpen={chatOpen} onClose={() => setChatOpen(false)} />
        </>
    );
}

function OpcionContacto({
    label,
    onClick,
    children,
}: {
    label: string;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            onClick={onClick}
            className="flex items-center gap-3 pl-4 pr-1.5 py-1.5 bg-background rounded-full shadow-lg border hover:shadow-xl transition-shadow"
        >
            <span className="text-sm font-medium whitespace-nowrap">{label}</span>
            <span className="flex items-center justify-center w-10 h-10 rounded-full bg-muted shrink-0">
                {children}
            </span>
        </button>
    );
}
