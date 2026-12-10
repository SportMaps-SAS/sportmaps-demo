/**
 * BiomechCaptureModal.tsx
 * Flujo: loading → ready → recording → processing → done | error
 * Requiere: npm install @mediapipe/tasks-vision
 *
 * Analizadores de voleibol (volleyball_serve / volleyball_spike) — PILOTO, Fase 1:
 * G-IMAGEN: todo se procesa en el dispositivo y NO se guarda ni se sube video; tampoco se llama
 * al BFF (no se persiste nada, ni siquiera las métricas). El resultado vive solo en pantalla.
 * Lógica en lib/biomech/volleyball.ts.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { useToast } from '@/hooks/use-toast';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Camera, CheckCircle2, AlertTriangle, Square, Activity, RefreshCw, Zap, Upload, Video, SwitchCamera, Info } from 'lucide-react';
import { bffClient } from '@/lib/api/bffClient';
import {
  analyzeVolleyball, isVolleyballAnalyzer,
  type Arm, type PoseSample, type VolleyballAnalysis,
} from '@/lib/biomech/volleyball';
import type { BiomechScore } from './BiomechResultCard';
import { analyzeGymSet, isGymAnalyzer, type GymAnalyzerCode, type GymSetAnalysis } from '@/lib/biomech/gymSet';

// ── Tipos ─────────────────────────────────────────────────────────────────────
interface Landmark { x: number; y: number; z: number; visibility?: number; }
type Frame = Landmark[];

export interface BiomechCaptureResult {
  captureId:  string;
  analysisId: string;
  metrics:    Record<string, number>;
  flags:      Array<{ metric: string; severity: string }>;
  /** Repeticiones detectadas (vacío si la señal no fue confiable). */
  reps?:      GymSetAnalysis['reps'];
}

export interface BiomechCaptureModalProps {
  open:           boolean;
  onClose:        () => void;
  onComplete:     (result: BiomechCaptureResult) => void;
  analyzerCode:   GymAnalyzerCode | 'volleyball_serve' | 'volleyball_spike';
  sessionPlanId?: string;
  enrollmentId?:  string;
  /** No se usa en los analizadores de voleibol (no persisten). */
  schoolId?:      string;
  blockIndex?:    number;
}

type ModalState = 'loading' | 'ready' | 'recording' | 'processing' | 'done' | 'error';

// ── Constantes ────────────────────────────────────────────────────────────────
const MAX_RECORDING_SECONDS = 15;
const SAMPLE_EVERY_N_FRAMES = 3;

const ANALYZER_META: Record<string, { label: string; tip: string }> = {
  hack_squat:    { label: 'Sentadilla Hack',  tip: 'Posicionarte de frente a la cámara. Cuerpo completo visible — rodillas y pies incluidos.' },
  incline_press: { label: 'Press Inclinado',  tip: 'Posicionarte de lado a la cámara. Hombros, codos y muñecas deben estar visibles.' },
  row:           { label: 'Remo',             tip: 'Posicionarte de lado a la cámara. Hombros, caderas y codos deben estar visibles.' },
  squat:         { label: 'Sentadilla',       tip: 'Posicionarte de frente a la cámara. Cuerpo completo visible — rodillas y pies incluidos.' },
  pushup:        { label: 'Flexión de pecho', tip: 'Cámara fija a la altura del suelo, de lado. Cuerpo completo visible, de manos a pies.' },
  lunge:         { label: 'Zancada',          tip: 'Posicionarte de lado a la cámara. Cuerpo completo visible, con ambas piernas.' },
  pullup:        { label: 'Dominada',         tip: 'Posicionarte de frente o de lado, con la barra y el cuerpo completo visibles.' },
  deadlift:      { label: 'Peso muerto',      tip: 'Posicionarte de lado a la cámara. Hombros, cadera, rodillas y pies visibles.' },
  push_press:    { label: 'Push press',       tip: 'Posicionarte de lado a la cámara. Cuerpo completo visible, con los brazos en todo el recorrido.' },
  volleyball_serve: { label: 'Saque de voleibol', tip: 'Cámara fija, de lado y a 3–5 m, con el cuerpo completo (pies incluidos) durante todo el gesto. Graba a 60 fps o más.' },
  volleyball_spike: { label: 'Remate de voleibol', tip: 'Cámara fija, de lado y a 4–6 m, con el cuerpo completo (pies incluidos) desde la carrera hasta el aterrizaje. Graba a 60 fps o más.' },
};

