import { describe, expect, it } from "vitest";
import { phoneAddresses, classifyInterface } from "../src/show/network.js";
import { encodeQr, formatBits, qrSvg, rsDivisor, rsRemainder } from "../src/util/qrcode.js";

const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });

/* A small independent reader for versions 1-6 at level M: format bits, unmask, zigzag,
   de-interleave, Reed-Solomon syndromes, then the byte-mode payload. */
function readBack(m) {
  const size = m.length;
  const version = (size - 17) / 4;
  const bit = (x, y) => (m[y][x] ? 1 : 0);
  let format = 0;
  for (let i = 0; i <= 5; i++) format |= bit(8, i) << i;
  format |= (bit(8, 7) << 6) | (bit(8, 8) << 7) | (bit(7, 8) << 8);
  for (let i = 9; i < 15; i++) format |= bit(14 - i, 8) << i;
  let second = 0;
  for (let i = 0; i < 8; i++) second |= bit(size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i++) second |= bit(8, size - 15 + i) << i;
  expect(second).toBe(format);
  const mask = [...Array(8).keys()].find((k) => formatBits(k) === format);
  expect(mask).toBeDefined();

  // Function areas, worked out from the spec's layout rather than the encoder.
  const reserved = (x, y) => {
    if (x === 6 || y === 6) return true;
    if ((x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8)) return true;
    if (version >= 2) {
      const c = size - 7;
      if (Math.abs(x - c) <= 2 && Math.abs(y - c) <= 2) return true;
    }
    return false;
  };
  const masks = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const bits = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let k = 0; k < size; k++) {
      const y = upward ? size - 1 - k : k;
      for (const x of [col, col - 1]) {
        if (!reserved(x, y)) bits.push(bit(x, y) ^ (masks[mask](x, y) ? 1 : 0));
      }
    }
    upward = !upward;
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // Level M, versions 1-6: [blocks, ecc per block]. All blocks equal length here.
  const [blocks, ecc] = [null, [1, 10], [1, 16], [1, 26], [2, 18], [2, 24], [4, 16]][version];
  const per = bytes.length / blocks | 0;
  const split = Array.from({ length: blocks }, (_, b) => Array.from({ length: per }, (_, i) => bytes[i * blocks + b]));
  for (const block of split) {
    // Every syndrome of a valid codeword is zero: evaluate the block polynomial at a^0..a^(ecc-1).
    let alpha = 1;
    for (let s = 0; s < ecc; s++) {
      let acc = 0;
      for (const c of block) acc = gfMul(acc, alpha) ^ c;
      expect(acc).toBe(0);
      alpha = gfMul(alpha, 2);
    }
  }
  const data = split.flatMap((block) => block.slice(0, per - ecc));
  const stream = data.flatMap((byte) => [...Array(8)].map((_, i) => (byte >> (7 - i)) & 1));
  const read = (from, n) => stream.slice(from, from + n).reduce((a, b) => (a << 1) | b, 0);
  expect(read(0, 4)).toBe(0b0100);
  const length = read(4, 8);
  return new TextDecoder().decode(Uint8Array.from({ length }, (_, i) => read(12 + i * 8, 8)));
}

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

describe("phone addresses", () => {
  it("finds the Windows Mobile Hotspot adapter and lists it before Wi-Fi", () => {
    const found = phoneAddresses({
      "Wi-Fi": [v4("10.212.242.129")],
      "Local Area Connection* 10": [v4("192.168.137.1")],
      "Loopback Pseudo-Interface 1": [v4("127.0.0.1", true)],
    });
    expect(found).toEqual([
      { address: "192.168.137.1", kind: "hotspot", name: "Local Area Connection* 10" },
      { address: "10.212.242.129", kind: "wifi", name: "Wi-Fi" },
    ]);
  });

  it("finds the hotspot when the laptop is on no Wi-Fi network", () => {
    expect(phoneAddresses({ "Local Area Connection* 2": [v4("192.168.137.1")] }).map((a) => a.address)).toEqual(["192.168.137.1"]);
  });

  it("skips link-local, IPv6, Ethernet and VPN addresses", () => {
    const found = phoneAddresses({
      "Local Area Connection* 1": [v4("169.254.10.2"), { family: "IPv6", address: "fe80::1", internal: false }],
      Ethernet: [v4("192.168.1.20")],
      "vEthernet (WSL)": [v4("172.20.0.1")],
      wlan0: [v4("192.168.1.44")],
    });
    expect(found.map((a) => a.address)).toEqual(["192.168.1.44"]);
  });

  it("classifies Linux and macOS hotspots", () => {
    expect(classifyInterface("wlp2s0", "10.42.0.1")).toBe("hotspot");
    expect(classifyInterface("bridge100", "192.168.2.1")).toBe("hotspot");
    expect(classifyInterface("en0", "192.168.2.5")).toBe(null);
  });

  it("uses only the named interface when SHOW_LAN_INTERFACE is set", () => {
    const interfaces = { Ethernet: [v4("192.168.1.20")], "Wi-Fi": [v4("10.0.0.5")] };
    expect(phoneAddresses(interfaces, "Ethernet").map((a) => a.address)).toEqual(["192.168.1.20"]);
  });
});

describe("offline QR encoder", () => {
  it("produces the standard format information for level M", () => {
    // ISO/IEC 18004 table C.1, level M.
    expect(formatBits(0).toString(2).padStart(15, "0")).toBe("101010000010010");
    expect(formatBits(5).toString(2).padStart(15, "0")).toBe("100000011001110");
    expect(formatBits(7).toString(2).padStart(15, "0")).toBe("100101010100000");
  });

  it("computes Reed-Solomon codewords matching the published HELLO WORLD 1-M example", () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(rsRemainder(data, rsDivisor(10))).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it("sizes the symbol to the text and keeps finder patterns intact", () => {
    const url = "http://192.168.137.1:8787/#/control";
    const modules = encodeQr(url);
    expect(modules.length).toBe(29); // 35 bytes + header fit version 3 at level M (44 data codewords)
    expect(encodeQr("x".repeat(60)).length).toBe(33); // version 4 (64 data codewords at M)
    expect(encodeQr("x".repeat(63)).length).toBe(37); // one byte past version 4 -> version 5
    for (const [x, y] of [[0, 0], [modules.length - 7, 0], [0, modules.length - 7]]) {
      expect(modules[y][x]).toBe(true);
      expect(modules[y + 1][x + 1]).toBe(false);
      expect(modules[y + 3][x + 3]).toBe(true);
    }
    expect(modules[modules.length - 8][8]).toBe(true); // dark module
  });

  it("reads back to the original URL like a scanner would", () => {
    for (const url of ["http://192.168.137.1:8787/#/control", "http://192.168.137.1:8787/#/judge?seat=front-row-left-01"]) {
      expect(readBack(encodeQr(url))).toBe(url);
    }
  });

  it("renders an SVG and refuses text that does not fit", () => {
    expect(qrSvg("http://10.0.0.1:8787/#/control", { label: "Controller <QR>" })).toMatch(/^<svg[^>]+aria-label="Controller &lt;QR&gt;"/);
    expect(() => encodeQr("x".repeat(400))).toThrow(/too long/);
  });
});
