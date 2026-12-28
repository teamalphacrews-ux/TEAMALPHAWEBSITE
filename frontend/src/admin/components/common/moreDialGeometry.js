// Angles start at six o'clock and increase towards the left. Keep up to
// three items within thumb reach. Larger menus use the entire circumference.
export function dialAngle(index, count) {
  const step = Math.min(90, 360 / Math.max(1, count));
  return ((count - 1) / 2 - index) * step;
}

// Keep a continuous angle when passing twelve o'clock, including after
// several turns. CSS can then animate the short way between adjacent icons.
export function nearestRotation(from, angle) {
  return angle + 360 * Math.round((from - angle) / 360);
}

export function dialPoint(x, y, diameter, count) {
  if (count < 2 || diameter <= 0 || Math.hypot(x, y) <= diameter * .24) return null;
  const limit = dialAngle(0, count);
  const angle = Math.atan2(-x, y) * 180 / Math.PI;
  // No accidental changes in the unused part of a restricted menu or
  // exactly on the seam between the first and last icons.
  if (Math.abs(angle) > (count < 4 ? limit + 24 : 177)) return null;
  const rotation = count < 4 ? Math.max(-limit, Math.min(limit, angle)) : angle;
  const step = limit - dialAngle(1, count);
  const index = Math.floor((limit - rotation) / step + .5);
  return { rotation, index };
}
