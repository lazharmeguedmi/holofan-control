import React, { useRef, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { EFFECTS, Effect, frameCount, Keying, keyImage, renderFrame, SourceImage, Viewer, VIEWERS } from '../anamorphic/render';
import { BinWriter, F1_MAX_FRAMES, getProfile, PROFILES, workingSize } from '../encoder/bin';
import { previewFrame, previewMaps } from '../media/preview';
import { downloadBytes, extractVideoFrames, loadImage, pickMedia, PickedMedia, stillSquare } from '../media/video';
import { FanDriver, safeFanName } from '../protocols';
import { FanPreview } from './FanPreview';
import { C, s } from './theme';
import { Banner, Button, Card, Chip, ProgressBar } from './widgets';

type Mode = 'anamorphic' | 'video' | 'still';

interface Result {
  bin: Uint8Array;
  frames: number;
  previews: string[];
  previewFps: number;
  suggestedName: string;
}

// Let the screen update now and then during long work, but not after every
// frame: timers in background tabs can be slowed to once per second.
let lastYield = 0;
const yieldUI = async (force = false) => {
  if (!force && Date.now() - lastYield < 60) return;
  await new Promise((r) => setTimeout(r, 0));
  lastYield = Date.now();
};
const MAX_PREVIEW = 40;

export function StudioScreen(props: { driver?: FanDriver; onClose: () => void; onSent?: (name: string) => void }) {
  const { driver } = props;
  const isF1 = driver?.family === 'f1http';
  const canSend = !!driver?.caps.upload;
  const [mode, setMode] = useState<Mode>('anamorphic');
  const [profileId, setProfileId] = useState(isF1 ? 1 : 7);
  const [effect, setEffect] = useState<Effect>('float');
  const [viewer, setViewer] = useState<Viewer>('level');
  const [depth, setDepth] = useState(0.5);
  const [keying, setKeying] = useState<Keying>('black');
  const [seconds, setSeconds] = useState(isF1 ? 1 : 4);
  const [startSec, setStartSec] = useState('0');
  const [source, setSource] = useState<PickedMedia | null>(null);
  const [logo, setLogo] = useState<SourceImage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [name, setName] = useState('');
  const cancel = useRef(false);

  const packing: 'legacy' | 'f1' = isF1 ? 'f1' : 'legacy';
  const maxFrames = isF1 ? F1_MAX_FRAMES : 20 * 30;
  const lengths = isF1 ? [1] : mode === 'video' ? [3, 5, 10, 15, 30] : [2, 4, 6, 10];

  async function choose() {
    setError(null);
    const m = await pickMedia(mode === 'video' ? 'video' : 'image');
    if (!m) return;
    setSource(m);
    setResult(null);
    setLogo(null);
    if (mode === 'anamorphic') {
      try {
        setLogo(await loadImage(m, 320));
      } catch (e: any) {
        setError(`Couldn't read that picture: ${e?.message ?? e}`);
      }
    }
  }

  async function create() {
    if (!source) return;
    setError(null);
    setNotice(null);
    setResult(null);
    cancel.current = false;
    const p = getProfile(profileId);
    const size = workingSize(p);
    const writer = new BinWriter({ profileId, packing }, size, size);
    const wanted = Math.min(maxFrames, frameCount(seconds));
    const every = Math.max(1, Math.ceil(wanted / MAX_PREVIEW));
    const maps = previewMaps(p, size, 220);
    const previews: string[] = [];
    const take = (rgba: Uint8Array | Uint8ClampedArray, i: number) => {
      writer.add(rgba);
      if (i % every === 0 && previews.length < MAX_PREVIEW) previews.push(previewFrame(maps, rgba, p.bits));
    };
    try {
      setProgress(0);
      if (mode === 'anamorphic') {
        if (!logo) throw new Error('Pick a logo or photo first');
        setBusy('Rendering the 3D animation…');
        const alpha = keyImage(logo, keying);
        for (let i = 0; i < wanted; i++) {
          if (cancel.current) throw new Error('Cancelled');
          take(renderFrame(logo, alpha, size, i / wanted, { effect, viewer, depth, keying }), i);
          setProgress((i + 1) / wanted);
          await yieldUI();
        }
      } else if (mode === 'video') {
        setBusy('Reading video frames…');
        const n = await extractVideoFrames(source, {
          size,
          maxFrames: wanted,
          startSec: Math.max(0, parseFloat(startSec) || 0),
          onFrame: take,
          onProgress: (d, t) => setProgress(d / t),
          isCancelled: () => cancel.current,
        });
        if (!n) throw new Error('No frames could be read from that video');
      } else {
        setBusy('Converting the picture…');
        const px = await stillSquare(source, size);
        for (let i = 0; i < wanted; i++) take(px, i);
      }
      setBusy('Packing the fan file…');
      await yieldUI(true);
      const bin = writer.finish();
      setResult({ bin, frames: writer.count, previews, previewFps: 20 / every, suggestedName: safeFanName(name || source.name) });
    } catch (e: any) {
      if (e?.message !== 'Cancelled') setError(e?.message ?? String(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  async function send() {
    if (!driver || !result) return;
    const fanName = safeFanName(name || result.suggestedName);
    setError(null);
    setBusy(`Sending ${fanName} to the fan…`);
    setProgress(0);
    try {
      await driver.upload(fanName, result.bin, (a, b) => setProgress(a / b));
      setNotice(`${fanName} is on the fan.`);
      props.onSent?.(fanName);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  const fx = EFFECTS.find((e) => e.id === effect)!;

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      <View style={[s.row, { justifyContent: 'space-between', paddingTop: 12 }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[s.small, { color: C.accent, letterSpacing: 2 }]}>STUDIO</Text>
          <Text style={s.h1}>Make a hologram</Text>
        </View>
        <Button title="Back" ghost onPress={() => { cancel.current = true; props.onClose(); }} />
      </View>

      <Card title="1. Your fan">
        <View style={s.row}>
          {PROFILES.filter((p) => p.flat).map((p) => (
            <Chip key={p.id} label={p.label} on={profileId === p.id} onPress={() => { setProfileId(p.id); setResult(null); }} />
          ))}
        </View>
        {isF1 && <Text style={s.small}>F1 fans take at most 20 frames (1 second) over Wi-Fi.</Text>}
      </Card>

      <Card title="2. What to show">
        <View style={s.row}>
          <Chip label="Anamorphic 3D from a logo" on={mode === 'anamorphic'} onPress={() => { setMode('anamorphic'); setSource(null); setResult(null); }} />
          <Chip label="Video (MP4)" on={mode === 'video'} onPress={() => { setMode('video'); setSource(null); setResult(null); setSeconds(isF1 ? 1 : 10); }} />
          <Chip label="Still photo" on={mode === 'still'} onPress={() => { setMode('still'); setSource(null); setResult(null); }} />
        </View>
        <Text style={s.p}>
          {mode === 'anamorphic'
            ? 'Turns a flat logo or photo into a solid 3D object that floats and turns toward the audience. Logos on a plain black or white background work best.'
            : mode === 'video'
              ? 'Use any video, including ready-made anamorphic 3D clips. It is fitted inside the round display, with black around it.'
              : 'A single picture shown on the fan.'}
        </Text>
        <Button title={source ? `Change ${mode === 'video' ? 'video' : 'picture'} (${source.name})` : `Choose a ${mode === 'video' ? 'video' : 'picture'}`} ghost onPress={choose} disabled={!!busy} />
      </Card>

      {mode === 'anamorphic' && (
        <Card title="3. 3D effect">
          <View style={s.row}>
            {EFFECTS.map((e) => <Chip key={e.id} label={e.label} on={effect === e.id} onPress={() => setEffect(e.id)} />)}
          </View>
          <Text style={s.small}>{fx.hint}</Text>
          <Text style={s.small}>Where is the audience?</Text>
          <View style={s.row}>
            {VIEWERS.map((v) => <Chip key={v.id} label={v.label} on={viewer === v.id} onPress={() => setViewer(v.id)} />)}
          </View>
          <Text style={s.small}>Depth</Text>
          <View style={s.row}>
            {[[0.15, 'Thin'], [0.5, 'Medium'], [1, 'Deep']].map(([v, l]) => (
              <Chip key={l as string} label={l as string} on={depth === v} onPress={() => setDepth(v as number)} />
            ))}
          </View>
          <Text style={s.small}>Picture background (becomes see-through)</Text>
          <View style={s.row}>
            <Chip label="Black" on={keying === 'black'} onPress={() => setKeying('black')} />
            <Chip label="White" on={keying === 'white'} onPress={() => setKeying('white')} />
            <Chip label="Keep everything" on={keying === 'none'} onPress={() => setKeying('none')} />
          </View>
        </Card>
      )}

      <Card title={mode === 'anamorphic' ? '4. Length' : '3. Length'}>
        <View style={s.row}>
          {lengths.map((n) => <Chip key={n} label={`${n} s`} on={seconds === n} onPress={() => setSeconds(n)} />)}
        </View>
        {mode === 'video' && (
          <View style={s.row}>
            <Text style={s.small}>Start at (seconds)</Text>
            <TextInput style={[s.input, { width: 80 }]} value={startSec} onChangeText={setStartSec} keyboardType="decimal-pad" />
          </View>
        )}
        <Button title="Create preview" onPress={create} disabled={!!busy || !source || (mode === 'anamorphic' && !logo)} />
      </Card>

      {busy && (
        <View style={{ gap: 8 }}>
          <Banner kind="busy" text={busy} />
          {progress !== null && <ProgressBar value={progress} />}
          <Button title="Cancel" ghost onPress={() => (cancel.current = true)} />
        </View>
      )}
      {error && <Banner kind="error" text={error} onClose={() => setError(null)} />}
      {notice && <Banner kind="ok" text={notice} onClose={() => setNotice(null)} />}

      {result && (
        <Card title="Preview">
          <FanPreview frames={result.previews} fps={result.previewFps} />
          <Text style={s.small}>
            {result.frames} frames · {(result.frames / 20).toFixed(1)} s · {(result.bin.length / 1e6).toFixed(1)} MB
          </Text>
          <Text style={s.small}>Name on the fan (up to 8 letters or numbers)</Text>
          <TextInput
            style={s.input}
            value={name}
            onChangeText={setName}
            placeholder={result.suggestedName.replace(/\.BIN$/, '')}
            placeholderTextColor={C.dim}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {canSend && <Button title="Send to the fan" onPress={send} disabled={!!busy} />}
          {Platform.OS === 'web' && (
            <Button
              title="Download .bin for the SD card"
              ghost={canSend}
              onPress={() => downloadBytes(safeFanName(name || result.suggestedName), result.bin)}
            />
          )}
          {!canSend && Platform.OS !== 'web' && (
            <Text style={s.p}>Connect to a fan that supports uploads to send this to it.</Text>
          )}
          {Platform.OS === 'web' && (
            <Text style={s.small}>Copy the file onto the fan's micro-SD card, then put the card back in the fan.</Text>
          )}
        </Card>
      )}
    </ScrollView>
  );
}
