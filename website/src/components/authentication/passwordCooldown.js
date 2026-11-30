// Only a server rejection starts a cooldown. The database remains the authority.
const cooldownMessage = /^Too many failed sign-in attempts\. Try again in (\d+) seconds\.$/;

export function passwordCooldownUntil(error, now = Date.now()) {
  const match = cooldownMessage.exec(error?.message || '');
  const seconds = Number(match?.[1]);
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 900 ? now + seconds * 1000 : 0;
}

export function formatPasswordCooldown(seconds) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
