/** Physics is a separate chunk: it is only needed once the ride starts. */
export async function loadRapier() {
  return (await import('@dimforge/rapier3d')).default;
}
