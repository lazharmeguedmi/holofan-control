import React, { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { createDriver, detectFan, FamilyId, FAMILY_LABELS, FanDriver } from '../protocols';
import { FanSimulator } from '../sim/simulator';
import { MemoryTransport } from '../sim/memoryTransport';
import { nativeTransport, nativeTransportAvailable } from '../transport/nativeTcp';
import { C, s } from './theme';
import { Banner, Button, Card, Chip } from './widgets';

/** Set by the GitHub Pages build: where the latest APK can be downloaded. */
const APK_URL = process.env.EXPO_PUBLIC_APK_URL ?? '';

export interface Connected {
  driver: FanDriver;
  detail: string;
  sim?: FanSimulator;
}

export function ConnectScreen({ onConnected, onOpenStudio }: { onConnected: (c: Connected) => void; onOpenStudio: () => void }) {
  const canUseRealFan = nativeTransportAvailable();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [host, setHost] = useState('');
  const [pcMock, setPcMock] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [demoFamily, setDemoFamily] = useState<FamilyId>('legacy');

  async function findFan() {
    setBusy(true);
    setError(null);
    try {
      const target = { host: host.trim() || undefined, ports: pcMock ? { f1http: 8080 } : {} };
      const found = await detectFan(nativeTransport, target, 3000);
      if (!found) {
        setError(
          "No fan answered. Check that your phone is connected to the fan's own Wi-Fi (not your home Wi-Fi), " +
            'that the fan is powered on, and on iPhone that Local Network access is allowed for this app. ' +
            'S-series fans also need "third-party control" turned on once in the official app.',
        );
        return;
      }
      onConnected({ driver: createDriver(nativeTransport, found.family, found.host, target.ports), detail: found.detail });
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  }

  function openDemo() {
    const sim = new FanSimulator(demoFamily);
    const t = new MemoryTransport(sim, 15);
    onConnected({ driver: createDriver(t, demoFamily, 'demo'), detail: 'Simulated fan, no hardware needed', sim });
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      <View style={{ gap: 6, paddingTop: 12 }}>
        <Text style={[s.small, { color: C.accent, letterSpacing: 2 }]}>HOLOGRAM FAN</Text>
        <Text style={s.h1}>Control your fan</Text>
        <Text style={s.p}>Create anamorphic 3D holograms, convert videos, and send them to your fan.</Text>
      </View>

      <Card title="Studio">
        <Text style={s.p}>
          Turn a logo into a floating 3D object, convert an MP4 (including ready-made anamorphic clips), and preview it
          at the fan's real resolution.
          {Platform.OS === 'web' ? ' Then download the file for the fan’s SD card.' : ''}
        </Text>
        <Button title="Open the Studio" onPress={onOpenStudio} />
      </Card>

      <Card title="Connect to a real fan">
        {canUseRealFan ? (
          <>
            <Text style={s.p}>
              1. Turn the fan on.{'\n'}
              2. In your phone's Wi-Fi settings, join the fan's network. It's usually named 5D_…, 3D-…, or 3D_42CM_….
              The phone may warn that there's no internet. That's normal.{'\n'}
              3. Come back and tap Find my fan.
            </Text>
            <Button title={busy ? 'Looking for the fan…' : 'Find my fan'} onPress={findFan} disabled={busy} />
            <Pressable onPress={() => setShowAdvanced(!showAdvanced)}>
              <Text style={[s.small, { color: C.accent }]}>{showAdvanced ? 'Hide' : 'Show'} advanced options</Text>
            </Pressable>
            {showAdvanced && (
              <View style={{ gap: 8 }}>
                <Text style={s.small}>Fan address (leave empty to search the usual addresses)</Text>
                <TextInput
                  style={s.input}
                  value={host}
                  onChangeText={setHost}
                  placeholder="e.g. 192.168.1.50"
                  placeholderTextColor={C.dim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="numbers-and-punctuation"
                />
                <View style={s.row}>
                  <Chip label="Test fan on a PC (npm run mock-fan)" on={pcMock} onPress={() => setPcMock(!pcMock)} />
                </View>
              </View>
            )}
          </>
        ) : Platform.OS === 'web' ? (
          <>
            <Text style={s.p}>
              Web browsers can't talk to the fan directly. To control a real fan, install the Android app on your phone.
              Here you can still make holograms in the Studio and try the demo fan below.
            </Text>
            {APK_URL ? (
              <>
                <Button title="Get the Android app (.apk)" onPress={() => Linking.openURL(APK_URL)} />
                <Text style={s.small}>
                  Open this page on your Android phone and tap the button. When the phone asks, allow your browser to install apps.
                </Text>
              </>
            ) : null}
          </>
        ) : (
          <Text style={s.p}>This build has no network-socket module. Use a development build (npx expo run:android) instead of Expo Go.</Text>
        )}
      </Card>

      {error && <Banner kind="error" text={error} onClose={() => setError(null)} />}

      <Card title="Try the demo fan">
        <Text style={s.p}>A simulated fan that speaks the same protocol as the real ones. Pick a fan type:</Text>
        <View style={s.row}>
          {(Object.keys(FAMILY_LABELS) as FamilyId[]).map((f) => (
            <Chip key={f} label={FAMILY_LABELS[f]} on={demoFamily === f} onPress={() => setDemoFamily(f)} />
          ))}
        </View>
        <Button title="Open demo fan" ghost onPress={openDemo} />
      </Card>
    </ScrollView>
  );
}
