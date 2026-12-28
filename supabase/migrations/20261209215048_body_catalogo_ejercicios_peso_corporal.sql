-- Body F1-bis: catálogo de ejercicios que se graban sin máquina (flexión, sentadilla libre,
-- zancada, dominada) y de barra (peso muerto, push press). Spec: docs/specs/body-analisis-por-repeticion-multideporte.md §10.
-- SOLO DATOS (sin DDL): no recarga el esquema de PostgREST, no cambia GRANT ni RLS.
-- Idempotente: ON CONFLICT DO NOTHING; los umbrales se pueden editar después sin migración.

BEGIN;

INSERT INTO public.exercise_analyzers (code, name, description, key_landmarks, metrics, thresholds) VALUES
('squat', 'Sentadilla', 'Sentadilla libre o con barra, de frente: profundidad, valgo de rodilla y simetría de cadera',
  ARRAY['23','24','25','26','27','28'], '["knee_valgus_angle","squat_depth","hip_symmetry"]'::jsonb,
  '{"knee_valgus_threshold_deg":40,"min_squat_depth_ratio":0.6}'::jsonb),
('pushup', 'Flexión de pecho', 'Flexiones de lado: recorrido del codo y línea del cuerpo (cadera caída o en alto)',
  ARRAY['11','12','13','14','15','16','23','24','27','28'], '["min_elbow_angle","elbow_rom","body_line_deviation","bilateral_symmetry"]'::jsonb,
  '{"max_min_elbow_angle_deg":100,"min_elbow_rom_deg":60,"max_body_line_deviation_deg":20}'::jsonb),
('lunge', 'Zancada', 'Zancada de lado: flexión de la rodilla delantera e inclinación del torso',
  ARRAY['11','12','23','24','25','26','27','28'], '["min_knee_angle","torso_lean"]'::jsonb,
  '{"max_min_knee_angle_deg":110,"max_torso_lean_deg":25}'::jsonb),
('pullup', 'Dominada', 'Dominada de frente o de lado: rango del codo y balanceo del cuerpo',
  ARRAY['11','12','13','14','15','16','23','24'], '["elbow_rom","body_swing"]'::jsonb,
  '{"min_elbow_rom_deg":90,"max_body_swing":8}'::jsonb),
('deadlift', 'Peso muerto', 'Peso muerto de lado: ángulo del torso durante el levantamiento y cierre de cadera',
  ARRAY['11','12','23','24','25','26'], '["min_torso_angle","lockout_hip_angle"]'::jsonb,
  '{"min_torso_angle_deg":60,"min_lockout_hip_angle_deg":165}'::jsonb),
('push_press', 'Push press', 'Push press de lado: flexión de rodilla (dip), cierre del codo e inclinación del torso',
  ARRAY['11','12','13','14','15','16','23','24','25','26','27','28'], '["min_knee_angle","lockout_elbow_angle","torso_lean"]'::jsonb,
  '{"min_lockout_elbow_angle_deg":165,"max_torso_lean_deg":20}'::jsonb)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.exercise_analyzer_mappings (analyzer_code, name_pattern)
SELECT v.code, v.pat FROM (VALUES
  ('squat','sentadilla'),('squat','squat'),('squat','back squat'),('squat','front squat'),
  ('pushup','flexion'),('pushup','flexiones'),('pushup','push up'),('pushup','push-up'),('pushup','pushup'),
  ('lunge','zancada'),('lunge','lunge'),('lunge','desplante'),
  ('pullup','dominada'),('pullup','pull up'),('pullup','pull-up'),('pullup','chin up'),
  ('deadlift','peso muerto'),('deadlift','deadlift'),
  ('push_press','push press')
) AS v(code, pat)
WHERE NOT EXISTS (
  SELECT 1 FROM public.exercise_analyzer_mappings m
  WHERE m.analyzer_code = v.code AND m.name_pattern = v.pat AND m.wger_id IS NULL
);

COMMIT;
