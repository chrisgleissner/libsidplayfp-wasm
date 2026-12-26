#!/usr/bin/env python3
"""Keep the FM chip in step with the C64 and its samples inside their buffer.

Upstream rounds the sample count up on every register access and adds the
rounding error instead of subtracting it, so each access makes about one sample
too many. The samples go to a fixed 20 ms buffer, which one play() call can
exceed. The chip is also left out of the C64 reset, so its clock runs backwards
when a tune starts again, and its rate is set before the PAL or NTSC clock is
known.
"""
import sys
from pathlib import Path

root = Path(sys.argv[1])
notice = "// Modified by libsidplayfp-wasm on 2026-12-26: FM chip clock and buffer guards.\n"


def patch(relative: str, replacements: list[tuple[str, str]]) -> None:
    source = root / relative
    text = source.read_text()
    if notice in text:
        return
    for before, after in replacements:
        if text.count(before) != 1:
            raise SystemExit(f"FM chip patch anchor changed: {source}: {before!r}")
        text = text.replace(before, after, 1)
    source.write_text(notice + text)


patch("src/oplemu.h", [
    ("#include <cmath>\n", "#include <algorithm>\n#include <cmath>\n#include <vector>\n"),
    ("    short *m_buffer = nullptr;", "    std::vector<short> m_buffer;"),
    ("    ~oplemu() override\n    {\n        delete [] m_buffer;\n    }\n", "    ~oplemu() override { unlock(); }\n"),
    ("""        float bytes = std::ceil(c);
        m_err = bytes - c;
        int n = static_cast<int>(bytes);

        short *buf = m_buffer + m_bufferpos;
        for (int i=0; i<n; i++)
            buf[i] = OPL_calc(m_opl);
        m_bufferpos += n;
    }
""", """        const int n = static_cast<int>(std::floor(c));
        m_err = c - n;
        generate(m_bufferpos + n);
    }

    /**
     * Bring the chip to the end of a play call, where the SIDs made this many samples.
     * It is never ahead of them, because clock() rounds down.
     */
    void finish(int samples)
    {
        clock();
        generate(samples);
        m_err = 0.f;
    }

    void generate(int end)
    {
        if (static_cast<std::size_t>(std::max(end, 0)) > m_buffer.size())
            m_buffer.resize(std::max<std::size_t>(end, m_buffer.size() * 2));
        while (m_bufferpos < end)
            m_buffer[m_bufferpos++] = OPL_calc(m_opl);
    }
"""),
    ("""        OPL_reset(m_opl);
        m_err = 0.f;
""", """        OPL_reset(m_opl);
        m_accessClk = 0;
        m_bufferpos = 0;
        m_err = 0.f;
"""),
    ("""        delete [] m_buffer;
        m_buffer = new short[buffersize];
""", """        m_buffer.assign(buffersize, 0);
"""),
    ("    short *buffer() const { return m_buffer; }", "    short *buffer() const { return const_cast<short*>(m_buffer.data()); }"),
])
patch("src/c64/c64.cpp", [
    ("""    irqCount = 0;
    oldBAState = true;
}

void c64::setModel""", """    if (m_oplBank != nullptr)
        m_oplBank->reset();

    irqCount = 0;
    oldBAState = true;
}

void c64::setModel"""),
])
patch("src/simpleMixer.h", [
    ("    unsigned int doMix(short *buffer, unsigned int samples);", """    unsigned int doMix(short *buffer, unsigned int samples);

    // The FM chip's buffer follows those of the SIDs and can move while the C64 runs.
    void setOplBuffer(short *buffer) { m_buffers.back() = buffer; }"""),
])
patch("src/player.cpp", [
    ("                m_oplemu.sampling(m_c64.getMainCpuSpeed(), cfg.frequency);\n", ""),
    ("            sidParams(m_c64.getMainCpuSpeed(), cfg.frequency, cfg.samplingMethod);\n", """            sidParams(m_c64.getMainCpuSpeed(), cfg.frequency, cfg.samplingMethod);
            if (m_oplemu.locked())
                m_oplemu.sampling(m_c64.getMainCpuSpeed(), cfg.frequency);
"""),
    ("""            m_oplemu.clock();
            m_oplemu.bufferpos(0);
        }
        return sampleCount;""", """            m_oplemu.finish(sampleCount);
            m_oplemu.bufferpos(0);
        }
        return sampleCount;"""),
    ("    return m_simpleMixer->doMix(buffer, samples);", """    if (m_oplemu.locked())
        m_simpleMixer->setOplBuffer(m_oplemu.buffer());
    return m_simpleMixer->doMix(buffer, samples);"""),
])
