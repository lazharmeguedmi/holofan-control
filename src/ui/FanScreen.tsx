import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { pickBinFile } from '../media/files';
import { FAMILY_LABELS, FanFile, FanStatus, safeFanName } from '../protocols';
import { C, s } from './theme';
import { Banner, Button, Card, Chip, confirm, ProgressBar } from './widgets';
import type { Connected } from './ConnectScreen';

export function FanScreen({ conn, onDisconnect, onOpenStudio, refreshKey }: { conn: Connected; onDisconnect: () => void; onOpenStudio: () => void; refreshKey?: number }) {
  const { driver, sim } = conn;
  const caps = driver.caps;
  const [status, setStatus] = useState<FanStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [number, setNumber] = useState('0');
  const [progress, setProgress] = useState<number | null>(null);
  const [fanName, setFanName] = useState('');
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!sim) return;
    const off = sim.subscribe(() => setTick((t) => t + 1));
    return () => {
      off();
    };
  }, [sim]);

  const run = useCallback(
    async (label: string, fn: () => Promise<unknown>, refresh = true) => {
      setBusy(label);
      setError(null);
      try {
        await fn();
        if (refresh && caps.listFiles) setStatus(await driver.status());
      } catch (e: any) {
        setError(e?.message ?? String(e));
      } finally {
        setBusy(null);
        setProgress(null);
      }
    },
    [driver, caps.listFiles],
  );

  useEffect(() => {
    run('Reading the fan…', async () => setStatus(await driver.status()), false);
  }, [driver, run, refreshKey]);

  async function upload(_source: 'bin') {
    let name = fanName.trim();
    let data: Uint8Array | null = null;
    await run('Uploading…', async () => {
      const f = await pickBinFile();
      if (!f) return;
      data = f.data;
      name = safeFanName(name || f.name);
      setBusy(`Uploading ${name} (${(data.length / 1e6).toFixed(1)} MB)…`);
      setProgress(0);
      await driver.upload(name, data, (sent, total) => setProgress(sent / total));
      setNotice(`Uploaded ${name}`);
      setFanName('');
    });
  }

  async function remove(f: FanFile) {
    if (!(await confirm('Delete from fan?', `${f.name} will be removed from the fan's memory card. This can't be undone.`))) return;
    run(`Deleting ${f.name}…`, () => driver.delete(f));
  }

  const files = status?.files ?? null;
  const st = sim?.state;

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      <View style={[s.row, { justifyContent: 'space-between', paddingTop: 12 }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[s.small, { color: C.accent, letterSpacing: 2 }]}>{sim ? 'DEMO FAN' : 'CONNECTED'}</Text>
          <Text style={s.h1}>{FAMILY_LABELS[driver.family]}</Text>
          <Text style={s.small}>{driver.host} · {conn.detail}</Text>
        </View>
        <Button title="Disconnect" ghost onPress={onDisconnect} />
      </View>

      {busy && (
        <View style={{ gap: 8 }}>
          <Banner kind="busy" text={busy} />
          {progress !== null && <ProgressBar value={progress} />}
        </View>
      )}
      {error && <Banner kind="error" text={error} onClose={() => setError(null)} />}
      {notice && !busy && <Banner kind="ok" text={notice} onClose={() => setNotice(null)} />}

      {st && (
        <Card title="What the fan is showing">
          <View style={{ alignItems: 'center', paddingVertical: 8 }}>
            <View
              style={{
                width: 150, height: 150, borderRadius: 75, borderWidth: 2,
                borderColor: st.power ? C.accent : C.line, alignItems: 'center', justifyContent: 'center',
                backgroundColor: st.power ? `rgba(79,209,255,${0.04 + st.brightness * 0.015})` : '#000',
              }}
            >
              <Text style={[s.h2, { color: st.power ? C.text : C.dim }]}>{st.power ? st.files[st.playing]?.name ?? '—' : 'Off'}</Text>
              {st.power && <Text style={s.small}>{st.isPlaying ? '▶ playing' : '❚❚ paused'} · loop {st.loop}</Text>}
              {st.power && <Text style={s.small}>brightness {st.brightness}/10</Text>}
            </View>
          </View>
          <Text style={s.small}>Fan received: {st.log.slice(-4).join(' → ') || 'nothing yet'}</Text>
        </Card>
      )}

      <Card title="Playback">
        <View style={s.row}>
          {caps.previous && <Button title="⏮ Previous" ghost onPress={() => run('Sending…', () => driver.previous())} />}
          {caps.playPauseToggle ? (
            <Button title="⏯ Play / Pause" ghost onPress={() => run('Sending…', () => driver.pause())} />
          ) : (
            <>
              {caps.pause && <Button title="❚❚ Pause" ghost onPress={() => run('Sending…', () => driver.pause())} />}
              {caps.resume && <Button title="▶ Resume" ghost onPress={() => run('Sending…', () => driver.resume())} />}
            </>
          )}
          {caps.next && <Button title="Next ⏭" ghost onPress={() => run('Sending…', () => driver.next())} />}
        </View>
        {caps.loop && (
          <View style={s.row}>
            <Button title="Repeat this video" ghost onPress={() => run('Sending…', () => driver.loop('one'))} />
            {driver.family !== 'sseries' && <Button title="Play all in a loop" ghost onPress={() => run('Sending…', () => driver.loop('all'))} />}
          </View>
        )}
        <View style={s.row}>
          {caps.power &&
            (caps.powerToggle ? (
              <Button title="Power on / off" ghost onPress={() => run('Sending…', () => driver.power(true))} />
            ) : (
              <>
                <Button title="Display on" ghost onPress={() => run('Sending…', () => driver.power(true))} />
                <Button title="Display off" ghost onPress={() => run('Sending…', () => driver.power(false))} />
              </>
            ))}
          {caps.brightness && (
            <>
              <Button title="Brightness −" ghost onPress={() => run('Sending…', () => driver.brightness('down'))} />
              <Button title="Brightness +" ghost onPress={() => run('Sending…', () => driver.brightness('up'))} />
            </>
          )}
        </View>
      </Card>

      {caps.playByNumber && (
        <Card title="Play a video by number">
          <Text style={s.p}>This fan type can't send its video list, so videos are chosen by position: the first video on the card is 0.</Text>
          <View style={s.row}>
            <TextInput style={[s.input, { width: 90 }]} value={number} onChangeText={setNumber} keyboardType="number-pad" />
            <Button title="Play" onPress={() => run('Sending…', () => driver.play(parseInt(number || '0', 10)))} />
          </View>
        </Card>
      )}

      {caps.listFiles && (
        <Card title="Videos on the fan" right={<Button title="Refresh" ghost onPress={() => run('Reading the fan…', async () => {})} />}>
          {!files && <Text style={s.p}>Loading…</Text>}
          {files?.length === 0 && <Text style={s.p}>No videos on the fan's card yet.</Text>}
          {files?.map((f) => {
            const playing = status?.playingIndex === f.index;
            return (
              <View key={`${f.index}-${f.name}`} style={[s.row, { justifyContent: 'space-between', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: C.line }]}>
                <Pressable
                  style={{ flex: 1 }}
                  disabled={!caps.playFile}
                  onPress={() => run(`Playing ${f.name}…`, () => driver.play(f))}
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${f.name}`}
                >
                  <Text style={{ color: playing ? C.accent : C.text, fontSize: 15, fontWeight: playing ? '700' : '400' }}>
                    {playing ? '▶ ' : ''}{f.name}
                  </Text>
                </Pressable>
                <View style={s.row}>
                  {caps.playFile && <Button title="Play" ghost onPress={() => run(`Playing ${f.name}…`, () => driver.play(f))} />}
                  {caps.delete && <Button title="Delete" ghost danger onPress={() => remove(f)} />}
                </View>
              </View>
            );
          })}
          {!caps.playFile && <Text style={s.small}>This fan type can only step through videos with Previous / Next.</Text>}
        </Card>
      )}

      <Card title="Add a video">
        {caps.upload ? (
          <>
            <Text style={s.small}>Name on the fan (optional, up to 8 letters or numbers)</Text>
            <TextInput
              style={s.input}
              value={fanName}
              onChangeText={setFanName}
              placeholder="e.g. LOGO"
              placeholderTextColor={C.dim}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <Button title="Create in the Studio (anamorphic 3D, video, photo)" onPress={onOpenStudio} disabled={!!busy} />
            <Button title="Upload a ready-made .bin file" ghost onPress={() => upload('bin')} disabled={!!busy} />
          </>
        ) : (
          <Text style={s.p}>
            {driver.family === 'sseries'
              ? "The official S-series control protocol doesn't cover uploading. For now, copy videos to the fan's memory card, or use the official app."
              : "Uploading to this fan type hasn't been worked out yet. For now, copy videos to the fan's memory card."}
          </Text>
        )}
      </Card>
    </ScrollView>
  );
}
