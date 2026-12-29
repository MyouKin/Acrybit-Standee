package studio.acrybit.standee;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.CRC32;

/** Only a complete, negotiated, CRC-checked ACRY or ACRT foreground is accepted. */
final class P4Frame {
    static final int MAX_BYTES = 560 + 96 * 1024 + 320 * 480 / 2 + 4;
    static final Pattern READY = Pattern.compile("P4 READY 2 [a-f0-9]{12} 320 480 [01]");
    static final Pattern CAPABILITIES = Pattern.compile("P4 TILES 1|P4 LOCAL [a-zA-Z0-9_-]{1,64}|" + READY.pattern());

    static Pattern expectedReply(byte[] frame, boolean tiles) throws IOException {
        if (frame.length < (tiles ? 564 : 510) || frame.length > MAX_BYTES) throw new IOException();
        ByteBuffer view = ByteBuffer.wrap(frame);
        int jpeg = view.getInt(tiles ? 8 : 24);
        if (jpeg < 0 || jpeg > 96 * 1024) throw new IOException();
        int count, mask, start;
        if (tiles) {
            if (view.getInt(0) != 0x41435254 || frame[559] != 0) throw new IOException();
            count = 0;
            for (int i = 484; i < 559; i++) count += Integer.bitCount(frame[i] & 255);
            mask = view.getInt(12);
            if (564 + jpeg + mask != frame.length) throw new IOException();
            start = 560;
        } else {
            int at = 28 + jpeg + 468;
            if (view.getInt(0) != 0x41435259 || view.getInt(4) != 0x01010000 ||
                    view.getShort(12) != 320 || view.getShort(14) != 480 || at + 8 > frame.length)
                throw new IOException();
            count = 600;
            mask = view.getInt(at);
            if (at + 8 + mask != frame.length) throw new IOException();
            start = 28;
        }
        if (count == 0) {
            if (jpeg != 0 || mask != 0) throw new IOException();
        } else if (mask <= 0 || (mask & 1) != 0 || mask > 128 * count ||
                jpeg < 4 || view.getShort(start) != (short) 0xffd8 ||
                view.getShort(start + jpeg - 2) != (short) 0xffd9) throw new IOException();
        CRC32 crc = new CRC32();
        crc.update(frame, 0, frame.length - 4);
        if (view.getInt(frame.length - 4) != (int) crc.getValue()) throw new IOException();
        long seq = view.getInt(tiles ? 4 : 8) & 0xffffffffL;
        return Pattern.compile(String.format(Locale.ROOT, "P4 OK %d %08x [0-9]+ [0-2][01][01] [0-9]+ [0-9]+", seq, crc.getValue()));
    }

    private P4Frame() {}
}
