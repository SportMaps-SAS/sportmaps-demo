import { describe, expect, it } from 'vitest';
import { getStepsForRole } from './getStepsForRole';
import { isSchoolTypeValue, SCHOOL_TYPE_OPTIONS } from '@/lib/schoolTypes';

const base = {
  has_school: true, has_branches: false, has_teams: false, has_plans: false,
  has_staff: false, has_students: false, payment_setup_completed: false,
};

describe('getStepsForRole — escuela («Te falta»)', () => {
  it('cada paso abre el asistente en su paso (?paso=<id del asistente>)', () => {
    const pasos = getStepsForRole('school', { ...base, business_model: 'both' });
    expect(pasos.map((p) => [p.id, p.href])).toEqual([
      ['confirm_branch', '/onboarding/school?paso=branch'],
      ['create_team', '/onboarding/school?paso=team'],
      ['create_plan', '/onboarding/school?paso=plan'],
      ['invite_staff', '/onboarding/school?paso=coach'],
      ['add_student', '/onboarding/school?paso=student'],
      ['setup_payments', '/onboarding/school?paso=payments'],
    ]);
  });
  it('sin modelo elegido pide el paso «Modelo»', () => {
    const pasos = getStepsForRole('school', base);
    expect(pasos.find((p) => p.id === 'choose_model')?.href).toBe('/onboarding/school?paso=model');
  });
  it('los pasos hechos llegan marcados desde get_onboarding_status', () => {
    const pasos = getStepsForRole('school', { ...base, business_model: 'teams', has_branches: true, has_staff: true, payment_setup_completed: true });
    const hechos = Object.fromEntries(pasos.map((p) => [p.id, p.completed]));
    expect(hechos).toMatchObject({ confirm_branch: true, create_team: false, invite_staff: true, add_student: false, setup_payments: true });
  });
  it('sin escuela, el único paso es registrarla (sin prometer logo)', () => {
    const pasos = getStepsForRole('school', { ...base, has_school: false });
    expect(pasos).toHaveLength(1);
    expect(pasos[0]).toMatchObject({ id: 'create_school', href: '/setup/school', description: 'Nombre, tipo y deporte.' });
  });
});

describe('tipos de organización', () => {
  it('solo los cuatro valores que aceptan handle_new_user y crear_mi_escuela', () => {
    expect(SCHOOL_TYPE_OPTIONS.map((o) => o.value)).toEqual(['escuela', 'club', 'academy', 'gimnasio']);
    expect(isSchoolTypeValue('club')).toBe(true);
    expect(isSchoolTypeValue('venue')).toBe(false);
    expect(isSchoolTypeValue('')).toBe(false);
    expect(isSchoolTypeValue(undefined)).toBe(false);
  });
});
