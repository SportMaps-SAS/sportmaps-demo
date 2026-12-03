// V2-A retirada 2026-11-26: borrar después del 2026-12-26 si nadie la reclamó
import { Navigate } from 'react-router-dom';

/** La agenda del profesional vive ahora en /schedule (confirmar, reprogramar, atender). */
export default function VendorAppointmentsPage() {
  return <Navigate to="/schedule" replace />;
}
