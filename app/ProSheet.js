import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, Pressable, StyleSheet, Linking, Alert, Platform, Animated, Easing, BackHandler,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Purchases from 'react-native-purchases';
import { PRIVACY_URL, TERMS_URL, PRO_ENTITLEMENT } from './config';
import { withTimeout } from './rc';
import { TONES } from './tones';

const INK = '#0b0b12';
const TEXT = '#f6f4ff';
const MUTED = 'rgba(246,244,255,0.62)';
const GLASS = 'rgba(255,255,255,0.07)';
const EDGE = 'rgba(255,255,255,0.14)';

const PRO_TONES = TONES.filter((t) => !t.free);

// "What you get with Pro": shown before the store's paywall, so people see everything
// Pro includes first. "See plans" opens the RevenueCat paywall (real prices + buy buttons).
//
// This is a plain overlay inside the app, NOT a <Modal>. A native modal that is still sliding
// away when the RevenueCat paywall opens can leave an invisible screen on top that eats every
// tap (TestFlight build 4). When closed, this renders nothing at all, so it can never block taps.
export default function ProSheet({ visible, accent, onClose, onSeePlans, onRestored }) {
  const [prices, setPrices] = useState(null); // { month, year } from the store, in the buyer's currency
  const [restoring, setRestoring] = useState(false);
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return undefined;
    slide.setValue(0);
    Animated.timing(slide, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    // Android back button closes the sheet.
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!visible || prices) return;
    withTimeout(Purchases.getOfferings()).then((o) => {
      const pk = o?.current;
      const month = pk?.monthly?.product?.priceString;
      const year = pk?.annual?.product?.priceString;
      if (month || year) setPrices({ month, year });
    }).catch(() => {});
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = async () => {
    setRestoring(true);
    try {
      const info = await withTimeout(Purchases.restorePurchases(), 30000, 'Restore');
      const pro = !!info?.entitlements?.active?.[PRO_ENTITLEMENT];
      Alert.alert('Restored', pro ? 'Pro is back on.' : 'Nothing to restore on this account.');
      if (pro) onRestored();
    } catch (e) {
      Alert.alert('Restore didn\'t work', e?.message || 'Try again in a moment.');
    } finally {
      setRestoring(false);
    }
  };

  const priceLine = prices
    ? [prices.month && `${prices.month}/month`, prices.year && `${prices.year}/year`].filter(Boolean).join(' or ')
    : null;

  if (!visible) return null;

  return (
    <View style={styles.overlay}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: slide }]}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View style={[styles.sheet, { transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [500, 0] }) }] }]}>
        {/* mood-light glow in the current tone's colour */}
        <LinearGradient colors={[`${accent}55`, `${accent}00`]} style={styles.glow} pointerEvents="none" />
        <View style={styles.handle} />
        <TouchableOpacity style={styles.close} onPress={onClose} hitSlop={14} accessibilityLabel="Close">
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
        <Text style={styles.kicker}>SAYTWICE PRO</Text>
        <Text style={styles.title}>Say it every way.</Text>

        <View style={styles.rows}>
          <Row emoji="🎭" title={`All ${TONES.length} tones`} sub={`${PRO_TONES.length} more on top of Calmer and Professional`} />
          <View style={styles.chips}>
            {PRO_TONES.map((t) => (
              <View key={t.id} style={[styles.chip, { borderColor: `${t.a}66` }]}>
                <Text style={styles.chipText} numberOfLines={1}>{t.emoji} {t.label}</Text>
              </View>
            ))}
          </View>
          <Row emoji="⚡" title="50 rewrites a day" sub="Free gets 5" />
          <Row emoji="🚫" title="No ads, ever" sub="Free plays an ad on every rewrite" />
          {Platform.OS === 'ios' && <Row emoji="⌨️" title="The Saytwice keyboard" sub="Rewrite right inside any app" />}
        </View>

        <TouchableOpacity style={styles.cta} onPress={onSeePlans} accessibilityRole="button">
          <Text style={styles.ctaText}>See plans</Text>
        </TouchableOpacity>
        <Text style={styles.price}>{priceLine ? `${priceLine}. Cancel anytime.` : 'Monthly or yearly. Cancel anytime.'}</Text>

        <View style={styles.links}>
          <Text style={styles.link} onPress={restore}>{restoring ? 'Restoring…' : 'Restore purchases'}</Text>
          <Text style={styles.link} onPress={() => Linking.openURL(TERMS_URL)}>Terms</Text>
          <Text style={styles.link} onPress={() => Linking.openURL(PRIVACY_URL)}>Privacy</Text>
          <Text style={styles.link} onPress={onClose}>Not now</Text>
        </View>
      </Animated.View>
    </View>
  );
}

function Row({ emoji, title, sub }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}><Text style={styles.rowEmoji}>{emoji}</Text></View>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{sub}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 50, elevation: 50, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)' },
  close: {
    position: 'absolute', top: 14, right: 14, zIndex: 2, width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center', backgroundColor: GLASS, borderWidth: 1, borderColor: EDGE,
  },
  closeText: { fontFamily: 'DMSans_700Bold', fontSize: 14, color: TEXT },
  sheet: {
    width: '100%', maxWidth: 560, alignSelf: 'center', overflow: 'hidden',
    backgroundColor: '#14141d', borderTopLeftRadius: 28, borderTopRightRadius: 28,
    borderWidth: 1, borderColor: EDGE, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 34, gap: 10,
  },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, height: 180 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: EDGE, marginBottom: 4 },
  kicker: { fontFamily: 'DMSans_700Bold', fontSize: 11, letterSpacing: 1.6, color: MUTED },
  title: { fontFamily: 'Unbounded_800ExtraBold', fontSize: 24, color: TEXT, letterSpacing: -0.7, marginTop: -4 },
  rows: { gap: 10, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowIcon: {
    width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    backgroundColor: GLASS, borderWidth: 1, borderColor: EDGE,
  },
  rowEmoji: { fontSize: 18 },
  rowTitle: { fontFamily: 'DMSans_700Bold', fontSize: 15, color: TEXT },
  rowSub: { fontFamily: 'DMSans_400Regular', fontSize: 13, color: MUTED },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginLeft: 50, marginTop: -2 },
  chip: { backgroundColor: GLASS, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  chipText: { fontFamily: 'DMSans_500Medium', fontSize: 11.5, color: TEXT },
  cta: { backgroundColor: TEXT, borderRadius: 999, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  ctaText: { fontFamily: 'DMSans_700Bold', fontSize: 16, color: INK },
  price: { fontFamily: 'DMSans_400Regular', fontSize: 12, color: MUTED, textAlign: 'center', marginTop: -2 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16, rowGap: 6, marginTop: 2 },
  link: { fontFamily: 'DMSans_500Medium', fontSize: 12, color: MUTED, textDecorationLine: 'underline' },
});
