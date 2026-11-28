export function hostLabel(host: { name: string; friendlyName?: string | null }): string {
  const friendly = host.friendlyName?.trim();
  return friendly ? `${friendly} (${host.name})` : host.name;
}
