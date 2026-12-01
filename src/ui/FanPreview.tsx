import React, { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { C, s } from './theme';

/** Plays BMP preview frames in a loop, framed like a fan disc in a dark room. */
export function FanPreview({ frames, fps, size = 240 }: { frames: string[]; fps: number; size?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    setI(0);
    if (frames.length < 2) return;
    const t = setInterval(() => setI((k) => (k + 1) % frames.length), 1000 / fps);
    return () => clearInterval(t);
  }, [frames, fps]);
  if (!frames.length) return null;
  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      <View
        style={{
          padding: 14, borderRadius: size, backgroundColor: '#05070d',
          shadowColor: C.accent, shadowOpacity: 0.25, shadowRadius: 30, elevation: 6,
        }}
      >
        <Image
          source={{ uri: frames[i % frames.length] }}
          style={{ width: size, height: size, borderRadius: size / 2 }}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityLabel="Preview of the hologram on the fan"
        />
      </View>
      <Text style={s.small}>Preview at the fan's real LED resolution. Dark parts show the room behind.</Text>
    </View>
  );
}
