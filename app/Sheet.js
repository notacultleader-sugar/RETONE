import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, Pressable, StyleSheet, Animated, Easing, BackHandler, PanResponder, Keyboard,
} from 'react-native';

const TEXT = '#f6f4ff';
const GLASS = 'rgba(255,255,255,0.07)';
const EDGE = 'rgba(255,255,255,0.14)';
const OFF = 900; // how far below the screen the sheet sits when hidden

// Bottom sheet used by the Pro screen and the rewrites store.
// Closes four ways: swipe it down, tap the dimmed area, tap ✕, or Android back.
//
// It's a plain overlay inside the app, NOT a native <Modal>: a modal that is still sliding away
// when the store's paywall opens can leave an invisible screen on top that eats every tap.
// When closed it renders nothing, so it can never block taps.
export default function Sheet({ visible, onClose, children, style, before }) {
  const [mounted, setMounted] = useState(visible);
  const y = useRef(new Animated.Value(OFF)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (visible) {
      // Put the phone keyboard away first, or it covers the bottom of the sheet (its buttons).
      Keyboard.dismiss();
      setMounted(true);
      y.setValue(OFF);
      Animated.timing(y, { toValue: 0, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeRef.current(); return true; });
      return () => sub.remove();
    }
    if (mounted) {
      Animated.timing(y, { toValue: OFF, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true })
        .start(() => setMounted(false));
    }
    return undefined;
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // Swipe down anywhere on the sheet. Taps still go to the buttons; only a clear downward drag is taken.
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
    onPanResponderMove: (_, g) => y.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 90 || g.vy > 0.8) closeRef.current();
      else Animated.spring(y, { toValue: 0, friction: 7, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => Animated.spring(y, { toValue: 0, friction: 7, useNativeDriver: true }).start(),
  })).current;

  if (!mounted) return null;

  const dim = y.interpolate({ inputRange: [0, 500], outputRange: [1, 0], extrapolate: 'clamp' });

  return (
    // While sliding away it ignores touches, so the app underneath works straight away.
    <View style={styles.overlay} pointerEvents={visible ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: dim }]}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View style={[styles.sheet, style, { transform: [{ translateY: y }] }]} {...pan.panHandlers}>
        {before}
        <View style={styles.handle} />
        <TouchableOpacity style={styles.close} onPress={onClose} hitSlop={14} accessibilityLabel="Close">
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 50, elevation: 50, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    width: '100%', maxWidth: 560, alignSelf: 'center', overflow: 'hidden',
    backgroundColor: '#14141d', borderTopLeftRadius: 28, borderTopRightRadius: 28,
    borderWidth: 1, borderColor: EDGE, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 36, gap: 12,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: EDGE, marginBottom: 4 },
  close: {
    position: 'absolute', top: 14, right: 14, zIndex: 2, width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center', backgroundColor: GLASS, borderWidth: 1, borderColor: EDGE,
  },
  closeText: { fontFamily: 'DMSans_700Bold', fontSize: 14, color: TEXT },
});
