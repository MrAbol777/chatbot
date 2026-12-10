export function getWelcomeName(name?: string | null): string {
  // Keep the profile's spelling and isolate its direction in the component.
  return name?.trim().split(/\s+/)[0] || '';
}
