import { StyleSheet } from 'react-native';

export const C = {
  bg: '#05070d',
  card: '#0e1320',
  cardHi: '#151c2e',
  line: '#222b40',
  text: '#e8eefc',
  dim: '#8b96b0',
  accent: '#4fd1ff',
  accentInk: '#04121a',
  good: '#3ddc97',
  warn: '#ffb547',
  bad: '#ff6b7a',
};

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 18, paddingBottom: 60, gap: 14, maxWidth: 720, width: '100%', alignSelf: 'center' },
  h1: { color: C.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  h2: { color: C.text, fontSize: 17, fontWeight: '700' },
  p: { color: C.dim, fontSize: 14, lineHeight: 20 },
  small: { color: C.dim, fontSize: 12 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, gap: 10, borderWidth: 1, borderColor: C.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  input: {
    backgroundColor: C.cardHi, color: C.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
    borderWidth: 1, borderColor: C.line, fontSize: 15,
  },
  btn: { backgroundColor: C.accent, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' },
  btnText: { color: C.accentInk, fontWeight: '700', fontSize: 15 },
  btnGhost: { backgroundColor: C.cardHi, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  btnGhostText: { color: C.text, fontWeight: '600', fontSize: 14 },
  chip: { borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.cardHi },
  chipOn: { borderColor: C.accent, backgroundColor: '#0d2a38' },
  chipText: { color: C.text, fontSize: 13 },
});