const KEY_LANDMARKS: Record<string, number[]> = {
  hack_squat:    [23, 24, 25, 26, 27, 28],
  incline_press: [11, 12, 13, 14, 15, 16],
  row:           [11, 12, 13, 14, 23, 24],
  squat:         [23, 24, 25, 26, 27, 28],
  pushup:        [11, 12, 13, 14, 15, 16, 23, 24],
  lunge:         [23, 24, 25, 26, 27, 28],
  pullup:        [11, 12, 13, 14, 15, 16, 23, 24],
  deadlift:      [11, 12, 23, 24, 25, 26],
  push_press:    [11, 12, 13, 14, 15, 16, 23, 24],
  volleyball_serve: [11, 12, 13, 14, 15, 16, 27, 28],
  volleyball_spike: [11, 12, 13, 14, 15, 16, 27, 28],
};

const POSE_MODEL_BASE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker';

const SKELETON_CONNECTIONS = [
  [11,12],[11,13],[13,15],[12,14],[14,16],
  [11,23],[12,24],[23,24],
  [23,25],[24,26],[25,27],[26,28],
  [27,29],[28,30],[29,31],[30,32],
];

// ── Componente ────────────────────────────────────────────────────────────────
export function BiomechCaptureModal({
  open, onClose, onComplete,
  analyzerCode, sessionPlanId, enrollmentId, schoolId, blockIndex,
}: BiomechCaptureModalProps) {
  const { toast } = useToast();

  const videoRef      = useRef<HTMLVideoElement>(null);
  const canvasRef     = useRef<HTMLCanvasElement>(null);
  const landmarkerRef = useRef<any>(null);
  const streamRef     = useRef<MediaStream | null>(null);
  const rafRef        = useRef<number>(0);

  const recordedFrames = useRef<Frame[]>([]);
  const frameCountRef  = useRef(0);
  const recordingStart = useRef(0);
  const lastVideoTime  = useRef(-1);
  const isRecordingRef = useRef(false);

  const [modalState,   setModalState]   = useState<ModalState>('loading');
  const [countdown,    setCountdown]    = useState(MAX_RECORDING_SECONDS);
  const [finalMetrics, setFinalMetrics] = useState<Record<string, number>>({});
  const [finalFlags,   setFinalFlags]   = useState<BiomechCaptureResult['flags']>([]);
  const [gymSet,       setGymSet]       = useState<GymSetAnalysis | null>(null);
  const [scoreInfo,    setScoreInfo]    = useState<BiomechScore | null>(null);
  const [errorMsg,     setErrorMsg]     = useState('');
  const [captureSource, setCaptureSource] = useState<'camera' | 'upload'>('camera');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const facingModeRef = useRef<'user' | 'environment'>('user');
  facingModeRef.current = facingMode;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [initKey, setInitKey] = useState(0);

  // Voleibol (piloto): muestras con tiempo + coordenadas world; nada de esto sale del navegador.
  const isVolley = isVolleyballAnalyzer(analyzerCode);
  const analyzerRef = useRef(analyzerCode);
  analyzerRef.current = analyzerCode;
  const captureSourceRef = useRef<'camera' | 'upload'>('camera');
  captureSourceRef.current = captureSource;
  const recordedSamples = useRef<PoseSample[]>([]);
  const sourceFpsRef = useRef<number | null>(null);
  const [armChoice, setArmChoice] = useState<'auto' | Arm>('auto');
  const armChoiceRef = useRef<'auto' | Arm>('auto');
  armChoiceRef.current = armChoice;
  const [volleyAnalysis, setVolleyAnalysis] = useState<VolleyballAnalysis | null>(null);
  // triggerStop tiene deps [] a propósito; llama por aquí para no usar un processAndSend viejo.
  const processRef = useRef<() => void>(() => {});

  const meta =ANALYZER_META[analyzerCode] ?? { label: analyzerCode, tip: '' };

  const drawSkeleton = useCallback((ctx: CanvasRenderingContext2D, lms: Frame, w: number, h: number, mirror: boolean) => {
    const keyIdxs = KEY_LANDMARKS[analyzerCode] ?? [];
    const xCoord = (x: number) => mirror ? (1-x)*w : x*w;
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,220,120,0.75)';
    for (const [a, b] of SKELETON_CONNECTIONS) {
      const lA = lms[a]; const lB = lms[b];
      if (!lA || !lB || (lA.visibility??1) < 0.3 || (lB.visibility??1) < 0.3) continue;
      ctx.beginPath(); ctx.moveTo(xCoord(lA.x), lA.y*h); ctx.lineTo(xCoord(lB.x), lB.y*h); ctx.stroke();
    }
    for (let i = 0; i < lms.length; i++) {
      const lm = lms[i];
      if (!lm || (lm.visibility??1) < 0.3) continue;
      const isKey = keyIdxs.includes(i);
      ctx.beginPath(); ctx.arc(xCoord(lm.x), lm.y*h, isKey ? 5 : 3, 0, 2*Math.PI);
      ctx.fillStyle = isKey ? '#00dc78' : 'rgba(255,255,255,0.45)'; ctx.fill();
      if (isKey) { ctx.strokeStyle='rgba(0,0,0,0.5)'; ctx.lineWidth=1; ctx.stroke(); }
    }
  }, [analyzerCode]);

  const triggerStop = useCallback(() => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    recordingStart.current = 0;
    cancelAnimationFrame(rafRef.current);
    const captured = isVolleyballAnalyzer(analyzerRef.current)
      ? recordedSamples.current.length : recordedFrames.current.length;
    if (captured === 0) {
      setErrorMsg('No se detectó ninguna pose. Asegúrate de estar completamente visible en la cámara.');
      setModalState('error');
      return;
    }
    setModalState('processing');
    setTimeout(() => processRef.current(), 50);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const startDetectionLoop = useCallback(() => {
    const detect = () => {
      const video = videoRef.current, canvas = canvasRef.current, lm = landmarkerRef.current;
      if (!video || !canvas || !lm || video.readyState < 2) { rafRef.current = requestAnimationFrame(detect); return; }
      const ctx = canvas.getContext('2d');
      if (!ctx) { rafRef.current = requestAnimationFrame(detect); return; }
      canvas.width = video.videoWidth || 640; canvas.height = video.videoHeight || 480;
      const mirror = facingModeRef.current === 'user';
      ctx.save();
      if (mirror) {
        ctx.scale(-1, 1);
        ctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
      } else {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      ctx.restore();
      const nowMs = performance.now();
      if (video.currentTime !== lastVideoTime.current) {
        lastVideoTime.current = video.currentTime;
        try {
          const result = lm.detectForVideo(video, nowMs);
          if (result.landmarks?.length > 0) {
            const landmarks: Frame = result.landmarks[0];
            drawSkeleton(ctx, landmarks, canvas.width, canvas.height, mirror);
            if (isRecordingRef.current) {
              frameCountRef.current++;
              const upload = captureSourceRef.current === 'upload';
              if (isVolleyballAnalyzer(analyzerRef.current)) {
                // Todos los cuadros (el tiempo de vuelo necesita la tasa completa). Tiempo del
                // archivo si es subida (el video va a 0,5×); reloj si es cámara en vivo.
                recordedSamples.current.push({
                  t: upload ? video.currentTime : nowMs / 1000,
                  lms: [...landmarks],
                  world: result.worldLandmarks?.[0] ? [...result.worldLandmarks[0]] : undefined,
                });
              } else if (frameCountRef.current % SAMPLE_EVERY_N_FRAMES === 0) {
                recordedFrames.current.push([...landmarks]);
                // Mismo cuadro con su tiempo: el motor de repeticiones necesita saber cuándo ocurrió.
                recordedSamples.current.push({ t: upload ? video.currentTime : nowMs / 1000, lms: [...landmarks] });
              }
              // En subida el reloj de pared no sirve (reproducción a 0,5×): se usa el del video.
              const elapsedS = upload ? video.currentTime : (nowMs - recordingStart.current) / 1000;
              const remaining = Math.max(0, MAX_RECORDING_SECONDS - elapsedS);
              setCountdown(Math.ceil(remaining));
              if (remaining <= 0) triggerStop();
            }
          }
        } catch (_) { /* ignorar errores de frame */ }
      }
      rafRef.current = requestAnimationFrame(detect);
    };
    rafRef.current = requestAnimationFrame(detect);
  }, [drawSkeleton, triggerStop]);

  const cleanup = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach(t => t.stop());
    landmarkerRef.current?.close?.();
    streamRef.current = null; landmarkerRef.current = null;
    isRecordingRef.current = false; recordingStart.current = 0; lastVideoTime.current = -1;
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const timeoutId = setTimeout(async () => {
      if (cancelled) return;

      setModalState('loading'); setErrorMsg('');
      recordedFrames.current = []; recordedSamples.current = []; frameCountRef.current = 0; isRecordingRef.current = false;
      const volley = isVolleyballAnalyzer(analyzerRef.current);

      try {
        const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm',
        );
        if (cancelled) return;

        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            // Voleibol: el modelo "full" sigue mejor un brazo que se mueve rápido que el "lite".
            modelAssetPath: `${POSE_MODEL_BASE}/pose_landmarker_${volley ? 'full' : 'lite'}/float16/1/pose_landmarker_${volley ? 'full' : 'lite'}.task`,
          },
          runningMode: 'VIDEO', numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputSegmentationMasks: false,
        });

        if (cancelled) { landmarker.close(); return; }
        landmarkerRef.current = landmarker;

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facingMode, width: { ideal: 640 }, height: { ideal: 480 },
            ...(volley ? { frameRate: { ideal: 60 } } : {}),
          },
          audio: false,
        });

        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        if (cancelled) return;
        setModalState('ready');
        startDetectionLoop();

      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(
            err?.name === 'NotAllowedError'
              ? 'Permiso de cámara denegado. Habilitalo en la configuración del navegador.'
              : (err?.message ?? 'No se pudo iniciar la cámara.'),
          );
          setModalState('error');
        }
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      cleanup();
    };
  }, [open, initKey, facingMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const processVolleyball = () => {
    // Sin BFF, sin storage: solo cálculo local (G-IMAGEN). Las muestras se descartan al salir.
    const samples = recordedSamples.current;
    const analysis = analyzeVolleyball(samples, analyzerCode as 'volleyball_serve' | 'volleyball_spike', {
      hittingArm: armChoiceRef.current === 'auto' ? undefined : armChoiceRef.current,
      sourceFps: sourceFpsRef.current,
    });
    recordedSamples.current = [];
    setVolleyAnalysis(analysis);
    setModalState('done');
  };

  const processAndSend = async () => {
    if (isVolleyballAnalyzer(analyzerCode)) { processVolleyball(); return; }
    try {
      const frames = recordedFrames.current;
      const set = isGymAnalyzer(analyzerCode) ? analyzeGymSet(recordedSamples.current, analyzerCode) : null;
      const metrics = set?.metrics ?? {};
      const fps = frames.length > 0 ? Math.round((frames.length / MAX_RECORDING_SECONDS) * SAMPLE_EVERY_N_FRAMES * 10) / 10 : 10;
      const captureRes: any = await bffClient.post('/api/v1/athlete/biomech/captures', { school_id: schoolId, session_plan_id: sessionPlanId??null, enrollment_id: enrollmentId??null, analyzer_code: analyzerCode, block_index: blockIndex??null, source: sessionPlanId ? 'session' : 'voluntary' });
      const captureId: string = captureRes.data?.id ?? captureRes.id;
      await bffClient.patch(`/api/v1/athlete/biomech/captures/${captureId}/keypoints`, { keypoints: frames, fps, duration_seconds: Math.round(frames.length * SAMPLE_EVERY_N_FRAMES / fps), quality_score: frames.length > 10 ? 0.8 : 0.5 });
      const analyzeRes: any = await bffClient.post(`/api/v1/athlete/biomech/captures/${captureId}/analyze`, { metrics, rep_count: set?.reliable ? set.rep_count : null, reps: set?.reliable ? set.reps : undefined, is_assessment: false });
      const analysis = analyzeRes.data ?? analyzeRes;
      setFinalMetrics(metrics); setGymSet(set); setScoreInfo((analysis.metrics?.score as BiomechScore | undefined) ?? null); setFinalFlags(analysis.flags ?? []); setModalState('done');
      recordedSamples.current = [];
      onComplete({ captureId, analysisId: analysis.id, metrics, flags: analysis.flags ?? [], reps: set?.reliable ? set.reps : [] });
      toast({ title: '¡Captura completada! 📊', description: `${meta.label} analizado correctamente.` });
    } catch (err: any) {
      setErrorMsg(err?.message ?? 'Error al procesar la captura.'); setModalState('error');
    }
  };

  processRef.current = processAndSend;

  const handleClose = () => { cleanup(); recordedSamples.current = []; setVolleyAnalysis(null); setModalState('loading'); setFinalMetrics({}); setGymSet(null); setScoreInfo(null); setFinalFlags([]); setErrorMsg(''); setFacingMode('user'); onClose(); };
  const handleSwitchCamera = useCallback(() => {
    cleanup();
    setModalState('loading');
    setFacingMode(prev => prev === 'user' ? 'environment' : 'user');
  }, [cleanup]);
  const handleStartRecording = () => {
    recordedSamples.current = [];
    sourceFpsRef.current = streamRef.current?.getVideoTracks()[0]?.getSettings().frameRate ?? null;
    recordedFrames.current = []; frameCountRef.current = 0; isRecordingRef.current = true; recordingStart.current = performance.now(); setCountdown(MAX_RECORDING_SECONDS); setModalState('recording'); };

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validar que sea video
    if (!file.type.startsWith('video/')) {
      toast({ title: 'Archivo inválido', description: 'Solo se aceptan archivos de video.', variant: 'destructive' });
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const video = videoRef.current;
    if (!video) return;

    // Cargar el video subido en el mismo elemento de video
    video.srcObject = null;
    video.src = objectUrl;
    video.currentTime = 0;

    video.onloadedmetadata = async () => {
      if (video.duration > MAX_RECORDING_SECONDS + 2) {
        toast({
          title:       'Video muy largo',
          description: `El video debe ser de máximo ${MAX_RECORDING_SECONDS} segundos. El tuyo dura ${Math.round(video.duration)}s.`,
          variant:     'destructive',
        });
        URL.revokeObjectURL(objectUrl);
        return;
      }

      // Procesar igual que la grabación en vivo
      recordedFrames.current  = [];
      recordedSamples.current = [];
      sourceFpsRef.current    = null;
      frameCountRef.current   = 0;
      isRecordingRef.current  = true;
      recordingStart.current  = performance.now();
      setModalState('recording');
      if (isVolleyballAnalyzer(analyzerCode)) {
        // A 0,5× la inferencia alcanza a ver cada cuadro de un video de 60 fps; el tiempo de
        // cada muestra sale de video.currentTime, así que la velocidad no altera las métricas.
        video.playbackRate = 0.5;
        // fps reales del archivo: cuadros presentados / segundos de video transcurridos.
        const v = video as HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void) => number;
        };
        if (v.requestVideoFrameCallback) {
          let first: { mediaTime: number; presentedFrames: number } | null = null;
          const tick = (_now: number, meta: { mediaTime: number; presentedFrames: number }) => {
            first = first ?? meta;
            const dm = meta.mediaTime - first.mediaTime;
            if (dm > 0.5) sourceFpsRef.current = (meta.presentedFrames - first.presentedFrames) / dm;
            if (isRecordingRef.current) v.requestVideoFrameCallback!(tick);
          };
          v.requestVideoFrameCallback(tick);
        }
      }
      await video.play();

      // Detener automáticamente cuando termine el video
      video.onended = () => {
        URL.revokeObjectURL(objectUrl);
        triggerStop();
      };
    };
  };
  const handleRetry = () => {
    cleanup();
    setModalState('loading');
    setInitKey(k => k + 1);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-xl p-0 overflow-hidden border-border/50 shadow-2xl bg-background">
        <DialogHeader className="px-6 pt-5 pb-4 border-b bg-primary/5 shrink-0">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <Activity className="h-5 w-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <DialogTitle className="text-base font-black tracking-tight leading-tight">Captura Biomecánica</DialogTitle>
              <p className="text-xs text-muted-foreground font-medium mt-0.5 truncate">{meta.label} · SportMaps Body</p>
            </div>
            <Badge variant="outline" className="text-[9px] font-black uppercase tracking-widest border-primary/30 text-primary bg-primary/5 shrink-0">BETA</Badge>
          </div>
        </DialogHeader>

        <div className="p-5 space-y-4">
          {/* Loading */}
          {modalState === 'loading' && (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <div className="h-16 w-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center">
                <Loader2 className="h-8 w-8 text-primary animate-spin" />
              </div>
              <div className="text-center">
                <p className="font-bold text-base">Iniciando cámara</p>
                <p className="text-sm text-muted-foreground mt-1">Cargando modelo de detección de pose...</p>
              </div>
            </div>
          )}

          {/* Error */}
          {modalState === 'error' && (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <div className="h-16 w-16 rounded-2xl bg-destructive/10 flex items-center justify-center">
                <AlertTriangle className="h-8 w-8 text-destructive" />
              </div>
              <div className="text-center max-w-xs">
                <p className="font-bold text-base">Error</p>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{errorMsg}</p>
              </div>
              <Button onClick={handleRetry} variant="outline" className="gap-2 font-bold"><RefreshCw className="h-4 w-4" /> Reintentar</Button>
            </div>
          )}

          {/* Cámara */}
          <div
            className="space-y-4"
            style={{ display: ['ready','recording','processing'].includes(modalState) ? 'flex' : 'none', flexDirection: 'column' }}
          >
            {modalState === 'ready' && (
              <div className="space-y-3">
                {/* Toggle fuente */}
                <div className="flex rounded-xl border border-border/40 overflow-hidden p-0.5 bg-muted/20 gap-0.5">
                  <button
                    onClick={() => setCaptureSource('camera')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-colors ${
                      captureSource === 'camera'
                        ? 'bg-background shadow-sm text-primary'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Video className="h-3.5 w-3.5" />
                    Cámara en vivo
                  </button>
                  <button
                    onClick={() => setCaptureSource('upload')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-colors ${
                      captureSource === 'upload'
                        ? 'bg-background shadow-sm text-primary'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Subir video
                  </button>
                </div>

                {/* Tip de posición */}
                <div className="flex items-start gap-2.5 p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl">
                  <Camera className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-700 dark:text-amber-400 font-medium leading-relaxed">
                    {captureSource === 'upload'
                      ? `Sube un video de máximo ${MAX_RECORDING_SECONDS}s. ${meta.tip}`
                      : meta.tip}
                  </p>
                </div>
                {isVolley && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Brazo que golpea</span>
                      <div className="flex rounded-lg border border-border/40 overflow-hidden p-0.5 bg-muted/20 gap-0.5 ml-auto">
                        {([['auto', 'Auto'], ['right', 'Derecho'], ['left', 'Izquierdo']] as const).map(([v, label]) => (
                          <button
                            key={v}
                            onClick={() => setArmChoice(v)}
                            className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${armChoice === v ? 'bg-background shadow-sm text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                          >{label}</button>
                        ))}
                      </div>
                    </div>
                    <p className="text-[10px] text-muted-foreground leading-relaxed flex items-start gap-1.5">
                      <Info className="h-3 w-3 shrink-0 mt-0.5" />
                      El video se procesa en este dispositivo y no se guarda ni se sube. Solo se muestran las métricas en pantalla.
                    </p>
                  </div>
                )}
              </div>
            )}
            <div className="relative rounded-2xl overflow-hidden bg-black border border-border/40 shadow-xl aspect-video">
              {modalState === 'ready' && captureSource === 'camera' && (
                <button
                  onClick={handleSwitchCamera}
                  className="absolute top-3 right-3 z-10 h-9 w-9 rounded-full bg-black/60 border border-white/20 flex items-center justify-center hover:bg-black/80 transition-colors"
                  title={facingMode === 'user' ? 'Cambiar a cámara trasera' : 'Cambiar a cámara frontal'}
                >
                  <SwitchCamera className="h-4 w-4 text-white" />
                </button>
              )}
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                style={{
                  position:   'absolute',
                  width:      1,
                  height:     1,
                  visibility: 'hidden',
                }}
              />
              <canvas
                ref={canvasRef}
                className="w-full h-full object-contain"
                style={{ position: 'relative', zIndex: 1 }}
              />
              {modalState === 'recording' && (
                <div className="absolute inset-0 pointer-events-none">
                  <div className="absolute inset-0 border-2 border-red-500/70 rounded-2xl animate-pulse" />
                  <div className="absolute top-3 right-3 h-10 w-10 rounded-full bg-black/70 border border-red-500/60 flex items-center justify-center">
                    <span className="text-white font-black text-sm">{countdown}</span>
                  </div>
                  <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-black/60 px-2.5 py-1 rounded-full">
                    <div className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
                    <span className="text-white text-[10px] font-black uppercase tracking-widest">REC</span>
                  </div>
                  <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/10">
                    <div className="h-full bg-red-500 transition-all duration-1000 ease-linear" style={{ width: `${((MAX_RECORDING_SECONDS - countdown) / MAX_RECORDING_SECONDS) * 100}%` }} />
                  </div>
                </div>
              )}
              {modalState === 'processing' && (
                <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-3 rounded-2xl" style={{ zIndex: 10 }}>
                  <Loader2 className="h-8 w-8 text-primary animate-spin" />
                  <p className="text-white font-bold text-sm">Analizando movimiento...</p>
                  <p className="text-white/50 text-xs">Calculando métricas biomecánicas</p>
                </div>
              )}
            </div>
            {modalState === 'ready' && (
              <>
                {captureSource === 'camera' ? (
                  <Button
                    onClick={handleStartRecording}
                    className="w-full h-12 gap-2 font-black bg-primary hover:bg-primary/90 shadow-lg shadow-primary/20"
                  >
                    <Camera className="h-5 w-5" />
                    Iniciar captura · {MAX_RECORDING_SECONDS}s
                  </Button>
                ) : (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={handleVideoUpload}
                    />
                    <Button
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full h-12 gap-2 font-black bg-primary hover:bg-primary/90 shadow-lg shadow-primary/20"
                    >
                      <Upload className="h-5 w-5" />
                      Seleccionar video (máx {MAX_RECORDING_SECONDS}s)
                    </Button>
                  </>
                )}
              </>
            )}
            {modalState === 'recording' && (
              <Button onClick={triggerStop} variant="destructive" className="w-full h-12 gap-2 font-black">
                <Square className="h-4 w-4 fill-current" /> Detener grabación
              </Button>
            )}
          </div>

          {/* Done — voleibol (piloto: solo en pantalla, nada se guarda) */}
          {modalState === 'done' && isVolley && volleyAnalysis && (() => {
            const a = volleyAnalysis, m = a.metrics;
            const cards: Array<{ label: string; value: number | undefined; unit: string; hint?: string }> = [
              { label: 'Ángulo del codo en el contacto', value: m.elbow_angle_contact, unit: '°', hint: '180° = brazo recto' },
              { label: 'Extensión del brazo', value: m.arm_extension_contact, unit: '%', hint: '100% = brazo recto' },
              { label: 'Altura de salto', value: m.jump_height_cm, unit: ' cm', hint: m.jump_height_uncertainty_cm != null ? `± ${m.jump_height_uncertainty_cm} cm · por tiempo de vuelo` : 'por tiempo de vuelo' },
              { label: 'Tiempo de vuelo', value: m.flight_time_s, unit: ' s' },
            ];
            return (
              <div className="space-y-4">
                <div className={`flex items-center gap-3 p-4 rounded-xl border ${a.ok ? 'bg-green-500/10 border-green-500/20' : 'bg-amber-500/10 border-amber-500/20'}`}>
                  {a.ok ? <CheckCircle2 className="h-6 w-6 text-green-500 shrink-0" /> : <AlertTriangle className="h-6 w-6 text-amber-500 shrink-0" />}
                  <div>
                    <p className="font-bold text-sm">{a.ok ? 'Análisis listo' : 'No se pudo medir'}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {a.ok ? 'Resultado solo en pantalla: no se guardó nada, ni el video ni las métricas.' : 'Revisa las notas y vuelve a intentarlo.'}
                    </p>
                  </div>
                </div>
                {a.ok && (
                  <div className="grid grid-cols-2 gap-2">
                    {cards.map(c => (
                      <div key={c.label} className={`p-3 rounded-xl border ${c.value == null ? 'bg-muted/10 border-border/20 opacity-60' : 'bg-muted/30 border-border/30'}`}>
                        <p className="text-[9px] uppercase font-black tracking-widest text-muted-foreground">{c.label}</p>
                        <p className="font-black text-lg text-primary mt-0.5 leading-none">
                          {c.value == null ? '—' : <>{c.value}<span className="text-xs font-normal text-muted-foreground">{c.unit}</span></>}
                        </p>
                        {c.value != null && c.hint && <p className="text-[9px] text-muted-foreground mt-1">{c.hint}</p>}
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-[10px] text-muted-foreground">
                  {a.hittingArm && <>Brazo: <b>{a.hittingArm === 'right' ? 'derecho' : 'izquierdo'}</b> ({a.hittingArmSource === 'auto' ? 'automático' : 'indicado'}) · </>}
                  {a.contactTimeS != null && <>contacto en {a.contactTimeS} s · </>}
                  {m.frames_analyzed} cuadros · <b>{a.fps} fps</b> analizados{a.sourceFps ? <> · {a.sourceFps} fps del video</> : null}
                </p>
                {a.notes.length > 0 && (
                  <div className="space-y-1.5">
                    {a.notes.map((n, i) => (
                      <div key={i} className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs leading-relaxed ${n.level === 'warn' ? 'bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-400' : 'bg-muted/20 border-border/30 text-muted-foreground'}`}>
                        {n.level === 'warn' ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" /> : <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
                        <span>{n.text}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <Button onClick={() => { setVolleyAnalysis(null); handleRetry(); }} variant="outline" className="flex-1 h-11 font-bold gap-2"><RefreshCw className="h-4 w-4" /> Analizar otro</Button>
                  <Button onClick={handleClose} className="flex-1 h-11 font-black gap-2"><Zap className="h-4 w-4" /> Listo</Button>
                </div>
              </div>
            );
          })()}

          {/* Done */}
          {modalState === 'done' && !isVolley && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 p-4 bg-green-500/10 border border-green-500/20 rounded-xl">
                <CheckCircle2 className="h-6 w-6 text-green-500 shrink-0" />
                <div>
                  <p className="font-bold text-sm">Captura completada</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Guardado correctamente. Tu coach puede revisar el análisis.</p>
                </div>
              </div>
              {finalFlags.length > 0 && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl space-y-2">
                  <p className="text-[10px] uppercase font-black tracking-widest text-amber-600 dark:text-amber-400">Puntos a mejorar</p>
                  {finalFlags.map((flag, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className={`h-2 w-2 rounded-full shrink-0 ${flag.severity === 'critical' ? 'bg-red-500' : 'bg-amber-500'}`} />
                      <p className="text-xs font-medium capitalize">{flag.metric.replace(/_/g, ' ')}</p>
                      <Badge variant="outline" className={`ml-auto text-[9px] font-bold ${flag.severity === 'critical' ? 'border-red-500/30 text-red-500' : 'border-amber-500/30 text-amber-600'}`}>{flag.severity}</Badge>
                    </div>
                  ))}
                </div>
              )}
              {gymSet && (
                gymSet.reliable ? (
                  <div className="space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      {gymSet.rep_count} {gymSet.rep_count === 1 ? 'repetición detectada' : 'repeticiones detectadas'}
                    </p>
                    <div className="rounded-xl border border-border/30 overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/40 text-[9px] uppercase tracking-widest text-muted-foreground">
                          <tr>
                            <th className="py-1.5 px-2 text-left">#</th>
                            <th className="py-1.5 px-2 text-right">Ida (s)</th>
                            <th className="py-1.5 px-2 text-right">Pausa (s)</th>
                            <th className="py-1.5 px-2 text-right">Vuelta (s)</th>
                            <th className="py-1.5 px-2 text-right">Velocidad</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gymSet.reps.map(r => (
                            <tr key={r.index} className="border-t border-border/20">
                              <td className="py-1.5 px-2 font-bold">{r.index}</td>
                              <td className="py-1.5 px-2 text-right tabular-nums">{r.to_peak_s}</td>
                              <td className="py-1.5 px-2 text-right tabular-nums">{r.hold_s}</td>
                              <td className="py-1.5 px-2 text-right tabular-nums">{r.from_peak_s}</td>
                              <td className="py-1.5 px-2 text-right tabular-nums">{r.speed_drop_pct > 0 ? `−${r.speed_drop_pct}%` : r.index === 1 ? 'base' : '='}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {gymSet.incompleteAtEnd && <p className="text-[10px] text-muted-foreground">La última repetición quedó a medias y no se cuenta.</p>}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground p-3 bg-muted/30 rounded-xl border border-border/30">
                    No pudimos separar las repeticiones con seguridad
                    {gymSet.reason === 'senal_plana' ? ' (casi no hubo movimiento)' : gymSet.reason === 'baja_confianza' ? ' (el movimiento no fue lo bastante claro)' : ''}.
                    Para mejorar: cámara fija, cuerpo completo a la vista y buena luz. Las métricas de abajo siguen siendo válidas.
                  </p>
                )
              )}
              {scoreInfo && Array.isArray(scoreInfo.breakdown) && scoreInfo.breakdown.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Cómo te fue</p>
                  <div className="space-y-1">
                    {scoreInfo.breakdown.map(b => (
                      <div key={b.metric} className="flex items-center gap-2 text-xs">
                        <span className={b.ok ? 'text-green-500' : 'text-amber-500'}>{b.ok ? '✓' : '✗'}</span>
                        <span className="font-medium">{b.etiqueta}</span>
                      </div>
                    ))}
                  </div>
                  {scoreInfo.tip && <p className="text-xs p-3 rounded-xl bg-primary/5 border border-primary/15 leading-snug">💡 {scoreInfo.tip}</p>}
                </div>
              )}
              {Object.keys(finalMetrics).length > 0 && (
                <div className="space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Métricas registradas</p>
                  <div className="grid grid-cols-2 gap-2">
                    {Object.entries(finalMetrics).map(([key, value]) => (
                      <div key={key} className="p-3 bg-muted/30 rounded-xl border border-border/30">
                        <p className="text-[9px] uppercase font-black tracking-widest text-muted-foreground truncate">{key.replace(/_/g, ' ')}</p>
                        <p className="font-black text-lg text-primary mt-0.5 leading-none">{value}<span className="text-xs font-normal text-muted-foreground ml-1">{key.includes('angle')||key.includes('extension')||key.includes('rom') ? '°' : ''}</span></p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[10px] text-muted-foreground text-center px-2 leading-relaxed">⚠️ Métricas orientativas con cámara única (±5–10°). No reemplazan diagnóstico clínico.</p>
              <Button onClick={handleClose} className="w-full h-11 font-black gap-2"><Zap className="h-4 w-4" /> Listo</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
