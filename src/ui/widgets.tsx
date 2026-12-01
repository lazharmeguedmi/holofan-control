import React from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, Text, View, ViewStyle } from 'react-native';
import { C, s } from './theme';

export function Button(props: { title: string; onPress: () => void; ghost?: boolean; disabled?: boolean; style?: ViewStyle; danger?: boolean }) {
  const { title, onPress, ghost, disabled, style, danger } = props;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        ghost ? s.btnGhost : s.btn,
        danger && { backgroundColor: ghost ? C.cardHi : C.bad, borderColor: C.bad },
        { opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        style,
      ]}
    >
      <Text style={[ghost ? s.btnGhostText : s.btnText, danger && ghost && { color: C.bad }]}>{title}</Text>
    </Pressable>
  );
}

export function Chip(props: { label: string; on?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={props.onPress} style={[s.chip, props.on && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: !!props.on }}>
      <Text style={s.chipText}>{props.label}</Text>
    </Pressable>
  );
}

export function Card(props: { title?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={s.card}>
      {(props.title || props.right) && (
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          {props.title ? <Text style={s.h2}>{props.title}</Text> : <View />}
          {props.right}
        </View>
      )}
      {props.children}
    </View>
  );
}

export function Banner(props: { kind: 'error' | 'info' | 'busy' | 'ok'; text: string; onClose?: () => void }) {
  const color = { error: C.bad, info: C.warn, busy: C.accent, ok: C.good }[props.kind];
  return (
    <View style={[s.card, { borderColor: color, flexDirection: 'row', alignItems: 'center' }]}>
      {props.kind === 'busy' && <ActivityIndicator color={color} />}
      <Text style={[s.p, { color: C.text, flex: 1 }]}>{props.text}</Text>
      {props.onClose && (
        <Pressable onPress={props.onClose} accessibilityLabel="Dismiss">
          <Text style={{ color: C.dim, fontSize: 18 }}>✕</Text>
        </Pressable>
      )}
    </View>
  );
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <View style={{ height: 8, borderRadius: 4, backgroundColor: C.cardHi, overflow: 'hidden' }}>
      <View style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`, height: 8, backgroundColor: C.accent }} />
    </View>
  );
}

export function confirm(title: string, message: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((res) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => res(false) },
      { text: 'Delete', style: 'destructive', onPress: () => res(true) },
    ]),
  );
}
