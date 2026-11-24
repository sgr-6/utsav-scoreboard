/**
 * Which of the laptop's addresses phones can use to reach the show server.
 *
 * Two kinds are offered:
 *  - "hotspot": the laptop's own hotspot. Windows Mobile Hotspot runs on a virtual adapter
 *    named "Local Area Connection* N" at 192.168.137.1; Linux NetworkManager hotspots use
 *    10.42.0.1; macOS Internet Sharing uses a "bridgeN" adapter. Phones join this network.
 *  - "wifi": the laptop's Wi-Fi client address. Works only for phones on the same Wi-Fi.
 *
 * Ethernet, VPN, virtual-machine and link-local (169.254.x.x) addresses are never offered.
 * `override` (SHOW_LAN_INTERFACE) names the one interface to use instead of these rules.
 */

const WIRELESS_INTERFACE = /^(wl|wlan)|wi-?fi|wireless/i;
const WINDOWS_HOTSPOT_INTERFACE = /^local area connection\*/i;
const MAC_SHARING_INTERFACE = /^bridge\d+$/i;
const HOTSPOT_SUBNETS = [/^192\.168\.137\./, /^10\.42\.0\./];

function isLinkLocal(address) {
  return address.startsWith("169.254.");
}

export function classifyInterface(name, address) {
  if (HOTSPOT_SUBNETS.some((subnet) => subnet.test(address))) return "hotspot";
  if (WINDOWS_HOTSPOT_INTERFACE.test(name) || MAC_SHARING_INTERFACE.test(name)) return "hotspot";
  if (WIRELESS_INTERFACE.test(name)) return "wifi";
  return null;
}

/** interfaces: the shape of os.networkInterfaces(). Hotspot addresses come first. */
export function phoneAddresses(interfaces, override = "") {
  const seen = new Set();
  const found = [];
  for (const [name, list] of Object.entries(interfaces || {})) {
    for (const iface of list || []) {
      const family = iface.family === 4 ? "IPv4" : iface.family;
      if (family !== "IPv4" || iface.internal || isLinkLocal(iface.address) || seen.has(iface.address)) continue;
      const kind = override ? (name === override ? classifyInterface(name, iface.address) || "wifi" : null) : classifyInterface(name, iface.address);
      if (!kind) continue;
      seen.add(iface.address);
      found.push({ address: iface.address, kind, name });
    }
  }
  const rank = { hotspot: 0, wifi: 1 };
  return found.sort((a, b) => rank[a.kind] - rank[b.kind] || a.address.localeCompare(b.address, "en", { numeric: true }));
}
