import { describe, expect, it } from 'vitest';
import { BLOCK_COMMAND_TYPES, buildBlockCommand, computeIsBlocked, devicesForBlock } from './accessBlockMechanism';

const ENTRADA = 'dev-entrada';
const SALIDA = 'dev-salida';
const cmd = (device_id: string, command_type: string, pin: number, executed_at: string, extra: object = {}) =>
  ({ device_id, command_type, metadata: { pin, ...extra }, executed_at });

describe('buildBlockCommand', () => {
  it('delete_restore: block_user_sdk / restore_user_sdk con el PIN', () => {
    expect(buildBlockCommand('delete_restore', 4, 'block')).toEqual({ command_type: 'block_user_sdk', metadata: { pin: 4 } });
    expect(buildBlockCommand('delete_restore', 4, 'unblock')).toEqual({ command_type: 'restore_user_sdk', metadata: { pin: 4 } });
  });
  it('los otros mecanismos no cambian', () => {
    expect(buildBlockCommand('disable', 7, 'block').command_type).toBe('disable_user');
    expect(buildBlockCommand('disable', 7, 'unblock').command_type).toBe('enable_user');
    expect(buildBlockCommand('group', 7, 'block')).toEqual({ command_type: 'set_group', metadata: { pin: 7, group: 2 } });
    expect(buildBlockCommand('group', 7, 'unblock')).toEqual({ command_type: 'set_group', metadata: { pin: 7, group: 1 } });
  });
  it('conserva metadata extra', () => {
    expect(buildBlockCommand('delete_restore', 4, 'block', { reason: 'overdue_auto' }).metadata).toEqual({ pin: 4, reason: 'overdue_auto' });
  });
  it('los tipos nuevos cuentan como órdenes de bloqueo', () => {
    expect(BLOCK_COMMAND_TYPES).toContain('block_user_sdk');
    expect(BLOCK_COMMAND_TYPES).toContain('restore_user_sdk');
  });
});

describe('devicesForBlock', () => {
  const devices = [{ id: ENTRADA, direction: 'entry' }, { id: SALIDA, direction: 'exit' }];
  it('delete_restore: SOLO el lector de entrada (la salida nunca se bloquea)', () => {
    expect(devicesForBlock('delete_restore', devices)).toEqual([{ id: ENTRADA, direction: 'entry' }]);
  });
  it('disable y group: todos los lectores, como antes', () => {
    expect(devicesForBlock('disable', devices)).toHaveLength(2);
    expect(devicesForBlock('group', devices)).toHaveLength(2);
  });
  it('delete_restore sin lector de entrada: lista vacía (el endpoint responde 404)', () => {
    expect(devicesForBlock('delete_restore', [{ id: SALIDA, direction: 'exit' }])).toEqual([]);
  });
});

describe('computeIsBlocked con delete_restore', () => {
  const soloEntrada = [ENTRADA];

  it('bloqueado si la última orden ejecutada en la entrada fue block_user_sdk', () => {
    const f = computeIsBlocked('delete_restore', [cmd(ENTRADA, 'block_user_sdk', 4, '2026-12-13T16:00:00Z')], soloEntrada);
    expect(f(4)).toBe(true);
  });
  it('restaurado si la última fue restore_user_sdk (llegan ordenadas de más nueva a más vieja)', () => {
    const f = computeIsBlocked('delete_restore', [
      cmd(ENTRADA, 'restore_user_sdk', 4, '2026-12-13T17:00:00Z'),
      cmd(ENTRADA, 'block_user_sdk', 4, '2026-12-13T16:00:00Z'),
    ], soloEntrada);
    expect(f(4)).toBe(false);
  });
  it('sin ninguna orden ejecutada: no está bloqueado', () => {
    expect(computeIsBlocked('delete_restore', [], soloEntrada)(4)).toBe(false);
  });
  it('un PIN no afecta a otro', () => {
    const f = computeIsBlocked('delete_restore', [cmd(ENTRADA, 'block_user_sdk', 4, '2026-12-13T16:00:00Z')], soloEntrada);
    expect(f(5)).toBe(false);
  });
  it('una orden del lector de SALIDA no cuenta cuando solo se evalúa la entrada', () => {
    const f = computeIsBlocked('delete_restore', [cmd(SALIDA, 'block_user_sdk', 4, '2026-12-13T16:00:00Z')], soloEntrada);
    expect(f(4)).toBe(false);
  });
  it('sin lectores activos: nunca bloqueado', () => {
    expect(computeIsBlocked('delete_restore', [cmd(ENTRADA, 'block_user_sdk', 4, '2026-12-13T16:00:00Z')], [])(4)).toBe(false);
  });
  it('las órdenes del mecanismo viejo no cuentan como bloqueo en delete_restore', () => {
    const f = computeIsBlocked('delete_restore', [cmd(ENTRADA, 'disable_user', 4, '2026-12-13T16:00:00Z')], soloEntrada);
    expect(f(4)).toBe(false);
  });
});

describe('computeIsBlocked: los mecanismos anteriores siguen igual', () => {
  it('disable: exige TODOS los lectores activos', () => {
    const cmds = [cmd(ENTRADA, 'disable_user', 9, '2026-12-13T16:00:00Z')];
    expect(computeIsBlocked('disable', cmds, [ENTRADA])(9)).toBe(true);
    expect(computeIsBlocked('disable', cmds, [ENTRADA, SALIDA])(9)).toBe(false);
  });
  it('group: solo Grupo 2 bloquea', () => {
    expect(computeIsBlocked('group', [cmd(ENTRADA, 'set_group', 9, '2026-12-13T16:00:00Z', { group: 2 })], [ENTRADA])(9)).toBe(true);
    expect(computeIsBlocked('group', [cmd(ENTRADA, 'set_group', 9, '2026-12-13T16:00:00Z', { group: 1 })], [ENTRADA])(9)).toBe(false);
  });
});
