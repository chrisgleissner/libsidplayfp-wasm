import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";

import { ensureHvscFixtures } from "../scripts/hvsc-fixtures.mjs";
import loadLibsidplayfp, { SidAudioEngine } from "../src/index.js";

/**
 * SID file version 5 adds up to 15 chips, a stereo placement and an FM chip.
 * HVSC #86 is the first release with such files, and every one of them must load
 * and sound in both engines.
 */
const { edge, representative } = await ensureHvscFixtures();
const v5 = edge.filter((entry: { header: { version: number } }) => entry.header.version === 5);

/** Declares the 6581 and uses its filter, which is what the capacitors belong to. */
const old6581 = representative.find((entry: { relativePath: string }) => entry.relativePath.endsWith("/Universe.sid"))!;
const byName = (name: string) => {
  const entry = v5.find((candidate: { relativePath: string }) => candidate.relativePath.endsWith(`/${name}`));
  if (!entry) throw new Error(`HVSC does not hold ${name}`);
  return entry;
};

describe.each(["residfp", "sidlite"] as const)("SID file version 5: %s", (engine) => {
  it("plays every version 5 file of the collection with all of its chips", async () => {
    expect(v5.length).toBe(29);
    for (const { absolutePath, relativePath, header } of v5) {
      const player = new SidAudioEngine({ engine, stereo: true });
      try {
        await player.loadSidBuffer(new Uint8Array(await readFile(absolutePath)));
        const info = player.getTuneInfo()!;
        expect({ relativePath, chips: info.sidChips, fmOpl: info.fmOpl }).toEqual({
          relativePath,
          chips: header.chips,
          fmOpl: header.fmOpl,
        });
        expect(player.getInstalledSids()).toBe(header.chips);
        expect(player.getEngineInfo()!.installedOpl).toBe(header.fmOpl);

        const pcm = await player.renderSeconds(4);
        expect({ relativePath, silent: pcm.every((sample) => sample === pcm[0]) }).toEqual({
          relativePath,
          silent: false,
        });
      } finally {
        player.dispose();
      }
    }
  }, 240_000);

  it("reports the chip addresses and the requested stereo placement", async () => {
    const player = new SidAudioEngine({ engine });
    try {
      await player.loadSidBuffer(new Uint8Array(await readFile(byName("Crocketts_Theme_8SID.sid").absolutePath)));
      const info = player.getTuneInfo()!;
      // Layout 4 steps by $20 and $60 in turn.
      expect(info.sidChipBases).toEqual([0xd400, 0xd420, 0xd480, 0xd4a0, 0xd500, 0xd520, 0xd580, 0xd5a0]);
      expect(info.sidPanning).toHaveLength(8);
      expect(info.hasPanning).toBe(true);
    } finally {
      player.dispose();
    }
  }, 60_000);

  it("selects the FM chip through the emulation config", async () => {
    const player = new SidAudioEngine({ engine });
    try {
      await player.loadSidBuffer(new Uint8Array(await readFile(byName("FMSid_FM.sid").absolutePath)));
      expect(player.getEmulationConfig()).toMatchObject({ oplModel: "YM3812", forceOpl: false });
      player.setEmulationConfig({ oplModel: "YM3526", forceOpl: true });
      expect(player.getEmulationConfig()).toMatchObject({ oplModel: "YM3526", forceOpl: true });
    } finally {
      player.dispose();
    }
  }, 60_000);
});

describe("reSIDfp 1.3 filter settings", () => {
  it("applies the capacitors, the pulse plus sawtooth strength and the noise level", async () => {
    // The capacitors reach every player of a module, so this test loads a module of its own.
    const player = new SidAudioEngine({ module: loadLibsidplayfp({ engine: "residfp", locateFile: undefined }) });
    try {
      const tune = new Uint8Array(await readFile(old6581.absolutePath));
      await player.loadSidBuffer(tune);
      const render = async (config: Parameters<typeof player.setFilterConfig>[0]) => {
        player.setFilterConfig(config);
        await player.loadSidBuffer(tune);
        return await player.renderSeconds(1);
      };
      const quiet = { strongPulseSaw6581: false, noiseLevel: 0 };
      const bright = await render({ caps6581: "330PF", ...quiet });
      expect(await render({ caps6581: "470PF", ...quiet })).not.toEqual(bright);
      const old = await render({ caps6581: "2200PF", ...quiet });
      expect(await render({ caps6581: "330PF", ...quiet })).toEqual(bright);
      expect(await render({ old6581Caps: true, ...quiet })).toEqual(old);
      expect(() => player.setFilterConfig({ noiseLevel: 9 })).toThrow(/noiseLevel/);
      expect(() => player.setFilterConfig({ noiseLevel: 1.5 })).toThrow(/noiseLevel/);
    } finally {
      player.dispose();
    }
  }, 60_000);
});
