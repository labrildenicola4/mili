import type { NormalizedSoccerEvent, SoccerFieldThird, SoccerLane } from './types';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function inferTeamAttackingLeftToRight(isHomeTeam: boolean, minute: number | null): boolean {
  const firstHalf = minute == null || minute <= 45;
  return firstHalf ? isHomeTeam : !isHomeTeam;
}

export function normalizeXForTeamPerspective(
  x: number | null,
  isHomeTeam: boolean,
  minute: number | null,
): number | null {
  if (x == null) return null;
  return inferTeamAttackingLeftToRight(isHomeTeam, minute) ? x : round1(100 - x);
}

export function normalizeYForTeamPerspective(
  y: number | null,
  isHomeTeam: boolean,
  minute: number | null,
): number | null {
  if (y == null) return null;
  return inferTeamAttackingLeftToRight(isHomeTeam, minute) ? y : round1(100 - y);
}

export function getFieldThird(x: number | null): SoccerFieldThird | null {
  if (x == null) return null;
  if (x < 33.34) return 'defensive_third';
  if (x < 66.67) return 'middle_third';
  return 'attacking_third';
}

export function getLane(y: number | null): SoccerLane | null {
  if (y == null) return null;
  if (y < 33.34) return 'left';
  if (y < 66.67) return 'center';
  return 'right';
}

export function isCompletedPass(event: NormalizedSoccerEvent): boolean {
  const detail = String(event.detail || '').toLowerCase();
  const outcome = String(event.outcome || '').toLowerCase();
  if (detail.includes('incomplete') || detail.includes('missed')) return false;
  if (outcome.includes('incomplete') || outcome.includes('fail') || outcome.includes('lost')) return false;
  return true;
}

export function isProgressivePass(event: NormalizedSoccerEvent): boolean {
  if (event.eventType !== 'pass') return false;
  const startX = normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute);
  const endX = normalizeXForTeamPerspective(event.endX, event.isHomeTeam, event.minute);
  if (startX == null || endX == null) return false;
  if (endX <= startX) return false;

  const delta = endX - startX;
  if (startX < 33.34) return delta >= 15;
  if (startX < 66.67) return delta >= 10;
  return delta >= 5 && endX >= 83;
}

export function isProgressiveCarry(event: NormalizedSoccerEvent): boolean {
  if (event.eventType !== 'carry') return false;
  const startX = normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute);
  const endX = normalizeXForTeamPerspective(event.endX, event.isHomeTeam, event.minute);
  if (startX == null || endX == null) return false;
  if (endX <= startX) return false;

  const delta = endX - startX;
  if (startX < 33.34) return delta >= 15;
  if (startX < 66.67) return delta >= 10;
  return delta >= 5 && endX >= 83;
}

export function getProgressiveForwardDistance(event: NormalizedSoccerEvent): number | null {
  const startX = normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute);
  const endX = normalizeXForTeamPerspective(event.endX, event.isHomeTeam, event.minute);
  if (startX == null || endX == null) return null;
  return round1(endX - startX);
}
